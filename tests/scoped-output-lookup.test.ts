import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { WorkPackService } from '../src/main/service'

it('limits output lookups to the requested owner and preserves version metadata', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-scoped-output-'))
  const projectRoot = path.join(dir, 'projects')
  fs.mkdirSync(projectRoot)
  const service = new WorkPackService(path.join(dir, 'data'), undefined, { projectRoot })
  try {
    const source = path.join(dir, '原稿.docx')
    fs.writeFileSync(source, '原稿')
    const sha256 = createHash('sha256').update('原稿').digest('hex')
    function project(name: string) {
      return service.saveProject({ name, customer: '客户', contact: '', owner: '负责人', note: '' })
    }
    function event(projectId: string, name: string) {
      const eventId = service.createLibraryEvent({ projectId, templateIds: [], name })
      service.saveItem({ eventId, name: '交付文件', note: '' })
      const itemId = service.db.prepare('SELECT id FROM items WHERE event_id=?').get(eventId) as { id: string }
      return { eventId, itemId: itemId.id }
    }
    function output(projectId: string, itemId: string) {
      const outputId = randomUUID()
      const copy = service.recordOutput(source, { projectId, itemId, outputId, version: 1, sha256, imported: true })
      return { outputId, attachmentId: copy.attachmentId }
    }
    const p1 = project('项目甲'), p2 = project('项目乙')
    const e1 = event(p1, '事项甲'), e2 = event(p1, '事项乙'), e3 = event(p2, '事项甲')
    const first = output(p1, e1.itemId), sibling = output(p1, e1.itemId)
    const other = output(p1, e2.itemId), remote = output(p2, e3.itemId)
    const second = service.recordOutput(source, { projectId: p1, itemId: e1.itemId, outputId: first.outputId, version: 2, sha256, imported: true })
    let all = service.listOutputs()
    const firstOutput = all.find(row => row.id === first.outputId)!
    const v1 = firstOutput.versions[0]
    service.recordOutputFinal({ outputId: first.outputId, versionId: v1.id, expectedFinalId: null }, sha256)
    service.setOutputStages({ versionId: v1.id, expectedRevision: 0, stages: ['signed'] })
    all = service.listOutputs()
    const expected = all.find(row => row.id === first.outputId)!
    const stat = vi.spyOn(fs, 'statSync')
    const lstat = vi.spyOn(fs, 'lstatSync')
    const checkedPaths = () => [...stat.mock.calls, ...lstat.mock.calls].map(([file]) => String(file).toLowerCase())
    const tableScan = vi.spyOn(service as unknown as { all: (table: string) => unknown[] }, 'all')
    try {
      service.listOutputs().find(row => row.id === first.outputId)
      const fullCalls = checkedPaths().length
      stat.mockClear()
      lstat.mockClear()
      tableScan.mockClear()
      expect(service.outputVersionForAttachment(first.attachmentId!)).toEqual(expected.versions[0])
      expect(tableScan).not.toHaveBeenCalled()
      const paths = checkedPaths()
      const scopedCalls = paths.length
      const p2Folder = path.join(projectRoot, '项目乙').toLowerCase()
      const siblingPath = path.join(projectRoot, '项目甲', all.find(row => row.id === sibling.outputId)!.path).toLowerCase()
      const otherPath = path.join(projectRoot, '项目甲', all.find(row => row.id === other.outputId)!.path).toLowerCase()
      expect(paths.some(file => file.startsWith(p2Folder) || file === siblingPath || file === otherPath)).toBe(false)
      expect(scopedCalls).toBeLessThan(fullCalls)
      console.info(`文件状态检查次数：全量 ${fullCalls}，单产出 ${scopedCalls}`)
      stat.mockClear()
      lstat.mockClear()
      expect(service.listOutputs(e1.eventId)).toEqual(all.filter(row => row.eventId === e1.eventId))
      const eventPaths = checkedPaths()
      expect(eventPaths.some(file => file.startsWith(p2Folder) || file === otherPath)).toBe(false)
      expect(service.outputForAttachment(second.attachmentId!)).toEqual(expected)
      expect(service.outputForAttachment(remote.attachmentId!)).toEqual(all.find(row => row.id === remote.outputId))
      expect(tableScan).not.toHaveBeenCalled()
    } finally { stat.mockRestore(); lstat.mockRestore(); tableScan.mockRestore() }
    service.removeRecord({ kind: 'output', targetId: first.outputId, expectedVersionId: expected.versions[1].id })
    expect(service.outputForAttachment(second.attachmentId!)).toBeNull()
    expect(service.outputVersionForAttachment(first.attachmentId!)).toBeNull()
    expect(service.listOutputs(e1.eventId).map(row => row.id)).toEqual([sibling.outputId])
    service.removeRecord({ kind: 'item', targetId: e1.itemId })
    expect(service.outputForAttachment(sibling.attachmentId!)).toBeNull()
    expect(service.listOutputs(e1.eventId)).toEqual([])
    const removal = service.db.prepare('SELECT id FROM record_removals WHERE target_id=? AND restored_at IS NULL')
      .get(e1.itemId) as { id: string }
    service.restoreRecord(removal.id)
    expect(service.outputForAttachment(sibling.attachmentId!)).toEqual(all.find(row => row.id === sibling.outputId))
  } finally {
    service.close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})
