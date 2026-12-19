export const identity = {
  organization: { id: 'work1', name: '交付组' },
  viewer: { id: 'user1', displayName: '王工' }
}
export const exampleProject = {
  id: 'project-one', name: '培训室改造', url: 'https://linear.app/example/project/training-1',
  description: '清点到货设备，核对签收材料', priority: 2,
  lead: { id: 'engineer1', displayName: '李工' }, status: { id: 's1', name: '进行中', type: 'started' },
  startDate: '2026-10-01', startDateResolution: 'quarter',
  targetDate: '2027-02-03', targetDateResolution: null,
  updatedAt: '2026-12-01T00:00:00.000Z'
}
export function pageOf(nodes: unknown[], endCursor: string | null = null) {
  return { nodes, pageInfo: { hasNextPage: Boolean(endCursor), endCursor } }
}

export const exampleIssue = {
  id: 'issue1', identifier: 'WP-21', title: '验收文件确认', project: { id: exampleProject.id },
  description: '核对清单并交给客户签字', url: 'https://linear.app/example/issue/WP-21',
  priority: 2, dueDate: '2027-01-15', updatedAt: '2026-12-03T09:00:00.000Z',
  assignee: { id: 'engineer2', displayName: '陈工' }, state: { id: 's1', name: '待处理', type: 'unstarted' },
  archivedAt: null, trashed: false
}
