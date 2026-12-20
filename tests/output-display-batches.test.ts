import { expect, it } from 'vitest'
import { displayOutputGroups, filterOutputLibrary, groupOutputLibrary, defaultOutputLibraryFilters, type OutputLibraryRow } from '../src/renderer/src/output-library'

it('displays batches in group order with complete group counts and full filtering', () => {
  const rows = Array.from({ length: 65 }, (_, index) => ({
    id: String(index), name: `文件${index}`, projectId: index % 2 ? 'b' : 'a', projectName: index % 2 ? '乙' : '甲',
    customer: '', eventId: 'event', eventName: '事项', currentVersion: 1,
    exists: true, contentMismatch: false, archiveMissing: false, supported: true
  } satisfies OutputLibraryRow))
  const groups = groupOutputLibrary(rows, 'project')
  const first = displayOutputGroups(groups, 30)
  expect(first).toHaveLength(1)
  expect(first[0].total).toBe(33)
  expect(first[0].rows.map(row => row.id)).toEqual(groups[0].rows.slice(0, 30).map(row => row.id))
  const second = displayOutputGroups(groups, 60)
  expect(second.map(group => [group.rows.length, group.total])).toEqual([[33, 33], [27, 32]])
  expect(displayOutputGroups(groups, 90).flatMap(group => group.rows)).toEqual(groups.flatMap(group => group.rows))
  expect(filterOutputLibrary(rows, { ...defaultOutputLibraryFilters(), keyword: '文件64' }).map(row => row.id)).toEqual(['64'])
})
