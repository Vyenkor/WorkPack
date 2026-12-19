import { describe, expect, it } from 'vitest'
import type { BusinessEvent, Project } from '../src/shared/model'
import { workbenchAgenda } from '../src/renderer/src/agenda'
import { indexCalendar } from '../src/renderer/src/calendar'

function event(id: string, date: string, extra: Partial<BusinessEvent> = {}): BusinessEvent {
  return { id, projectId: 'p', templateId: '', templateIds: [], name: id, date, deadline: '', owner: '', items: [], ...extra }
}
function project(events: BusinessEvent[], extra: Partial<Project> = {}): Project {
  return { id: 'p', name: '设备项目', customer: '', contact: '', owner: '', note: '', folder: '', folderExists: true, events, ...extra }
}
describe('工作台安排', () => {
  it('隐藏没有今天或未来未完成安排的模块', () => {
    const done = event('完成', '2026-12-20', { items: [{ id: 'i', eventId: '完成', name: '文件', note: '', templateId: null, tasks: [], attachments: [] }] })
    expect(workbenchAgenda([project([event('过去', '2026-12-19'), done, event('未排期', '')])], '2026-12-20')).toBeNull()
  })
  it('按日历口径计数，优先今天、按紧急程度展示两项并稳定排序', () => {
    const p = project([
      event('普通', '2026-12-20', { urgency: 'normal' }),
      event('紧急', '2026-12-20', { deadline: '2026-12-20', urgency: 'urgent' }),
      event('继承', '2026-12-20'),
      event('以后', '2027-01-01')
    ], { urgency: 'high', plannedStart: '2026-12-20', targetDate: '2026-12-20' })
    const result = workbenchAgenda([p], '2026-12-20')!
    expect(result.day).toBe('2026-12-20')
    expect(result.count).toBe(indexCalendar([p], '2026-12-20', '', true).days.get(result.day)?.length)
    expect(result.count).toBe(4)
    expect(result.entries.map(entry => entry.id)).toEqual(['紧急', '继承'])
    expect(result.entries[0].kinds).toEqual(['deadline', 'business'])
  })
  it('跨年选择最近未来日期，同级保持日历顺序', () => {
    const p = project([event('第二', '2027-01-02'), event('第一', '', { deadline: '2027-01-02' }), event('更晚', '2027-01-03')])
    expect(workbenchAgenda([p], '2026-12-31')).toMatchObject({
      day: '2027-01-02', count: 2, entries: [{ id: '第一' }, { id: '第二' }]
    })
  })
})
