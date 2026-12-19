import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { WorkPackService } from '../src/main/service'
import { recentActivity } from '../src/renderer/src/workbench'

it('keeps original activity times for active and restored records after many removals', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-active-activity-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  let service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  try {
    const create = (name: string) => {
      const projectId = service.saveProject({ name, customer: '客户', contact: '', owner: '负责人', note: '' })
      const eventId = service.createLibraryEvent({ projectId, name: '验收', date: '', owner: '负责人' })
      service.saveItem({ eventId, name: '清单', note: '' })
      const item = service.db.prepare('SELECT id FROM items WHERE event_id=?').get(eventId) as { id: string }
      service.saveDocumentTask({ itemId: item.id, name: '复核' })
      const task = service.db.prepare('SELECT id FROM document_tasks WHERE item_id=? AND position=1').get(item.id) as { id: string }
      service.setDocumentTaskDone({ id: task.id, done: true })
      return { projectId, eventId, itemId: item.id, taskId: task.id }
    }
    const active = create('保留项目')
    const times = (ids: typeof active) => Object.fromEntries(
      (['projectId', 'eventId', 'taskId'] as const).map(key => {
        const column = { projectId: 'project_id', eventId: 'event_id', taskId: 'task_id' }[key]
        const row = service.db.prepare(`SELECT recorded_at FROM activity_times WHERE ${column}=?`).get(ids[key]) as { recorded_at: string }
        return [key, row.recorded_at]
      })
    ) as Record<'projectId' | 'eventId' | 'taskId', string>
    const original = times(active)
    const hide = (kind: 'project' | 'event' | 'item', targetId: string, projectId: string, eventId: string | null) => {
      const id = randomUUID()
      service.db.prepare('INSERT INTO record_removals(id, kind, target_id, project_id, event_id, removed_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, kind, targetId, projectId, eventId, new Date().toISOString())
      return id
    }
    const hidden = []
    for (let i = 0; i < 55; i++) {
      const ids = create('移除项目' + i)
      const saved = times(ids)
      hidden.push({ ids, saved, removal: hide('project', ids.projectId, ids.projectId, null) })
    }
    service.close()
    service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
    const check = (ids: typeof active, expected: ReturnType<typeof times>) => {
      const project = service.snapshot().projects.find(project => project.id === ids.projectId)!
      const event = project.events.find(event => event.id === ids.eventId)!
      const task = event.items[0].tasks.find(task => task.id === ids.taskId)!
      expect([project.createdAt, event.createdAt, task.completedAt]).toEqual([expected.projectId, expected.eventId, expected.taskId])
    }
    check(active, original)
    expect(recentActivity(service.snapshot()).map(row => row.id)).toEqual(expect.arrayContaining([active.projectId, active.eventId, active.taskId]))
    service.restoreRecord(hidden[0].removal)
    check(hidden[0].ids, hidden[0].saved)
    const eventRemoval = hide('event', active.eventId, active.projectId, active.eventId)
    expect(service.snapshot().projects.find(project => project.id === active.projectId)!.events).toEqual([])
    expect(recentActivity(service.snapshot()).map(row => row.id)).not.toContain(active.eventId)
    expect(recentActivity(service.snapshot()).map(row => row.id)).not.toContain(active.taskId)
    service.restoreRecord(eventRemoval)
    const itemRemoval = hide('item', active.itemId, active.projectId, active.eventId)
    expect(service.snapshot().projects.find(project => project.id === active.projectId)!.events[0].items).toEqual([])
    service.restoreRecord(itemRemoval)
    check(active, original)
    expect(recentActivity(service.snapshot()).map(row => row.id)).toEqual(expect.arrayContaining([active.eventId, active.taskId]))
    // Legacy records without recorded actions keep an unknown time.
    service.db.prepare('DELETE FROM activity_times WHERE project_id=?').run(active.projectId)
    expect(service.snapshot().projects.find(project => project.id === active.projectId)!.createdAt).toBeUndefined()
  } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
}, 30_000)
