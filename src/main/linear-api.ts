import { z } from 'zod'
import { issuePage, issuesQuery } from './linear-issues'
import type { LinearIssuesInput } from '../shared/linear-issues'
import type { LinearIdentity } from '../shared/linear'
import {
  linearId as id, linearLabel as label, projectsInput, customersInput,
  projectsQuery, customersQuery, projectPage, customerPage
} from './linear-projects'

interface Authorization { key: string; identity: LinearIdentity }
const source = z.object({ organization: z.object({ id }), viewer: z.object({ id }) })

const identityQuery = `query WorkPackIdentity {
  viewer { id displayName }
  organization { id name }
}`

const identityResponse = z.object({
  organization: z.object({ id, name: label }),
  viewer: z.object({ id, displayName: label })
})
export const identitySchema = z.object({
  workspaceId: id, workspace: label, accountId: id, account: label
})

const responseSchema = z.object({
  data: z.unknown(),
  errors: z.array(z.object({ extensions: z.object({ code: z.string().optional() }).nullish() })).optional()
})

const accessError = 'Linear 拒绝了请求，请检查密钥及读取权限。'
const rateLimit = 'Linear 请求次数已达上限，请稍后重试。'
const invalidResponse = 'Linear 返回的信息不完整，请重试。'

/** Every operation is defined here. Neither the URL nor the GraphQL document comes from IPC. */
export class LinearReader {
  constructor(private readonly request: (url: string, init: RequestInit) => Promise<Response>) {}

  private async query(key: string, query: string, signal: AbortSignal, variables?: Record<string, unknown>) {
    const timed = AbortSignal.timeout(15_000)
    let response: Response
    let body: unknown
    try {
      response = await this.request('https://api.linear.app/graphql', {
        method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit',
        headers: { Authorization: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }), signal: AbortSignal.any([signal, timed])
      })
      if (response.ok || response.status === 400) body = await response.json()
    } catch {
      if (signal.aborted) throw new Error('已取消 Linear 请求。')
      if (timed.aborted) throw new Error('连接 Linear 超时，请检查网络后重试。')
      throw new Error('暂时无法读取 Linear，请检查网络后重试。')
    }
    if (response.status === 401 || response.status === 403) throw new Error(accessError)
    if (response.status === 429) throw new Error(rateLimit)
    if (!response.ok && response.status !== 400) throw new Error('Linear 暂时不可用，请稍后重试。')
    const result = responseSchema.safeParse(body)
    if (!result.success) throw new Error(invalidResponse)
    const errors = result.data.errors ?? []
    if (errors.some(error => error.extensions?.code === 'RATELIMITED')) throw new Error(rateLimit)
    if (errors.some(error => ['AUTHENTICATION_ERROR', 'FORBIDDEN'].includes(error.extensions?.code ?? ''))) {
      throw new Error(accessError)
    }
    // Discard partial data and all server-provided error text.
    if (!response.ok || errors.length) throw new Error(invalidResponse)
    if (signal.aborted) throw new Error('已取消 Linear 请求。')
    return result.data.data
  }

  private async read(binding: Authorization, query: string, variables: Record<string, unknown>, signal: AbortSignal) {
    const payload = await this.query(binding.key, query, signal, variables)
    const ids = source.safeParse(payload)
    if (!ids.success) throw new Error(invalidResponse)
    if (ids.data.organization.id !== binding.identity.workspaceId || ids.data.viewer.id !== binding.identity.accountId) {
      throw new Error('Linear 工作空间或账号发生变化，请断开后重新确认。')
    }
    if (JSON.stringify(payload).includes(binding.key)) throw new Error(invalidResponse)
    return payload
  }

  async issues(binding: Authorization, link: { workspaceId: string; externalId: string },
    input: Pick<LinearIssuesInput, 'search' | 'after'>, signal: AbortSignal) {
    if (binding.identity.workspaceId !== link.workspaceId) throw new Error('请连接此项目关联的 Linear 工作空间。')
    const filter = {
      project: { id: { eq: link.externalId } },
      ...(input.search ? { title: { containsIgnoreCase: input.search } } : {})
    }
    const payload = await this.read(binding, issuesQuery, { filter, after: input.after }, signal)
    return issuePage(payload, link.externalId, input.after)
  }

  async projects(binding: Authorization, input: unknown, signal: AbortSignal) {
    const request = projectsInput.safeParse(input)
    if (!request.success) throw new Error('请检查项目名称或重新加载列表。')
    const { search, after } = request.data
    const filter = search ? { name: { containsIgnoreCase: search } } : null
    const payload = await this.read(binding, projectsQuery, { after, filter }, signal)
    return projectPage(payload, after)
  }

  async customers(binding: Authorization, input: unknown, signal: AbortSignal) {
    const request = customersInput.safeParse(input)
    if (!request.success) throw new Error('请选择 Linear 项目。')
    const payload = await this.read(binding, customersQuery, request.data, signal)
    return customerPage(payload, request.data)
  }

  async identify(key: string, signal: AbortSignal): Promise<LinearIdentity> {
    const parsed = identityResponse.safeParse(await this.query(key, identityQuery, signal))
    if (!parsed.success) throw new Error(invalidResponse)
    const { organization, viewer } = parsed.data
    const identity = {
      workspaceId: organization.id, workspace: organization.name,
      accountId: viewer.id, account: viewer.displayName
    }
    if (Object.values(identity).some(text => text.includes(key))) throw new Error(invalidResponse)
    return identity
  }
}
