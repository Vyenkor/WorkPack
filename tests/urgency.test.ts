import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { currentSchemaVersion, WorkPackService } from '../src/main/service'
import { compareUrgency, effectiveUrgency, eventUrgencyText, type BusinessEvent, type Project } from '../src/shared/model'

describe('urgency', () => {
  it('sorts by level with unset last and stable ties', () => {
    expect((['none', 'normal', 'urgent', 'low', 'high', 'normal'] as const).slice().sort(compareUrgency)).toEqual(['urgent', 'high', 'normal', 'normal', 'low', 'none'])
    expect(compareUrgency('high', 'high')).toBe(0)
    const project = { urgency: 'high' } as Project
    const event = { urgency: 'inherit' } as BusinessEvent
    expect(effectiveUrgency(event, project)).toBe('high')
    expect(eventUrgencyText(event, project)).toBe('高 · 继承项目')
    event.urgency = 'none'
    expect(effectiveUrgency(event, project)).toBe('none')
    expect(eventUrgencyText(event, project)).toBe('未设置 · 独立设置')
  })
  it('migrates v4, persists overrides and restores inheritance on restart', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-urgency-'))
    const projects = path.join(root, 'projects')
    fs.mkdirSync(projects)
    const open = () => new WorkPackService(path.join(root, 'data'), undefined, { projectRoot: projects })
    let service = open()
    try {
      const input = { name: '项目', customer: '客户', contact: '', owner: '负责人', note: '' }
      const id = service.saveProject(input)
      const event = service.createLibraryEvent({ projectId: id, name: '事项', date: '' })
      service.db.exec('ALTER TABLE projects DROP COLUMN urgency; ALTER TABLE events DROP COLUMN urgency; PRAGMA user_version=4;')
      service.close()
      service = open()
      expect(service.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
      expect(service.snapshot().projects[0].urgency).toBe('none')
      expect(service.snapshot().projects[0].events[0].urgency).toBe('inherit')
      service.saveProject({ ...input, id, urgency: 'urgent' })
      const update = { id: event, projectId: id, name: '事项', date: '', owner: '' }
      expect(effectiveUrgency(service.snapshot().projects[0].events[0], service.snapshot().projects[0])).toBe('urgent')
      service.updateEvent({ ...update, urgency: 'none' })
      service.saveProject({ ...input, id, urgency: 'high' })
      service.close()
      service = open()
      let project = service.snapshot().projects[0]
      expect(effectiveUrgency(project.events[0], project)).toBe('none')
      service.updateEvent({ ...update, urgency: 'low' })
      service.updateEvent(update)
      expect(service.snapshot().projects[0].events[0].urgency).toBe('low')
      service.updateEvent({ ...update, urgency: 'inherit' })
      project = service.snapshot().projects[0]
      expect(effectiveUrgency(project.events[0], project)).toBe('high')
      expect(() => service.saveProject({ ...input, id, urgency: 'inherit' })).toThrow()
      expect(() => service.updateEvent({ ...update, urgency: 'invalid' })).toThrow()
    } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
  })
})
