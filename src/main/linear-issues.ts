import { z } from 'zod'
import type { LinearPage } from '../shared/linear'
import type { LinearIssue } from '../shared/linear-issues'
import { linearId, linearLabel, linearProjectSchema, linearProjectResponseSchema, linearResponseLabel, projectsInput } from './linear-projects'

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
const incoming = linearProjectResponseSchema.shape
const issueResponseSchema = issueSchema.extend({
  identifier: linearResponseLabel, title: linearResponseLabel,
  description: incoming.description.nullable(), url: incoming.url,
  assignee: incoming.lead, state: incoming.status
})
const response = z.object({
  issues: z.object({
    nodes: z.array(issueResponseSchema).max(20),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: projectsInput.shape.after })
  })
})

const issueFields = `
  id identifier title url description priority dueDate updatedAt archivedAt trashed
  state { id name type }
  assignee { id displayName }
`
export const issuesQuery = `query WorkPackProjectIssues($filter: IssueFilter!, $after: String) {
  viewer { id }
  organization { id }
  issues(first: 20, after: $after, filter: $filter, includeArchived: false, orderBy: updatedAt) {
    nodes { ${issueFields} project { id } }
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

export const issueUpdateQuery = `query WorkPackLinkedIssue($issueId: ID!) {
  viewer { id }
  organization { id }
  issues(first: 1, includeArchived: true, filter: { id: { eq: $issueId } }) {
    nodes { ${issueFields} project { id name } }
  }
}`

const linkedResponse = z.object({
  issues: z.object({ nodes: z.array(issueResponseSchema.extend({
    project: z.object({ id: linearId, name: linearResponseLabel }).nullable()
  })).max(1) })
})

export function linkedIssue(data: unknown, previous: LinearIssue) {
  const parsed = linkedResponse.safeParse(data)
  if (!parsed.success) throw new Error('Linear 事项信息不完整，请重试。')
  const result = parsed.data.issues.nodes[0]
  if (!result) return { state: 'unavailable' } as const
  if (result.id !== previous.id) throw new Error('来源事项不符，请重新读取。')
  if (Date.parse(result.updatedAt) < Date.parse(previous.updatedAt)) {
    throw new Error('读取到的事项早于本地来源记录，请稍后重试。')
  }
  const { archivedAt, trashed, project, priority: level, ...issue } = result
  if (trashed) return { state: 'deleted' } as const
  if (archivedAt) return { state: 'archived' } as const
  if (project?.id !== previous.projectId) return { state: 'transferred', project: project?.name ?? null } as const
  return { state: 'ready', next: { ...issue, projectId: project.id, urgency: priority[level] } } as const
}
