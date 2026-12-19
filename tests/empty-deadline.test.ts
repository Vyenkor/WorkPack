import { describe, expect, it } from 'vitest'
import { eventOverdue, projectComplete, projectOverdue, type BusinessEvent, type Project } from '../src/shared/model'
import { calendarChecklistHint, indexCalendar } from '../src/renderer/src/calendar'

const today = '2029-01-01'
const event = (): BusinessEvent => ({ id: 'e', projectId: 'p', name: '事项', date: '', deadline: '2028-12-31',
  owner: '', templateId: '', templateIds: [], items: [] })
const project = (): Project => ({ id: 'p', name: '项目', customer: '', contact: '', owner: '', note: '',
  folder: '', folderExists: true, targetDate: '2028-12-31', events: [event()] })

describe('空事项的截止日期', () => {
  it('空事项仍可查到，截止日过后只在资料截止条目提示补建清单', () => {
    const p = project(), e = p.events[0]
    e.date = '2028-12-28'
    expect(eventOverdue(e, '2028-12-31')).toBe(false)
    expect(eventOverdue(e, today)).toBe(false)
    expect(projectOverdue(p, '2028-12-31')).toBe(false)
    expect(projectOverdue(p, today)).toBe(false)
    const days = indexCalendar([p], today, '', true).days
    const [deadline, target] = days.get(e.deadline!)!
    expect([deadline, target]).toMatchObject([
      { id: e.id, overdue: false, complete: false, files: [] },
      { id: p.id, overdue: false, complete: false, files: [] }
    ])
    expect(calendarChecklistHint(deadline, '2028-12-30')).toBe('尚未添加文件项')
    expect(calendarChecklistHint(deadline, '2028-12-31')).toBe('尚未添加文件项')
    expect(calendarChecklistHint(deadline, today)).toBe('已过截止日，尚未添加文件项')
    expect(calendarChecklistHint(days.get(e.date)![0], today)).toBe('尚未添加文件项')
    expect(calendarChecklistHint(target, today)).toBe('')
    p.events = []
    expect(projectComplete(p)).toBe(false)
    expect(projectOverdue(p, today)).toBe(false)
  })

  it('完成与失效附件继续按实际缺口判断', () => {
    const p = project(), e = p.events[0]
    e.items.push({ id: 'i', eventId: e.id, name: '文件', note: '', templateId: null,
      tasks: [{ id: 't', itemId: 'i', name: '准备文件', position: 0, done: true }],
      attachments: [{ id: 'a', itemId: 'i', name: '文件.pdf', path: 'file.pdf', exists: true, createdAt: '' }] })
    e.date = e.deadline!
    const entry = indexCalendar([p], today, '', false).days.get(e.date)!.find(row => row.event)!
    expect(entry.complete).toBe(true)
    expect(calendarChecklistHint(entry, today)).toBe('')
    expect(eventOverdue(e, today)).toBe(false)
    expect(projectOverdue(p, today)).toBe(false)
    e.items[0].attachments[0].exists = false
    expect(eventOverdue(e, today)).toBe(true)
    expect(projectOverdue(p, today)).toBe(true)
  })
})
