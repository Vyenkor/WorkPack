import { expect, it } from 'vitest'
import { pendingCalendarDestination } from '../src/renderer/src/calendar'
import { defaultPendingFilter, type Project } from '../src/shared/model'

const project: Project = {
  id: 'p', name: '项目', customer: '', contact: '', owner: '', note: '', folder: '', folderExists: true,
  events: [{ id: 'e', projectId: 'p', name: '事项', date: '2026-12-01', deadline: '2027-01-01',
    owner: '', templateId: '', templateIds: [], items: [] }]
}

it('截止分组定位资料截止类型并保留项目范围', () => {
  const filter = { ...defaultPendingFilter(), projectId: 'p', keyword: '文件' }
  expect(pendingCalendarDestination('2027-01-01', filter, [project], '2026-12-20'))
    .toMatchObject({ day: '2027-01-01', projectId: 'p', kind: 'deadline', onlyPending: true, query: '', undated: false })
  expect(pendingCalendarDestination('2026-12-20', { ...filter, projectId: '', eventId: 'e', status: 'done' }, [project], '2026-12-20'))
    .toMatchObject({ day: '', projectId: 'p', kind: 'deadline', onlyPending: false })
  expect(pendingCalendarDestination('', filter, [project], '2026-12-20')).toBeNull()
  expect(pendingCalendarDestination('未设截止', filter, [project], '2026-12-20')).toBeNull()
})
