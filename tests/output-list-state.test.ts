import { expect, it, vi } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WorkPackService } from '../src/main/service'

it('reads each listed file once and refreshes changed, missing and linked paths', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-output-list-state-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  try {
    const projectId = service.saveProject({ name: '项目', customer: '中心', owner: '负责人', contact: '', note: '' })
    const eventId = service.createLibraryEvent({ projectId, templateIds: [], name: '验收' })
    service.saveItem({ eventId, name: '签字回执', note: '' })
    const itemId = service.snapshot().projects[0].events[0].items[0].id
    const file = path.join(root, '回执.docx')
    fs.writeFileSync(file, 'original')
    const sha256 = createHash('sha256').update('original').digest('hex')
    const outputId = randomUUID()
    const copy = service.recordOutput(file, { projectId, itemId, outputId, version: 1, sha256, imported: true })
    const folder = service.projectPath(projectId)
    const target = path.join(folder, copy.path)
    const read = () => service.listOutputs()[0]
    const stat = vi.spyOn(fs, 'statSync')
    const lstat = vi.spyOn(fs, 'lstatSync')
    const exists = vi.spyOn(fs, 'existsSync')
    try {
      const output = read()
      expect(output.exists && output.versions[0].exists).toBe(true)
      const lookedUp = [...stat.mock.calls, ...lstat.mock.calls, ...exists.mock.calls].filter(([name]) => name === target)
      expect(lookedUp).toHaveLength(1)
    } finally { stat.mockRestore(); lstat.mockRestore(); exists.mockRestore() }
    fs.writeFileSync(target, 'external changes')
    expect((await service.checkLibraryOutputContents())[0].contentMismatch).toBe(true)
    expect(read().versions[0].contentMismatch).toBe(true)
    fs.unlinkSync(target)
    expect(read()).toMatchObject({ exists: false, contentMismatch: false })
    fs.copyFileSync(file, target)
    expect((await service.checkEventOutputContents(eventId))[0].contentMismatch).toBe(false)
    // Keep all fixtures inside the temporary directory, including the junction target.
    const parent = path.dirname(target)
    const outside = path.join(root, 'moved')
    fs.renameSync(parent, outside)
    fs.symlinkSync(outside, parent, 'junction')
    try {
      expect(read().exists).toBe(false)
      expect(read().versions[0].exists).toBe(false)
    } finally { fs.unlinkSync(parent) }
    fs.renameSync(outside, parent)
    expect(read().exists).toBe(true)
    const update = service.db.prepare('UPDATE outputs SET path=? WHERE id=?')
    update.run(path.relative(folder, file), outputId)
    expect(read().exists).toBe(false)
    update.run(target, outputId)
    expect(read().exists).toBe(false)
  } finally {
    service.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
