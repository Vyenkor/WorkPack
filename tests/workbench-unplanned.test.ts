import { describe, expect, it } from 'vitest'
import type { BusinessEvent, Project } from '../src/shared/model'
import { workbenchAgenda, workbenchSchedule } from '../src/renderer/src/agenda'
import { indexCalendar } from '../src/renderer/src/calendar'

function event(id: string, extra: Partial<BusinessEvent> = {}): BusinessEvent {
  return { id, projectId: 'p', templateId: '', templateIds: [], name: id, date: '', deadline: '', owner: '', items: [], ...extra }
}
function project(events: BusinessEvent[]): Project {
  return { id: 'p', name: '项目', customer: '', contact: '', owner: '', note: '', folder: '', folderExists: true, events }
}

describe('工作台未排期', () => {
  it('保留日期安排口径，单独计算未完成未排期及两条优先摘要', () => {
    const done = event('完成', { items: [{ id: 'i', eventId: '完成', name: '文件', note: '', templateId: null, tasks: [], attachments: [] }] })
    const p = project([event('普通', { urgency: 'normal' }), event('紧急', { urgency: 'urgent' }),
      event('高', { urgency: 'high' }), done, event('今天', { date: '2026-12-20', deadline: '2026-12-20' }),
      event('过去', { date: '2026-12-19' })])
    const schedule = workbenchSchedule([p], '2026-12-20')
    expect(schedule.agenda).toEqual(workbenchAgenda([p], '2026-12-20'))
    expect(schedule.agenda?.count).toBe(1)
    expect(schedule.unplanned?.count).toBe(indexCalendar([p], '2026-12-20', '', true).days.get('')?.length)
    expect(schedule.unplanned?.entries.map(entry => entry.id)).toEqual(['紧急', '高'])
  })
  it('只有未排期时保留入口，完成或空数据时隐藏', () => {
    expect(workbenchSchedule([project([event('未排期')])], '2026-12-20')).toMatchObject({
      agenda: null, unplanned: { count: 1, entries: [{ id: '未排期' }] }
    })
    const done = event('完成', { items: [{ id: 'i', eventId: '完成', name: '文件', note: '', templateId: null, tasks: [], attachments: [] }] })
    expect(workbenchSchedule([project([done])], '2026-12-20')).toEqual({ agenda: null, unplanned: null })
    expect(workbenchSchedule([], '2026-12-20')).toEqual({ agenda: null, unplanned: null })
  })
})
