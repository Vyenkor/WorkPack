import { describe, expect, it } from 'vitest'
import type { BusinessEvent, Project } from '../src/shared/model'
import { calendarFileRows, calendarSearchDetails, filterCalendarIndex, indexCalendar } from '../src/renderer/src/calendar'

const event: BusinessEvent = {
  id: 'e', projectId: 'p', templateId: '', templateIds: [], name: '验收', date: '2027-01-01',
  deadline: '2027-01-03', owner: '王工',
  items: [{ id: 'i', eventId: 'e', name: '签收单', note: '', templateId: null,
    tasks: [{ id: 't', itemId: 'i', name: '客户签字', done: true, position: 1 }],
    attachments: [{ id: 'a', itemId: 'i', name: 'Report.PDF', path: '', exists: true, createdAt: '' }] }]
}
const project: Project = { id: 'p', name: '陶瓷设备', customer: '实训中心', owner: '李工', contact: '',
  note: '', folder: '', folderExists: true, events: [event, { ...event, id: 'u', date: '', deadline: '', name: '未排期事项', items: [] }] }

describe('日历搜索', () => {
  it('按事项、项目、经办人、文件、待办和附件匹配并保留对应日期', () => {
    const index = indexCalendar([project], '2026-12-20', '', false)
    for (const query of ['验收', '王工', '签收单', '客户签字', 'ＲＥＰＯＲＴ.pdf', '陶瓷设备 验收']) {
      const result = filterCalendarIndex(index, query)
      expect(result.dates).toEqual(['2027-01-01', '2027-01-03'])
      expect(result.days.get('2027-01-01')?.map(row => row.id)).toEqual(['e'])
    }
    expect(calendarSearchDetails(index.days.get('2027-01-01')![0], '客户签字')).toEqual(['待办 · 客户签字'])
    expect(calendarSearchDetails(index.days.get('2027-01-01')![0], '实训中心 李工')).toEqual(['客户 · 实训中心', '项目负责人 · 李工'])
    const repeated = { ...event, items: [...event.items, { ...event.items[0], id: 'another' }] }
    const duplicate = indexCalendar([{ ...project, events: [repeated] }], '2026-12-20', '', false)
    expect(calendarSearchDetails(duplicate.days.get('2027-01-01')![0], '客户签字')).toEqual(['待办 · 客户签字'])
    expect(filterCalendarIndex(index, '未排期').days.get('')?.map(row => row.id)).toEqual(['u'])
  })
  it('组合项目和未完成筛选，空查询恢复索引，零结果没有日期', () => {
    const index = indexCalendar([project], '2026-12-20', 'p', true)
    expect(filterCalendarIndex(index, '  ')).toBe(index)
    expect(filterCalendarIndex(index, '客户签字').dates).toEqual([])
    expect(filterCalendarIndex(index, '不存在').days.size).toBe(0)
    expect(filterCalendarIndex(indexCalendar([project], '2026-12-20', 'other', false), '验收').days.size).toBe(0)
  })
})

it('匹配文件优先并保留原序号，元数据命中时保持完整原序', () => {
  const base = event.items[0]
  const expanded = { ...event, items: [
    { ...base, id: 'one', name: '普通记录', tasks: [], attachments: [] },
    { ...base, id: 'two', attachments: [], name: '签收单', tasks: [{ ...base.tasks[0], name: '客户签字' }] },
    { ...base, id: 'three', name: '普通记录', tasks: [], attachments: [{ ...base.attachments[0], name: '验收报告.PDF' }] },
    { ...base, id: 'four', name: '签收单', tasks: [], attachments: [] }
  ] }
  const entry = indexCalendar([{ ...project, events: [expanded] }], '2026-12-20', '', false).days.get('2027-01-01')![0]
  const ids = (query: string) => calendarFileRows(entry, query).map(row => [row.item.id, row.index, row.section])
  expect(ids('客户签字')).toEqual([['two', 1, 'matched'], ['one', 0, 'other'], ['three', 2, ''], ['four', 3, '']])
  expect(ids('陶瓷设备 ＰＤＦ')).toEqual([['three', 2, 'matched'], ['one', 0, 'other'], ['two', 1, ''], ['four', 3, '']])
  expect(ids('签收单')).toEqual([['two', 1, 'matched'], ['four', 3, ''], ['one', 0, 'other'], ['three', 2, '']])
  for (const query of ['', '王工', '陶瓷设备', '验收', '李工', '实训中心']) {
    expect(ids(query).map(row => row[0])).toEqual(['one', 'two', 'three', 'four'])
    expect(calendarFileRows(entry, query).every(row => !row.section)).toBe(true)
  }
  expect(filterCalendarIndex(indexCalendar([{ ...project, events: [expanded] }], '2026-12-20', '', false), '客户签字 验收报告').dates)
    .toEqual(['2027-01-01', '2027-01-03'])
})

it('搜索文本随索引快照复用，刷新后重新读取文件和待办', () => {
  const base = indexCalendar([project], '2026-12-20', 'p', false)
  expect(filterCalendarIndex(base, '  ')).toBe(base)
  expect(base.searchText).toBeUndefined()
  const first = filterCalendarIndex(base, 'ＲＥＰＯＲＴ.pdf 客户签字')
  expect(first.dates).toEqual(['2027-01-01', '2027-01-03'])
  expect(base.searchText?.size).toBe(2)
  expect(base.searchText?.has(event)).toBe(true)
  const cache = base.searchText
  expect(filterCalendarIndex(base, '王工').dates).toEqual(first.dates)
  expect(base.searchText).toBe(cache)
  const updated = { ...event, items: [{ ...event.items[0],
    tasks: [{ ...event.items[0].tasks[0], name: '复核完成', done: false }],
    attachments: [{ ...event.items[0].attachments[0], name: '新报告.pdf' },
      { ...event.items[0].attachments[0], id: 'a2', name: '新报告.pdf' }]
  }] }
  const refreshed = indexCalendar([{ ...project, events: [updated] }], '2026-12-20', 'p', true)
  expect(filterCalendarIndex(refreshed, 'Report.pdf').dates).toEqual([])
  expect(filterCalendarIndex(refreshed, '新报告.pdf 复核完成').dates).toEqual(first.dates)
  expect(calendarSearchDetails(refreshed.days.get('2027-01-01')![0], '新报告.pdf')).toEqual(['附件 · 新报告.pdf'])
  const done = { ...updated, items: [{ ...updated.items[0], tasks: [{ ...updated.items[0].tasks[0], done: true }] }] }
  expect(indexCalendar([{ ...project, events: [done] }], '2026-12-20', 'p', true).dates).toEqual([])
  expect(filterCalendarIndex(indexCalendar([project], '2026-12-20', 'other', false), '王工').dates).toEqual([])
})

it('按有效产出显示名称搜索并优先列出所属文件项，改名和移除后更新', () => {
  const first = event.items[0]
  const other = { ...first, id: 'other', name: '附件文件', tasks: [], attachments: [] }
  const third = { ...other, id: 'third', name: '复核文件' }
  const p = { ...project, events: [{ ...event, items: [first, other, third] }] }
  const outputs = [{ itemId: other.id, name: '客户终版' }, { itemId: third.id, name: '客户终版' }]
  const index = indexCalendar([p], '2026-12-20', '', false, outputs)
  expect(filterCalendarIndex(index, '客户终版').dates).toEqual(['2027-01-01', '2027-01-03'])
  const entry = index.days.get('2027-01-01')![0]
  expect(calendarSearchDetails(entry, '客户终版')).toEqual(['产出 · 附件文件 · 客户终版', '产出 · 复核文件 · 客户终版'])
  expect(calendarSearchDetails(entry, '客户').slice(0, 2)).toEqual(['产出 · 附件文件 · 客户终版', '产出 · 复核文件 · 客户终版'])
  expect(calendarFileRows(entry, '客户终版').map(row => [row.item.id, row.index, row.section]))
    .toEqual([['other', 1, 'matched'], ['third', 2, ''], ['i', 0, 'other']])
  const renamed = indexCalendar([p], '2026-12-20', '', false, [{ itemId: other.id, name: '新名称' }])
  expect(filterCalendarIndex(renamed, '新名称').dates).toEqual(['2027-01-01', '2027-01-03'])
  expect(filterCalendarIndex(renamed, '客户终版').dates).toEqual([])
  expect(filterCalendarIndex(indexCalendar([p], '2026-12-20', '', false), '新名称').dates).toEqual([])
})

it('待办已占满摘要时仍优先展示后续文件的产出', () => {
  const first = event.items[0]
  const crowded = { ...first, tasks: Array.from({ length: 50 }, (_, n) => ({ ...first.tasks[0], name: '交接 ' + n, position: n + 1 })) }
  const last = { ...first, id: 'last', name: '设备', tasks: [], attachments: [] }
  const p = { ...project, events: [{ ...event, items: [crowded, last] }] }
  const outputs = ['甲', '乙', '丙', '丁'].map(name => ({ itemId: last.id, name: '交接' + name }))
  const details = (size: number) => calendarSearchDetails(
    indexCalendar([p], '2026-12-20', '', false, outputs.slice(0, size)).days.get('2027-01-01')![0], '交接 49')
  expect(details(1)).toEqual(['产出 · 设备 · 交接甲', '待办 · 交接 49', '待办 · 交接 0'])
  expect(details(4)).toEqual(['产出 · 设备 · 交接甲', '产出 · 设备 · 交接乙', '产出 · 设备 · 交接丙'])
})
