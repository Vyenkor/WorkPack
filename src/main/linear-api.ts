import { z } from 'zod'
import { issuePage, issuesQuery, issueUpdateQuery, linkedIssue } from './linear-issues'
import type { LinearIssueDetails, LinearIssuesInput } from '../shared/linear-issues'
import type { LinearIdentity, LinearProjectSource } from '../shared/linear'
import {
  linearId as id, linearLabel as label, projectsInput, customersInput,
  projectsQuery, customersQuery, projectPage, customerPage, linkedProject, projectUpdateQuery, linkedCustomerQuery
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
function requestAbortError(caller: AbortSignal, timed: AbortSignal) {
  if (caller.aborted) return new Error('已取消 Linear 请求。')
  if (timed.aborted) return new Error('连接 Linear 超时，请检查网络后重试。')
}

// Twenty projects may each contain a 100,000-character description. Count decoded
// response bytes as well as the advertised length, since transfer encoding can differ.
const maxResponseBytes = 16 * 1024 * 1024
type BodyResult = { ok: true; value: unknown } | { ok: false }
type ResponseBodyResult = { ok: true; value: unknown } | { ok: false; error: Error }

async function readJson(response: Response, signal: AbortSignal): Promise<BodyResult> {
  const length = response.headers.get('content-length')
  const reader = response.body?.getReader()
  if (!reader) return { ok: false }
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    if (signal.aborted || (length && /^\d+$/.test(length) && Number(length) > maxResponseBytes)) {
      cancel()
      return { ok: false }
    }
    const chunks: Buffer[] = []
    let block = Buffer.alloc(0)
    let used = 0
    let bytes = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (signal.aborted) return { ok: false }
      if (done) break
      bytes += value.byteLength
      if (bytes > maxResponseBytes) {
        cancel()
        return { ok: false }
      }
      let offset = 0
      while (offset < value.byteLength) {
        if (used === block.length) {
          block = Buffer.allocUnsafe(64 * 1024)
          chunks.push(block)
          used = 0
        }
        const size = Math.min(block.length - used, value.byteLength - offset)
        block.set(value.subarray(offset, offset + size), used)
        used += size
        offset += size
      }
    }
    try {
      return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes))) as unknown }
    } catch { return { ok: false } }
  } catch {
    return { ok: false }
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

async function responseBody(response: Response, caller: AbortSignal, timed: AbortSignal,
  signal: AbortSignal): Promise<ResponseBodyResult> {
  const afterHeaders = requestAbortError(caller, timed)
  if (afterHeaders) {
    void response.body?.cancel().catch(() => {})
    return { ok: false, error: afterHeaders }
  }
  if (!response.ok && response.status !== 400) {
    void response.body?.cancel().catch(() => {})
    const afterDiscard = requestAbortError(caller, timed)
    return afterDiscard ? { ok: false, error: afterDiscard } : { ok: true, value: undefined }
  }
  const parsed = await readJson(response, signal)
  if (!parsed.ok) return { ok: false, error: requestAbortError(caller, timed) ?? new Error(invalidResponse) }
  const afterBody = requestAbortError(caller, timed)
  return afterBody ? { ok: false, error: afterBody } : { ok: true, value: parsed.value }
}

/** Every operation is defined here. Neither the URL nor the GraphQL document comes from IPC. */
export class LinearReader {
  constructor(private readonly request: (url: string, init: RequestInit) => Promise<Response>) {}

  private async query(key: string, query: string, signal: AbortSignal, variables?: Record<string, unknown>) {
    const timed = AbortSignal.timeout(15_000)
    const requestSignal = AbortSignal.any([signal, timed])
    let response: Response
    try {
      response = await this.request('https://api.linear.app/graphql', {
        method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit',
        headers: { Authorization: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }), signal: requestSignal
      })
    } catch {
      throw requestAbortError(signal, timed) ?? new Error('暂时无法读取 Linear，请检查网络后重试。')
    }
    const parsedBody = await responseBody(response, signal, timed, requestSignal)
    if (!parsedBody.ok) throw parsedBody.error
    const body = parsedBody.value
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

  async issueUpdate(binding: Authorization, source: LinearIssueDetails, signal: AbortSignal) {
    if (binding.identity.workspaceId !== source.workspaceId) throw new Error('请连接此事项关联的 Linear 工作空间。')
    const data = await this.read(binding, issueUpdateQuery, { issueId: source.issue.id }, signal)
    return linkedIssue(data, source.issue)
  }

  async projectUpdate(binding: Authorization, source: LinearProjectSource, signal: AbortSignal) {
    if (binding.identity.workspaceId !== source.workspaceId) throw new Error('请连接此项目关联的 Linear 工作空间。')
    const projectId = source.project.id
    const result = linkedProject(await this.read(binding, projectUpdateQuery, { projectId }, signal), projectId)
    if (result.state !== 'ready') return result
    if (Date.parse(result.project.updatedAt) < Date.parse(source.project.updatedAt)) {
      throw new Error('读取到的项目早于本地来源记录，请稍后重试。')
    }
    let customer = source.customer
    let customerUnavailable = false
    if (customer) {
      const customerId = customer.id
      const payload = await this.read(binding, linkedCustomerQuery, { projectId, customerId }, signal)
      const valid = customerPage(payload, { projectId, after: null }).items.find(item => item.id === customerId)
      if (valid) customer = valid
      else customerUnavailable = true
    }
    const next: LinearProjectSource = {
      workspaceId: source.workspaceId, workspace: binding.identity.workspace, project: result.project, customer
    }
    return { state: 'ready', next, customerUnavailable } as const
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
