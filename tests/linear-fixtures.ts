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
