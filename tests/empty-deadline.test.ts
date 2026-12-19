import { describe, expect, it } from 'vitest'
import { eventComplete, eventOverdue, projectComplete, projectOverdue, type BusinessEvent, type Project } from '../src/shared/model'
import { indexCalendar } from '../src/renderer/src/calendar'

const today = '2029-01-01'
const event = (): BusinessEvent => ({ id: 'e', projectId: 'p', name: '事项', date: '', deadline: '2028-12-31',
  owner: '', templateId: '', templateIds: [], items: [] })
const project = (): Project => ({ id: 'p', name: '项目', customer: '', contact: '', owner: '', note: '',
  folder: '', folderExists: true, targetDate: '2028-12-31', events: [event()] })

describe('空事项的截止日期', () => {
  it('截止日过后标记未添加文件的事项及其项目，空项目保持原规则', () => {
    const p = project(), e = p.events[0]
    expect(eventComplete(e)).toBe(false)
    expect(eventOverdue(e, '2028-12-31')).toBe(false)
    expect(eventOverdue(e, today)).toBe(true)
    expect(projectOverdue(p, '2028-12-31')).toBe(false)
    expect(projectOverdue(p, today)).toBe(true)
    expect(indexCalendar([p], today, '', true).days.get(e.deadline!)).toMatchObject([
      { id: e.id, overdue: true, complete: false, files: [] },
      { id: p.id, overdue: true, complete: false, files: [] }
    ])
    p.events = []
    expect(projectComplete(p)).toBe(false)
    expect(projectOverdue(p, today)).toBe(false)
  })

  it('完成与失效附件继续按实际缺口判断', () => {
    const p = project(), e = p.events[0]
    e.items.push({ id: 'i', eventId: e.id, name: '文件', note: '', templateId: null,
      tasks: [{ id: 't', itemId: 'i', name: '准备文件', position: 0, done: true }],
      attachments: [{ id: 'a', itemId: 'i', name: '文件.pdf', path: 'file.pdf', exists: true, createdAt: '' }] })
    expect(eventComplete(e)).toBe(true)
    expect(eventOverdue(e, today)).toBe(false)
    expect(projectOverdue(p, today)).toBe(false)
    e.items[0].attachments[0].exists = false
    expect(eventOverdue(e, today)).toBe(true)
    expect(projectOverdue(p, today)).toBe(true)
  })
})
