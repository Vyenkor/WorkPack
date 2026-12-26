import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ExportReservations } from '../src/main/export-reservations'
import { outputExportName } from '../src/main/output-export-name'
import { developmentGit, OutputHistory } from '../src/main/output-history'
import { WorkPackService } from '../src/main/service'

let root: string, service: WorkPackService, history: OutputHistory, projectId: string, itemId: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-reservations-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  history = new OutputHistory(service, developmentGit())
  projectId = service.saveProject({ name: '项目', customer: '客户', owner: '张', contact: '', note: '' })
  const eventId = service.createLibraryEvent({ projectId, name: '交付' })
  service.saveItem({ eventId, name: '文件', note: '' })
  itemId = service.snapshot().projects[0].events[0].items[0].id
})
afterEach(() => {
  vi.restoreAllMocks()
  service.close()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

function output(name: string) {
  const file = path.join(root, name)
  fs.writeFileSync(file, name)
  const outputId = randomUUID()
  service.recordOutput(file, { projectId, itemId, outputId, version: 1, imported: true,
    sha256: createHash('sha256').update(name).digest('hex') })
  return { outputId, versionId: service.currentOutputVersion(outputId).id }
}

it('skips unrelated project disks for batch names not registered anywhere', async () => {
  const items = Array.from({ length: 8 }, (_, i) => output(`稿件${i}.docx`))
  const projects = Array.from({ length: 20 }, (_, i) => service.saveProject({
    name: `无关项目${i}`, customer: '客户', owner: '张', contact: '', note: ''
  }))
  const folders = new Set(projects.map(id => service.projectPath(id)))
  const destination = path.join(root, '导出')
  fs.mkdirSync(destination)
  const realpath = vi.spyOn(fs.promises, 'realpath')
  const results = await history.exportBatch({ mode: 'current', items }, destination)
  expect(results.every(row => row.fileName && !row.error)).toBe(true)
  expect(fs.readdirSync(destination)).toHaveLength(items.length)
  expect(realpath.mock.calls.filter(([file]) => folders.has(String(file)))).toHaveLength(0)
})

it.each(['local', 'second connection'])('rechecks newly registered missing files between exports: %s', async writer => {
  const items = [output('甲.docx'), output('乙.docx')]
  for (let i = 0; i < 4; i++) service.saveProject({ name: '项目' + i, customer: '甲', owner: '张', contact: '', note: '' })
  const realpath = vi.spyOn(fs.promises, 'realpath')
  const name = outputExportName('项目', '交付', '乙.docx', 1)
  service.saveLibraryFile({ name: '客户模板', purpose: '' })
  const template = service.listTemplates()[0]
  const destination = path.join(service.templateRoot, template.id)
  fs.mkdirSync(destination)
  const read = service.savedOutputVersion.bind(service)
  vi.spyOn(service, 'savedOutputVersion').mockImplementation(id => {
    if (id === items[1].versionId) {
      expect(realpath.mock.calls.some(([file]) => file === service.templateRoot)).toBe(false)
      const db = writer === 'local' ? service.db : new Database(service.db.name, { fileMustExist: true })
      try {
        db.prepare('INSERT INTO assets VALUES (?, ?, ?, ?)').run(randomUUID(), template.id, name, path.join(template.id, name))
      } finally { if (db !== service.db) db.close() }
    }
    return read(id)
  })
  const [first, second] = await history.exportBatch({ mode: 'current', items }, destination)
  expect(first.fileName).toBeTruthy()
  expect(second.error).toContain('模板文件')
  expect(realpath.mock.calls.some(([file]) => file === service.templateRoot)).toBe(true)
  expect(fs.existsSync(path.join(destination, name))).toBe(false)
})

it('retains normalized and removed project reservations across a transaction rollback', async () => {
  output('已移除产出.docx')
  const db = service.db, root = fs.realpathSync.native(service.projectPath(projectId))
  const relative = ['子目录', '..', '旧文件.docx'].join(path.sep)
  const id = randomUUID()
  db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?, ?)').run(id, itemId, '旧文件.docx', relative, '')
  service.removeRecord({ kind: 'project', targetId: projectId })
  const names = new ExportReservations(db, 8)
  const file = path.join(root, '旧文件.docx')
  expect(names.mayContain(path.join(root, '其他文件.docx'))).toBe(false)
  expect(names.mayContain(file.toUpperCase())).toBe(true)
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM attachments WHERE id = ?').run(id)
    expect(names.mayContain(file)).toBe(true)
  } finally { db.exec('ROLLBACK') }
  expect(await service.exportPathIsReserved(file, names)).toBe(true)
})

it('uses the direct lookup for a small export from a large library', () => {
  const db = service.db
  const insert = db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?, ?)')
  db.transaction(() => {
    for (let i = 0; i < 200; i++) insert.run(randomUUID(), itemId, '资料', '资料' + i, '')
  })()
  const prepare = vi.spyOn(db, 'prepare')
  const names = new ExportReservations(db, 2)
  expect(names.mayContain('未登记.docx')).toBe(true)
  expect(prepare.mock.calls.some(([sql]) => sql.includes('SELECT path FROM attachments'))).toBe(false)
})
