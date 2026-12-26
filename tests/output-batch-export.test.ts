import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as suggestions from '../src/main/output-export-name'
import { developmentGit, OutputHistory } from '../src/main/output-history'
import { WorkPackService } from '../src/main/service'

let root: string, destination: string, projectId: string
let service: WorkPackService, history: OutputHistory

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-batch-export-'))
  const projectRoot = path.join(root, 'projects')
  destination = path.join(root, '导出')
  fs.mkdirSync(projectRoot)
  fs.mkdirSync(destination)
  service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  history = new OutputHistory(service, developmentGit())
  projectId = service.saveProject({ name: '交付', owner: '张', customer: '客户', contact: '', note: '' })
})
afterEach(() => {
  vi.restoreAllMocks()
  service.close()
  fs.rmSync(root, { recursive: true, force: true })
})

function output(content: string, fileName = '回执.docx', event = '签收') {
  const eventId = service.createLibraryEvent({ projectId, name: event })
  service.saveItem({ eventId, name: '文件', note: '' })
  const { id: itemId } = service.db.prepare<[string], { id: string }>('SELECT id FROM items WHERE event_id=?').get(eventId)!
  const outputId = randomUUID(), source = path.join(root, fileName)
  fs.writeFileSync(source, content)
  service.recordOutput(source, { projectId, itemId, outputId, version: 1, imported: true,
    sha256: createHash('sha256').update(content).digest('hex') })
  return { outputId, versionId: service.currentOutputVersion(outputId).id }
}

it.each(['move', 'delete'])('keeps names distinct when earlier exports disappear during the batch: %s', async action => {
  const items = [output('first'), output('second')]
  const first = 'WP_交付_签收_回执_V1.docx'
  const second = 'WP_交付_签收_回执_V1 (2).docx'
  const saved = service.savedOutputVersion.bind(service)
  vi.spyOn(service, 'savedOutputVersion').mockImplementation(id => {
    if (id === items[1].versionId) {
      if (action === 'move') fs.renameSync(path.join(destination, first), path.join(root, '已归档.docx'))
      else fs.unlinkSync(path.join(destination, first))
    }
    return saved(id)
  })
  const results = await history.exportBatch({ items, mode: 'current' }, destination)
  expect(results.map(row => row.fileName)).toEqual([first, second])
  expect(fs.readFileSync(path.join(destination, second), 'utf8')).toBe('second')
  if (action === 'move') expect(fs.readFileSync(path.join(root, '已归档.docx'), 'utf8')).toBe('first')
  const next = await history.exportBatch({ items: [items[0]], mode: 'current' }, destination)
  expect(next[0].fileName).toBe(first)
})

it('skips assigned names, keeps concurrent files and isolates failed rows', async () => {
  const items = [output('first'), output('second'), output('third'), output('fourth')]
  const check = service.exportPathIsReserved.bind(service)
  let blocked = false
  const attempts = vi.spyOn(service, 'exportPathIsReserved').mockImplementation(async target => {
    if (target.endsWith(' (2).docx')) fs.writeFileSync(target, 'outside', { flag: 'wx' })
    if (target.endsWith(' (4).docx') && !blocked) { blocked = true; return true }
    return check(target)
  })
  const rows = await history.exportBatch({ items, mode: 'current' }, destination)
  expect(attempts).toHaveBeenCalledTimes(5)
  expect(rows[2].error).toContain('已登记')
  expect(rows.map(row => row.fileName)).toEqual([
    'WP_交付_签收_回执_V1.docx', 'WP_交付_签收_回执_V1 (3).docx', undefined, 'WP_交付_签收_回执_V1 (4).docx'
  ])
  expect(fs.readFileSync(path.join(destination, 'WP_交付_签收_回执_V1 (2).docx'), 'utf8')).toBe('outside')
  expect(fs.readFileSync(path.join(destination, rows[3].fileName!), 'utf8')).toBe('fourth')
})

it('handles truncated event names and numbered originals using the final suggested name', async () => {
  const prefix = 'A'.repeat(55)
  const items = [output('first', '回执 (2).docx', prefix + '甲'), output('second', '回执 (2).docx', prefix + '乙')]
  const rows = await history.exportBatch({ items, mode: 'current' }, destination)
  expect(rows.map(row => row.fileName)).toEqual([
    `WP_交付_${prefix}_回执 (2)_V1.docx`, `WP_交付_${prefix}_回执 (2)_V1 (2).docx`
  ])
  expect(rows.map(row => fs.readFileSync(path.join(destination, row.fileName!), 'utf8'))).toEqual(['first', 'second'])
})

it('reserves the actual numbered path even when another suggestion would reuse it', async () => {
  const items = [output('first'), output('second'), output('third')]
  const ext = process.platform === 'win32' ? '.DOCX' : '.docx'
  vi.spyOn(suggestions, 'outputExportName')
    .mockReturnValueOnce('回执.docx').mockReturnValueOnce('回执.docx').mockReturnValueOnce('回执 (2)' + ext)
  const saved = service.savedOutputVersion.bind(service)
  vi.spyOn(service, 'savedOutputVersion').mockImplementation(id => {
    if (id === items[2].versionId) fs.unlinkSync(path.join(destination, '回执 (2).docx'))
    return saved(id)
  })
  const rows = await history.exportBatch({ items, mode: 'current' }, destination)
  expect(rows.map(row => row.fileName)).toEqual(['回执.docx', '回执 (2).docx', '回执 (2) (2)' + ext])
})
