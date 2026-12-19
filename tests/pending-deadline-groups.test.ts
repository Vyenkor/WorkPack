import { expect, it } from 'vitest'
import { defaultPendingFilter, groupPendingRows, parsePendingViewState, serializePendingViewState } from '../src/shared/model'

it('按资料截止分组并按日期排序，组内保持原顺序，未设截止排最后', () => {
  const row = (id: string, deadline?: string) => ({
    project: { id: 'p', name: '项目' },
    event: { id, name: id, owner: '', date: '2020-01-01', deadline }
  })
  const rows = [row('无'), row('晚甲', '2027-01-02'), row('早', '2026-12-19'),
    row('晚乙', '2027-01-02'), row('空', '')]
  const groups = groupPendingRows(rows, 'deadline')
  expect(groups.map(group => group.label)).toEqual(['2026-12-19', '2027-01-02', '未设截止'])
  expect(groups.map(group => group.rows.map(row => row.event.id))).toEqual([['早'], ['晚甲', '晚乙'], ['无', '空']])
  expect(groupPendingRows([], 'deadline')).toEqual([])
  expect(groupPendingRows(rows, 'none')[0].rows).toEqual(rows)
})

it('截止日分组可保存并兼容旧设置', () => {
  const state = { filter: { ...defaultPendingFilter(), keyword: '签收' }, groupBy: 'deadline' as const }
  expect(parsePendingViewState(serializePendingViewState(state))).toEqual(state)
  expect(parsePendingViewState({ groupBy: 'owner' }).groupBy).toBe('owner')
  expect(parsePendingViewState({ groupBy: 'unknown' }).groupBy).toBe('project')
})
