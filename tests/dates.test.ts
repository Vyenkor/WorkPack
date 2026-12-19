import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { currentSchemaVersion, WorkPackService } from '../src/main/service'
import { compareDates, eventOverdue, localDateInput, type BusinessEvent } from '../src/shared/model'

describe('calendar dates', () => {
  it('persists, clears and validates dates independently across restarts', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-dates-'))
    const projects = path.join(root, 'projects')
    fs.mkdirSync(projects)
    const open = () => new WorkPackService(path.join(root, 'data'), undefined, { projectRoot: projects })
    let service = open()
    try {
      const input = { name: '项目', customer: '客户', contact: '', owner: '负责人', note: '' }
      const id = service.saveProject({ ...input, plannedStart: '2028-02-29', targetDate: '2028-12-31' })
      expect(() => service.saveProject({ ...input, plannedStart: '2027-02-29' })).toThrow()
      expect(() => service.createLibraryEvent({ projectId: id, name: '无效日期', deadline: '2100-02-29' })).toThrow()
      expect(() => service.saveProject({ ...input, plannedStart: '2028-03-01', targetDate: '2028-02-29' })).toThrow()
      expect(() => service.saveProject({ ...input, id, plannedStart: '2029-01-01' })).toThrow()
      const event = service.createLibraryEvent({ projectId: id, name: '事项', date: '2028-01-01', deadline: '2029-01-01' })
      service.close()
      service = open()
      expect(service.snapshot().projects[0]).toMatchObject({ plannedStart: '2028-02-29', targetDate: '2028-12-31' })
      expect(service.snapshot().projects[0].events[0]).toMatchObject({ date: '2028-01-01', deadline: '2029-01-01' })
      service.saveProject({ ...input, id, owner: '新负责人' })
      service.updateEvent({ projectId: id, id: event, name: '改期', date: '2028-01-02', owner: '' })
      expect(service.snapshot().projects[0]).toMatchObject({ plannedStart: '2028-02-29', targetDate: '2028-12-31' })
      expect(service.snapshot().projects[0].events[0]).toMatchObject({ date: '2028-01-02', deadline: '2029-01-01' })
      service.saveProject({ ...input, id })
      service.updateEvent({ id: event, projectId: id, name: '事项', date: '2028-01-01', owner: '' })
      expect(service.snapshot().projects[0]).toMatchObject({ plannedStart: '2028-02-29', targetDate: '2028-12-31' })
      expect(service.snapshot().projects[0].events[0].deadline).toBe('2029-01-01')
      service.saveProject({ ...input, id, plannedStart: '', targetDate: '' })
      service.updateEvent({ id: event, projectId: id, name: '事项', date: '', deadline: '', owner: '' })
      expect(service.snapshot().projects[0]).toMatchObject({ plannedStart: '', targetDate: '' })
      expect(service.snapshot().projects[0].events[0].deadline).toBe('')
    } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
  })
  it('migrates a version 3 workspace without changing business dates', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-dates-migrate-'))
    const projects = path.join(root, 'projects')
    fs.mkdirSync(projects)
    const open = () => new WorkPackService(path.join(root, 'data'), undefined, { projectRoot: projects })
    let service = open()
    try {
      const id = service.saveProject({ name: '旧项目', customer: '客户', contact: '', owner: '负责人', note: '' })
      service.createLibraryEvent({ projectId: id, name: '旧事项', date: '2025-12-31' })
      service.db.exec('ALTER TABLE projects DROP COLUMN urgency; ALTER TABLE events DROP COLUMN urgency; ALTER TABLE projects DROP COLUMN planned_start; ALTER TABLE projects DROP COLUMN target_date; ALTER TABLE events DROP COLUMN deadline; PRAGMA user_version=3;')
      service.close()
      service = open()
      expect(service.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
      expect(service.snapshot().projects[0]).toMatchObject({ plannedStart: '', targetDate: '' })
      expect(service.snapshot().projects[0].events[0]).toMatchObject({ date: '2025-12-31', deadline: '' })
    } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
  })
  it('uses local calendar days and only marks outstanding work overdue', () => {
    const event = { deadline: '2028-12-31', items: [{ tasks: [{ done: false, position: 0, name: '准备文件' }], attachments: [] }] } as unknown as BusinessEvent
    expect(localDateInput(new Date(2029, 0, 1, 0, 0))).toBe('2029-01-01')
    expect(eventOverdue(event, '2028-12-31')).toBe(false)
    expect(eventOverdue(event, '2029-01-01')).toBe(true)
    event.items[0].tasks = []
    expect(eventOverdue(event, '2029-01-01')).toBe(false)
    expect(['', '2029-01-01', '2028-12-31'].sort(compareDates)).toEqual(['2028-12-31', '2029-01-01', ''])
  })
})
