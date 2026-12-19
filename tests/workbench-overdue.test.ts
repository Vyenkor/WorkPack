import { describe, expect, it } from 'vitest'
import type { BusinessEvent, Item } from '../src/shared/model'
import { gaps, matchesPendingQuery, defaultPendingFilter } from '../src/shared/model'
import { overduePendingCount } from '../src/renderer/src/workbench'

const today = '2028-01-01'
function item(id: string, done: boolean, exists?: boolean): Item {
  return { id, eventId: 'e', name: id, note: '', templateId: null,
    tasks: [{ id: 't' + id, itemId: id, name: '准备文件', done, position: 0 }],
    attachments: exists === undefined ? [] : [{ id: 'a' + id, itemId: id, name: '附件', path: 'file', exists, createdAt: '' }] }
}
function event(deadline: string, items: Item[]): BusinessEvent {
  return { id: 'e', projectId: 'p', templateId: '', templateIds: [], name: '事项', date: '', deadline, owner: '', items }
}
describe('工作台逾期文件', () => {
  it('按文件缺口去重计数，与逾期待处理筛选一致', () => {
    const late = event('2027-12-31', [item('缺文件', false), item('已完成', true, true), item('附件失效', true, false)])
    const events = [late, event(today, [item('今天', false)]), event('', [item('无日期', false)]), event('2027-12-30', [])]
    const rows = events.flatMap(event => event.items.map(item => ({ event, item, gaps: gaps(item) })))
    expect(overduePendingCount(rows, today)).toBe(2)
    const project = { id: 'p', name: '项目', customer: '', contact: '', owner: '', note: '', folder: '', folderExists: true, events }
    expect(rows.filter(row => matchesPendingQuery({ ...row, project }, { ...defaultPendingFilter(), deadline: 'overdue' }, today))).toHaveLength(2)
    expect(overduePendingCount([], today)).toBe(0)
    expect(overduePendingCount(rows, '2027-12-30')).toBe(0)
  })
})
