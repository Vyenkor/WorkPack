import { describe, expect, it } from 'vitest'
import type { Attachment, BusinessEvent, DocumentTask, Item, Project } from '../src/shared/model'
import { calendarMonthAgenda, filterCalendarKinds, filterCalendarIndex, calendarWeek, calendarWeeks, indexCalendar, offsetDay, offsetMonth } from '../src/renderer/src/calendar'

const matter = (id: string, date: string, deadline = '', complete = false): BusinessEvent => ({
  id, projectId: 'p1', templateId: '', templateIds: [], name: '交付核对', date, deadline, owner: '',
  items: [{
    id: 'file-' + id, eventId: id, name: '签收单', note: '', templateId: null,
    tasks: [{ id: 'check', itemId: 'file-' + id, name: '签字', position: 1, done: complete }],
    attachments: []
  }]
})
const project = (events: BusinessEvent[]): Project => ({
  id: 'p1', name: '设备交付', customer: '客户', contact: '', owner: '经办人', note: '', folder: '', folderExists: true, events
})

describe('日历', () => {
  it('从周一排到周日，跨年、闰日和月底都按本地日历计算', () => {
    const january = calendarWeeks('2025-01')
    expect(january.flat()).toHaveLength(42)
    expect(january[0]).toEqual(['2024-12-30', '2024-12-31', '2025-01-01', '2025-01-02', '2025-01-03', '2025-01-04', '2025-01-05'])
    expect(offsetDay('2024-12-31', 1)).toBe('2025-01-01')
    expect(offsetDay('2028-03-01', -1)).toBe('2028-02-29')
    expect(offsetDay('2028-03-12', 1)).toBe('2028-03-13')
    expect(offsetDay('2028-11-05', -1)).toBe('2028-11-04')
    expect(offsetMonth('2028-01-31', 1)).toBe('2028-02-29')
    expect(offsetMonth('2028-02-29', -12)).toBe('2027-02-28')
    expect(offsetMonth('0001-01-05', -1)).toBe('')
    expect(offsetDay('9999-12-31', 1)).toBe('')
    expect(calendarWeeks('0099-02').flat()).toContain('0099-02-28')
  })
  it('按周一到周日列出选中周，跨月跨年保持真实日期', () => {
    expect(calendarWeek('2027-01-01')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31',
      '2027-01-01', '2027-01-02', '2027-01-03'])
    expect(calendarWeek('2028-02-29')).toEqual(calendarWeek('2028-03-05'))
    expect(calendarWeek('2028-03-06')[0]).toBe('2028-03-06')
    expect(calendarWeek('9999-12-31').filter(Boolean).at(-1)).toBe('9999-12-31')
  })
  it('合并同一事项的重叠日期，保留同名事项，逾期仅标记仍有资料缺口的截止日', () => {
    const events = [matter('one', '2026-12-01', '2026-12-04'), matter('two', '2026-12-04', '2026-12-04'),
      matter('done', '', '2026-12-04', true), matter('free', '')]
    const all = indexCalendar([project(events)], '2026-12-05', '', false)
    expect(all.dates).toEqual(['2026-12-01', '2026-12-04'])
    expect(all.days.get('2026-12-01')?.[0]).toMatchObject({ overdue: false, kinds: ['business'] })
    const date = all.days.get('2026-12-04')!
    expect(date.map(entry => entry.id)).toEqual(['one', 'two', 'done'])
    expect(date[1]).toMatchObject({ kinds: ['deadline', 'business'], overdue: true, files: [{ name: '签收单', gaps: ['待签字'] }] })
    expect(date[2]).toMatchObject({ complete: true, overdue: false, files: [] })
    expect(all.days.get('')?.map(row => row.id)).toEqual(['free'])
    const today = indexCalendar([project(events)], '2026-12-04', '', true)
    expect(today.days.get('2026-12-04')?.map(row => row.overdue)).toEqual([false, false])
    expect(indexCalendar([project(events)], '2026-12-05', 'other', true).days.size).toBe(0)
  })
  it('区分项目节点和事项，目标日期与开始日期同日只列一次，附件失效会重新显示缺口', () => {
    const event = matter('event', '2026-01-01', '', true)
    event.items[0].attachments.push({ id: 'file', itemId: 'file-event', path: '', name: '已签收.pdf', exists: false, createdAt: '' })
    const p = { ...project([event]), plannedStart: '2026-01-01', targetDate: '2026-01-01' }
    const index = indexCalendar([p], '2026-01-02', '', true)
    expect(index.days.get('2026-01-01')).toMatchObject([
      { id: p.id, kinds: ['target', 'start'], overdue: true },
      { id: event.id, files: [{ gaps: ['附件失效'] }] }
    ])
  })
  it('生成项目和事项日历行时每个文件只扫描一次缺口', () => {
    let taskReads = 0
    let attachmentReads = 0
    const items = Array.from({ length: 100 }, (_, index): Item => {
      const tasks: DocumentTask[] = [{ id: `task-${index}`, itemId: `file-${index}`, name: '签字', position: 1, done: index < 99 }]
      const attachments: Attachment[] = [{ id: `attachment-${index}`, itemId: `file-${index}`, path: '', name: '签收单', exists: index < 99, createdAt: '' }]
      return { id: `file-${index}`, eventId: 'event', name: '签收单', note: '', templateId: null,
        get tasks() { taskReads++; return tasks }, get attachments() { attachmentReads++; return attachments }
      } as Item
    })
    const event: BusinessEvent = { id: 'event', projectId: 'p1', name: '签收', date: '2026-12-24', deadline: '2026-12-25', owner: '', templateId: '', templateIds: [], items }
    const value = { ...project([event]), plannedStart: '2026-12-01', targetDate: '2026-12-20' }

    const index = indexCalendar([value], '2026-12-26', '', true)
    expect(index.days.get('2026-12-20')).toMatchObject([{ id: 'p1', complete: false, overdue: true }])
    expect(index.days.get('2026-12-25')).toMatchObject([{ id: 'event', complete: false, overdue: true, files: [{ id: 'file-99', gaps: ['待签字', '附件失效'] }] }])
    // The shared gaps helper checks attachments twice; calendar indexing should call it only once per item.
    expect(taskReads).toBe(items.length)
    expect(attachmentReads).toBeLessThanOrEqual(items.length * 2)
  })
  it('没有文件的事项仍未完成，但不会给事项和项目增加逾期标记', () => {
    const date = '2026-12-10'
    const empty = { ...matter('empty', date, date), items: [] }
    const finished = matter('finished', date, date, true)
    const value = { ...project([empty, finished]), targetDate: date }
    const index = indexCalendar([value], '2026-12-12', '', true)
    expect(index.days.get(date)).toMatchObject([
      { id: 'empty', complete: false, overdue: false, files: [] },
      { id: 'p1', complete: false, overdue: false }
    ])
  })
})

it('日期类型筛选保留双标签并按日期去重，组合搜索与未完成', () => {
  const both = matter('both', '2026-12-04', '2026-12-04')
  const split = matter('split', '2026-12-06', '2026-12-05')
  const free = matter('free', '')
  const p = { ...project([both, split, free]), plannedStart: '2026-12-03', targetDate: '2026-12-03' }
  const base = indexCalendar([p], '2026-12-01', '', false)
  expect(filterCalendarKinds(base, 'all')).toBe(base)
  const deadlines = filterCalendarKinds(base, 'deadline')
  expect(deadlines.dates).toEqual(['2026-12-04', '2026-12-05'])
  expect(deadlines.days.get('2026-12-04')).toMatchObject([{ id: 'both', kinds: ['deadline', 'business'] }])
  expect(deadlines.days.has('')).toBe(false)
  expect(filterCalendarKinds(base, 'business').dates).toEqual(['2026-12-04', '2026-12-06'])
  for (const kind of ['target', 'start'] as const) {
    expect(filterCalendarKinds(base, kind).days.get('2026-12-03')).toMatchObject([{ id: p.id, kinds: ['target', 'start'] }])
  }
  const searched = filterCalendarIndex(base, '签收单')
  expect(filterCalendarKinds(searched, 'target').dates).toEqual([])
  expect(filterCalendarKinds(searched, 'deadline').dates).toEqual(deadlines.dates)
  const pending = indexCalendar([p], '2026-12-01', '', true)
  expect(filterCalendarKinds(pending, 'deadline').dates).toEqual(deadlines.dates)
  expect(base.days.get('')?.map(row => row.id)).toEqual(['free'])
})

it('月列表仅列本月有安排日期，保留总数并限制每组摘要', () => {
  const events = Array.from({ length: 1000 }, (_, i) => matter('e' + i, '2026-12-31', '2027-01-01'))
  const p = { ...project(events), plannedStart: '2026-12-01', targetDate: '2027-01-01' }
  const index = indexCalendar([p], '2026-12-20', '', false)
  const december = calendarMonthAgenda(index, '2026-12')
  expect(december.map(group => group.day)).toEqual(['2026-12-01', '2026-12-31'])
  expect(december[1].count).toBe(1000)
  expect(december[1].preview).toHaveLength(1)
  expect(december[1].preview[0].entries).toHaveLength(3)
  expect(december[1].remaining).toBe(997)
  const january = calendarMonthAgenda(filterCalendarKinds(index, 'all'), '2027-01')
  expect(january).toHaveLength(1)
  expect(january[0].count).toBe(1000)
  expect(calendarMonthAgenda(filterCalendarKinds(index, 'start'), '2027-01')).toEqual([])
  expect(calendarMonthAgenda(filterCalendarIndex(index, '不存在'), '2026-12')).toEqual([])
})

it('同日事项优先于本项目的计划，同名项目和独立的计划筛选仍然可见', () => {
  const day = '2026-12-23'
  const first = { ...project([matter('event', day)]), targetDate: day }
  const sameName = { ...project([]), id: 'p2', plannedStart: day }
  const index = indexCalendar([first, sameName], '2026-12-24', '', false)
  const visible = filterCalendarKinds(index, 'all')
  const [group] = calendarMonthAgenda(visible, '2026-12')
  expect(group.preview.map(row => row.entries.map(entry => entry.id))).toEqual([['event'], ['p2']])
  expect(group.count).toBe(2)
  expect(group.remaining).toBe(0)
  expect(filterCalendarKinds(index, 'target').days.get(day)?.map(entry => entry.id)).toEqual(['p1'])
  expect(index.days.get(day)?.map(entry => entry.id)).toEqual(['p1', 'event', 'p2'])
})
