import { z } from 'zod'
import type { LinearCustomer, LinearPage, LinearProject } from '../shared/linear'

export const linearId = z.string().min(1).max(128).regex(/^[\w-]+$/)
function safeLabelCharacters(value: string, requireUnicodeScalars: boolean) {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) return false
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        if (requireUnicodeScalars) return false
      } else index++
    } else if (requireUnicodeScalars && code >= 0xdc00 && code <= 0xdfff) return false
  }
  return true
}
export const linearLabel = z.string().trim().min(1).max(512).refine(value => safeLabelCharacters(value, false))
export const linearResponseLabel = linearLabel.refine(value => safeLabelCharacters(value, true))
const cursor = z.string().min(1).max(4096).nullable()
const resolution = z.enum(['month', 'quarter', 'halfYear', 'year']).nullable()
const pageInfo = z.object({ hasNextPage: z.boolean(), endCursor: cursor })
const priorities = ['none', 'urgent', 'high', 'normal', 'low'] as const

export const linearProjectSchema = z.object({
  id: linearId, name: linearLabel, description: z.string().max(100_000),
  url: z.string().max(4096).refine(value => {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        (url.hostname === 'linear.app' || url.hostname.endsWith('.linear.app'))
    } catch { return false }
  }),
  lead: z.object({ id: linearId, displayName: linearLabel }).nullable(),
  priority: z.number().int().min(0).max(4),
  status: z.object({ id: linearId, name: linearLabel, type: linearLabel }),
  startDate: z.iso.date().nullable(), startDateResolution: resolution,
  targetDate: z.iso.date().nullable(), targetDateResolution: resolution,
  updatedAt: z.iso.datetime({ offset: true })
})
const linearProjectResponseSchema = linearProjectSchema.extend({
  name: linearResponseLabel,
  lead: z.object({ id: linearId, displayName: linearResponseLabel }).nullable(),
  status: z.object({ id: linearId, name: linearResponseLabel, type: linearResponseLabel })
})
const customerNeed = z.object({
  project: z.object({ id: linearId }).nullable(),
  customer: z.object({ id: linearId, name: linearResponseLabel, archivedAt: z.string().nullable() }).nullable()
})

export const projectsInput = z.object({ search: z.string().trim().max(200), after: cursor }).strict()
export const customersInput = z.object({ projectId: linearId, after: cursor }).strict()

const projectFields = `
  id name url description priority updatedAt
  status { id name type }
  lead { id displayName }
  startDate startDateResolution targetDate targetDateResolution
`

export const projectUpdateQuery = `query WorkPackLinkedProject($projectId: ID!) {
  viewer { id }
  organization { id }
  projects(first: 1, includeArchived: true, filter: { id: { eq: $projectId } }) {
    nodes { ${projectFields} archivedAt trashed }
  }
}`

export const linkedCustomerQuery = `query WorkPackLinkedCustomer($projectId: ID!, $customerId: ID!) {
  viewer { id }
  organization { id }
  customerNeeds(first: 1, includeArchived: false, filter: {
    project: { id: { eq: $projectId } }, customer: { id: { eq: $customerId } }
  }) {
    nodes { project { id } customer { id name archivedAt } }
    pageInfo { hasNextPage endCursor }
  }
}`

export const projectsQuery = `query WorkPackProjects($after: String, $filter: ProjectFilter) {
  viewer { id }
  organization { id }
  projects(first: 20, after: $after, filter: $filter, includeArchived: false, orderBy: updatedAt) {
    nodes { ${projectFields} }
    pageInfo { hasNextPage endCursor }
  }
}`

export const customersQuery = `query WorkPackProjectCustomers($projectId: ID!, $after: String) {
  viewer { id }
  organization { id }
  customerNeeds(first: 50, after: $after, filter: { project: { id: { eq: $projectId } } }, includeArchived: false) {
    nodes { project { id } customer { id name archivedAt } }
    pageInfo { hasNextPage endCursor }
  }
}`

function nextPage(page: z.infer<typeof pageInfo>, after: string | null) {
  if (!page.hasNextPage) return null
  if (!page.endCursor || page.endCursor === after) throw new Error('Linear 未返回下一页的位置，请重新读取。')
  return page.endCursor
}

const projectsResponse = z.object({ projects: z.object({ nodes: z.array(linearProjectResponseSchema).max(20), pageInfo }) })
const needsResponse = z.object({ customerNeeds: z.object({ nodes: z.array(customerNeed).max(50), pageInfo }) })

export function projectPage(payload: unknown, after: string | null): LinearPage<LinearProject> {
  const parsed = projectsResponse.safeParse(payload)
  if (!parsed.success) throw new Error('Linear 项目信息不完整，请重试。')
  const { nodes, pageInfo } = parsed.data.projects
  const items = nodes.map(({ priority, ...row }) => ({ ...row, urgency: priorities[priority] }))
  return { items, next: nextPage(pageInfo, after) }
}

export function customerPage(payload: unknown, input: z.infer<typeof customersInput>): LinearPage<LinearCustomer> {
  const parsed = needsResponse.safeParse(payload)
  if (!parsed.success) throw new Error('Linear 客户信息不完整，请重试。')
  const { nodes, pageInfo } = parsed.data.customerNeeds
  const customers = new Map<string, LinearCustomer>()
  for (const { project, customer } of nodes) {
    if (project?.id !== input.projectId || !customer || customer.archivedAt) continue
    customers.set(customer.id, { id: customer.id, name: customer.name })
  }
  return { items: [...customers.values()], next: nextPage(pageInfo, input.after) }
}

const updateResponse = z.object({
  projects: z.object({ nodes: z.array(linearProjectResponseSchema.extend({
    archivedAt: z.iso.datetime({ offset: true }).nullable(), trashed: z.boolean().nullable()
  })).max(1) })
})

export function linkedProject(payload: unknown, projectId: string) {
  const parsed = updateResponse.safeParse(payload)
  if (!parsed.success) throw new Error('Linear 项目信息不完整，请重试。')
  const row = parsed.data.projects.nodes[0]
  if (!row) return { state: 'unavailable' } as const
  if (row.id !== projectId) throw new Error('来源项目不符，请重新读取。')
  const { priority, archivedAt, trashed, ...project } = row
  if (trashed) return { state: 'deleted' } as const
  if (archivedAt) return { state: 'archived' } as const
  return { state: 'ready', project: { ...project, urgency: priorities[priority] } } as const
}
