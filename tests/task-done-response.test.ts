import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WorkPackService } from '../src/main/service'
import { withTaskCompletion } from '../src/renderer/src/snapshot-updates'

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-task-response-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot: projects })
  return { root, service, close: () => { service.close(); fs.rmSync(root, { recursive: true, force: true }) } }
}

describe('task toggle response', () => {
  it('returns committed task, attachment, and project availability', () => {
    const f = fixture()
    try {
      const projectId = f.service.saveProject({ name: '任务状态', customer: '客户', contact: '', owner: '经办', note: '' })
      const eventId = f.service.createLibraryEvent({ projectId, name: '验收' })
      f.service.saveItem({ eventId, name: '检查表', note: '' })
      const item = f.service.snapshot().projects[0].events[0].items[0]
      f.service.saveDocumentTask({ itemId: item.id, name: '签字核对' })
      const source = path.join(f.root, 'attachment.pdf')
      fs.writeFileSync(source, 'content')
      f.service.importAttachments(item.id, [source])
      const base = f.service.snapshot()
      const original = base.projects[0].events[0].items[0]
      const task = original.tasks[1]
      const attachment = original.attachments[0]

      const completed = f.service.setDocumentTaskDone({ id: task.id, done: true })
      expect(completed).toMatchObject({ id: task.id, itemId: item.id, eventId, projectId, position: task.position, done: true, folderExists: true })
      expect(completed.completedAt).toBeTruthy()
      expect(completed.attachments).toEqual([{ id: attachment.id, path: attachment.path, exists: true }])
      const patched = withTaskCompletion(base, completed)!
      const updated = patched.projects[0].events[0].items[0]
      expect(updated).toEqual(f.service.snapshot().projects[0].events[0].items[0])
      expect(task.done).toBe(false)
      expect(updated.tasks[0]).toBe(original.tasks[0])
      expect(updated.attachments).toBe(original.attachments)
      expect(patched.outputs).toBe(base.outputs)
      expect(withTaskCompletion(base, { ...completed, position: 0 })).toBeNull()

      fs.unlinkSync(path.join(completed.folder, attachment.path))
      const missingAttachment = f.service.setDocumentTaskDone({ id: task.id, done: false })
      expect(missingAttachment.attachments).toEqual([{ id: attachment.id, path: attachment.path, exists: false }])
      expect(missingAttachment.folderExists).toBe(true)
      expect(missingAttachment.completedAt).toBeUndefined()
      expect(withTaskCompletion(patched, missingAttachment)).toBeNull()

      const moved = path.join(f.root, 'offline-project')
      fs.renameSync(completed.folder, moved)
      const offline = f.service.setDocumentTaskDone({ id: task.id, done: true })
      expect(offline).toMatchObject({ folder: completed.folder, folderExists: false, done: true })
      expect(offline.attachments).toEqual([{ id: attachment.id, path: attachment.path, exists: false }])
      fs.renameSync(moved, completed.folder)
    } finally { f.close() }
  })
})
