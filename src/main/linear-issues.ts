import { z } from 'zod'
import type { LinearPage } from '../shared/linear'
import type { LinearIssue } from '../shared/linear-issues'
import { linearId, linearLabel, linearProjectSchema, projectsInput } from './linear-projects'

export const issuesInput = projectsInput.extend({ projectId: z.uuid() }).strict()
const priority = ['none', 'urgent', 'high', 'normal', 'low'] as const
const common = linearProjectSchema.shape
export const issueSchema = z.object({
  id: linearId, identifier: linearLabel, title: linearLabel, url: common.url,
  project: z.object({ id: linearId }).nullable(),
  description: common.description.nullable(), assignee: common.lead,
  state: common.status, priority: common.priority, updatedAt: common.updatedAt,
  dueDate: z.iso.date().nullable(), archivedAt: z.iso.datetime({ offset: true }).nullable(),
  trashed: z.boolean().nullable()
})
const response = z.object({
  issues: z.object({
    nodes: z.array(issueSchema).max(20),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: projectsInput.shape.after })
  })
})

export const issuesQuery = `query WorkPackProjectIssues($filter: IssueFilter!, $after: String) {
  viewer { id }
  organization { id }
  issues(first: 20, after: $after, filter: $filter, includeArchived: false, orderBy: updatedAt) {
    nodes {
      id identifier title url description priority dueDate updatedAt archivedAt trashed
      project { id }
      state { id name type }
      assignee { id displayName }
    }
    pageInfo { hasNextPage endCursor }
  }
}`

export function issuePage(payload: unknown, projectId: string, after: string | null): LinearPage<LinearIssue> {
  const parsed = response.safeParse(payload)
  if (!parsed.success) throw new Error('Linear 事项信息不完整，请重试。')
  const { nodes, pageInfo } = parsed.data.issues
  if (pageInfo.hasNextPage && (!pageInfo.endCursor || pageInfo.endCursor === after)) {
    throw new Error('Linear 未返回下一页的位置，请重新读取。')
  }
  const items: LinearIssue[] = []
  for (const { project, archivedAt, trashed, priority: level, ...issue } of nodes) {
    if (project?.id !== projectId || archivedAt || trashed) continue
    items.push({ ...issue, projectId, urgency: priority[level] })
  }
  return { items, next: pageInfo.hasNextPage ? pageInfo.endCursor : null }
}
