import { describe, expect, it } from 'vitest'
import type { BusinessEvent, Project } from '../src/shared/model'
import { projectCalendarDestination } from '../src/renderer/src/calendar'

const event = (id: string, date = '', deadline = '', done = false): BusinessEvent => ({
  id, projectId: 'p', name: '同名事项', date, deadline, owner: '', templateId: '', templateIds: [],
  items: [{ id: 'i' + id, eventId: id, name: '文件', note: '', templateId: null, attachments: [],
    tasks: [{ id: 't' + id, itemId: 'i' + id, name: '核对', position: 1, done }] }]
})
const project = (events: BusinessEvent[]): Project => ({
  id: 'p', name: '同名项目', customer: '客户', owner: '负责人', contact: '', note: '', folder: '', folderExists: true,
  targetDate: '2027-01-01', events
})
const today = '2026-12-20'

describe('项目日历定位', () => {
  it('优先今天或未来最近的未完成事项，合并同日的业务和截止日期', () => {
    const result = projectCalendarDestination(project([
      event('done', today, '', true), event('past', '2026-12-19'), event('future', '2026-12-25', '2026-12-21'),
      event('now', today, today), event('free')
    ]), today)
    expect(result).toMatchObject({ eventId: 'now', view: { projectId: 'p', day: '', undated: false, onlyPending: false } })
    expect(projectCalendarDestination(project([event('split', '2026-12-25', '2026-12-21')]), today))
      .toMatchObject({ eventId: 'split', view: { day: '2026-12-21' } })
  })
  it('依次回退最近过去、未排期、已完成事项，空项目停在今天', () => {
    expect(projectCalendarDestination(project([event('old', '2026-12-01'), event('recent', '2026-12-19'), event('free')]), today))
      .toMatchObject({ eventId: 'recent', view: { day: '2026-12-19' } })
    expect(projectCalendarDestination(project([event('done', today, '', true), event('free')]), today))
      .toMatchObject({ eventId: 'free', view: { undated: true } })
    expect(projectCalendarDestination(project([event('done', '2026-12-22', '', true)]), today))
      .toMatchObject({ eventId: 'done', view: { day: '2026-12-22', undated: false } })
    expect(projectCalendarDestination(project([]), today)).toMatchObject({ view: { day: '', undated: false } })
    expect(projectCalendarDestination(project([]), today).eventId).toBeUndefined()
  })
})
