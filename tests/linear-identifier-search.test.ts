import { describe, expect, it } from 'vitest'
import { createGlobalSearchIndex } from '../src/shared/global-search'
import { defaultPendingFilter, linearIdentifierMatched, matchesPendingQuery, pendingKeywordTarget, type Project } from '../src/shared/model'
import { calendarFileRows, calendarSearchDetails, filterCalendarIndex, indexCalendar } from '../src/renderer/src/calendar'

function project(id: string, identifier: string): Project {
  const eventId = 'e' + id
  const itemId = 'i' + id
  return {
    id, name: '培训室', customer: '客户', contact: '', owner: '王工', note: '', folder: '', folderExists: true,
    events: [{
      id: eventId, projectId: id, name: '验收', date: '2027-01-01', deadline: '2027-01-03',
      owner: '陈工', templateId: '', templateIds: [], linear: { externalId: 'remote' + id, identifier },
      items: [{
        id: itemId, eventId, name: '签收单', note: '', templateId: null,
        tasks: [{ id: 't' + id, itemId, name: '客户签字', done: false, position: 1 }],
        attachments: [{ id: 'a' + id, itemId, name: '报告.pdf', path: '', exists: true, createdAt: '' }]
      }, {
        id: 'other' + id, eventId, name: '其他文件', note: '', templateId: null, tasks: [], attachments: []
      }]
    }]
  }
}

describe('Linear 来源编号离线搜索', () => {
  const projects = [project('1', 'WP-123'), project('2', 'WP-124')]
  it('全局搜索组合编号及本地字段，保持同名归属和普通搜索语义', () => {
    const search = createGlobalSearchIndex(projects)
    expect(search('wp-123')).toMatchObject([{ key: 'event:e1', matchedField: 'Linear 编号', matchedText: 'WP-123' }])
    expect(search('wp-123 验收').map(row => row.key)).toEqual(['event:e1'])
    expect(search('WP-123 签收单').map(row => row.key)).toEqual(['item:i1'])
    expect(search('客户签字 wp-123').map(row => row.key)).toEqual(['task:t1'])
    expect(search('wp-123 报告.PDF').map(row => row.key)).toEqual(['attachment:a1'])
    expect(search('ＷＰ－１２３ 报告.ＰＤＦ').map(row => row.key)).toEqual(['attachment:a1'])
    expect(search('wp-12 签字')).toEqual([])
    expect(search('wp-123 不存在')).toEqual([])
    expect(search('验收 签字')).toEqual([])
    expect(search('客户签字').map(row => row.key)).toEqual(['task:t1', 'task:t2'])
  })
  it('待处理与日历组合编号和文件待办并定位原项', () => {
    const p = projects[0], event = p.events[0], item = event.items[0]
    const row = { project: p, event, item }
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), keyword: 'wp-123 签字' })).toBe(true)
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), keyword: 'wp-124 签字' })).toBe(false)
    expect(pendingKeywordTarget(row, 'wp-123 签字')).toEqual({ kind: 'task', id: 't1' })
    expect(pendingKeywordTarget(row, 'wp-123 报告')).toEqual({ kind: 'attachment', id: 'a1' })
    expect(linearIdentifierMatched('WP-123', 'wp-123 签字')).toBe(true)
    expect(linearIdentifierMatched('WP-123', '签字')).toBe(false)
    expect(linearIdentifierMatched('WP-123', 'ｗｐ－１２３　签字')).toBe(true)
    expect(pendingKeywordTarget(row, 'ｗｐ－１２３　签字')).toEqual({ kind: 'task', id: 't1' })
    const index = indexCalendar(projects, '2026-12-20', '', false)
    const filtered = filterCalendarIndex(index, 'wp-123 签字')
    expect(filtered.dates).toEqual(['2027-01-01', '2027-01-03'])
    const entry = filtered.days.get('2027-01-01')![0]
    expect(entry.event?.id).toBe('e1')
    expect(calendarSearchDetails(entry, 'wp-123 签字')).toEqual(['Linear 编号 · WP-123', '待办 · 客户签字'])
    expect(calendarFileRows(entry, 'wp-123 签字').map(file => [file.item.id, file.index])).toEqual([['i1', 0], ['other1', 1]])
    expect(filterCalendarIndex(indexCalendar(projects, '2026-12-20', '2', false), 'wp-123').dates).toEqual([])
  })
})
