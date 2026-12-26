import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type { LinearIssueImport, LinearIssuePreview, LinearIssuesInput, LinearIssueUpdate } from '../shared/linear-issues'
import { applyIssueUpdate, issueUpdateChoice, issueUpdatePreview } from './linear-issue-update'
import { IssuePreview } from './linear-issue-preview'
import type {
  LinearCustomer, LinearIdentity, LinearProject, LinearProjectPreview, LinearProjectSource, LinearProjectUpdate,
  LinearStatus, ProjectSelection
} from '../shared/linear'
import type { WorkPackService } from './service'
import { applyProjectUpdate, projectUpdateChoice, projectUpdatePreview } from './linear-project-update'
import { customersInput, projectsInput } from './linear-projects'
import { identitySchema, LinearReader } from './linear-api'

interface KeyProtection {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(value: string): Promise<Buffer>
  decryptStringAsync(value: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>
}

const key = z.string().trim().max(1024).regex(/^[!-~]+$/)
const connectInput = z.object({ key, remember: z.boolean() }).strict()
const savedBinding = z.object({ key, identity: identitySchema }).strict()
type Binding = z.infer<typeof savedBinding>
type Connection = Binding & { remembered: boolean }

/** Only the main process holds an active binding. Opening Settings never starts a network request. */
export class LinearConnection {
  private readonly file: string
  private active?: Connection
  private job?: AbortController
  private reading = false
  private issuePreview?: IssuePreview
  private pendingIssue?: { service: WorkPackService; draft: LinearIssueUpdate }
  private preview = new Map<string, LinearProject>()
  private contacts = new Map<string, LinearCustomer>()
  private customerProject = ''
  private pendingUpdate?: {
    service: WorkPackService; draft: LinearProjectUpdate
    customers: Map<string, LinearCustomer>; cursor: string | null
  }

  constructor(directory: string, private readonly reader: LinearReader,
    private readonly confirm: (identity: LinearIdentity) => Promise<boolean>,
    private readonly protection?: KeyProtection) {
    this.file = path.join(directory, 'linear-connection.bin')
  }

  private async exclusive<T>(operation: (signal: AbortSignal) => Promise<T>) {
    if (this.job) throw new Error('正在处理 Linear 连接，请稍后重试。')
    this.job = new AbortController()
    try { return await operation(this.job.signal) }
    finally { this.job = undefined }
  }

  private async available() {
    try { return Boolean(await this.protection?.isAsyncEncryptionAvailable()) }
    catch { return false }
  }

  private async save(binding: Binding) {
    const temp = this.file + '.tmp'
    if (!this.protection || !await this.available()) throw new Error('当前无法加密保存，请取消勾选「在此电脑上记住连接」。')
    try {
      const encrypted = await this.protection.encryptStringAsync(JSON.stringify(binding))
      fs.rmSync(temp, { force: true })
      fs.writeFileSync(temp, encrypted, { flag: 'wx', mode: 0o600 })
      fs.renameSync(temp, this.file)
    } catch {
      try { fs.rmSync(temp, { force: true }) } catch { /* Never expose OS errors to the renderer. */ }
      throw new Error('无法保存 Linear 连接。请检查本机设置目录，或仅在本次使用。')
    }
  }

  private async load(): Promise<LinearStatus> {
    if (!this.active) {
      try {
        const stat = fs.lstatSync(this.file, { throwIfNoEntry: false })
        if (!stat) return { state: 'idle', canRemember: await this.available() }
        if (!stat.isFile() || stat.size > 64 * 1024 || !this.protection || !await this.available()) return { state: 'unreadable' }
        const saved = fs.readFileSync(this.file)
        const decoded = await this.protection.decryptStringAsync(saved)
        const binding = savedBinding.parse(JSON.parse(decoded.result))
        if (decoded.shouldReEncrypt) {
          try { await this.save(binding) }
          catch {
            // Keep a binding that was decrypted successfully when atomic migration leaves the original file intact.
            const remaining = fs.lstatSync(this.file, { throwIfNoEntry: false })
            if (!remaining?.isFile() || remaining.size !== saved.length || !fs.readFileSync(this.file).equals(saved)) {
              return { state: 'unreadable' }
            }
          }
        }
        this.active = { ...binding, remembered: true }
      } catch { return { state: 'unreadable' } }
    }
    const { identity, remembered } = this.active
    return { state: 'connected', identity, remembered }
  }

  status() { return this.exclusive(() => this.load()) }

  private async read<T>(operation: (binding: Connection, signal: AbortSignal) => Promise<T>) {
    return this.exclusive(async signal => {
      this.reading = true
      try {
        await this.load()
        if (signal.aborted) throw new Error('已取消 Linear 请求。')
        if (!this.active) throw new Error('请先连接 Linear。')
        return await operation(this.active, signal)
      } finally { this.reading = false }
    })
  }

  private clearPreview() {
    this.pendingIssue = undefined
    this.pendingUpdate = undefined
    this.issuePreview = undefined
    this.preview.clear()
    this.contacts.clear()
    this.customerProject = ''
  }

  issues(scope: object, link: { workspaceId: string; externalId: string }, request: LinearIssuesInput) {
    return this.read(async (binding, signal) => {
      if (!request.after) this.issuePreview = undefined
      const preview = this.issuePreview
      if (request.after && !preview?.accepts(scope, link, request)) {
        throw new Error('分页位置已变化，请重新读取。')
      }
      const replay = preview?.replay(request.after)
      if (replay) return replay
      const page = await this.reader.issues(binding, link, request, signal)
      if (signal.aborted || this.issuePreview !== preview) throw new Error('已取消 Linear 请求。')
      const active = preview ?? new IssuePreview(scope, link, request)
      this.issuePreview = active
      return active.add(page, request.after)
    })
  }

  selectedIssues(scope: object, input: LinearIssueImport) {
    if (this.job || !this.active || !this.issuePreview) throw new Error('请重新读取 Linear 事项。')
    return {
      workspaceId: this.active.identity.workspaceId,
      retry: input.retry,
      rows: this.issuePreview.selected(scope, this.active.identity, input)
    }
  }

  closeIssues(previewId: string) {
    if (this.issuePreview?.id === previewId) this.issuePreview = undefined
  }

  projects(input: unknown) {
    return this.read(async (binding, signal) => {
      const request = projectsInput.parse(input)
      if (!request.after) this.clearPreview()
      const page = await this.reader.projects(binding, request, signal)
      for (const project of page.items) this.preview.set(project.id, project)
      return page
    })
  }

  customers(input: unknown) {
    return this.read(async (binding, signal) => {
      const request = customersInput.parse(input)
      if (!this.preview.has(request.projectId)) throw new Error('请先读取 Linear 项目。')
      if (!request.after || request.projectId !== this.customerProject) {
        this.contacts.clear()
        this.customerProject = request.projectId
      }
      const page = await this.reader.customers(binding, request, signal)
      for (const customer of page.items) this.contacts.set(customer.id, customer)
      return page
    })
  }

  // Only source values actually received in this connection may be saved.
  selectedProject(input: ProjectSelection): LinearProjectSource {
    const identity = this.active?.identity
    const project = this.preview.get(input.externalId)
    if (this.job || !identity || identity.workspaceId !== input.workspaceId ||
      !project || project.updatedAt !== input.updatedAt) throw new Error('项目预览已变化，请重新查看后导入。')
    const customer = input.customerId && this.customerProject === project.id ? this.contacts.get(input.customerId) : null
    if (input.customerId && !customer) throw new Error('请重新选择当前项目关联的客户。')
    return { workspaceId: identity.workspaceId, workspace: identity.workspace, project, customer: customer ?? null }
  }

  previewIssueUpdate(service: WorkPackService, eventId: string): Promise<LinearIssuePreview> {
    return this.read(async (binding, signal) => {
      this.pendingIssue = undefined
      const previous = service.linearIssueSource(eventId)
      const result = await this.reader.issueUpdate(binding, previous, signal)
      if (signal.aborted) throw new Error('已取消 Linear 请求。')
      if (result.state !== 'ready') return result
      const draft = issueUpdatePreview(eventId, previous, result.next)
      this.pendingIssue = { service, draft }
      return draft
    })
  }

  discardIssueUpdate(ticket: string) {
    if (this.pendingIssue?.draft.ticket === ticket) this.pendingIssue = undefined
  }

  confirmIssueUpdate(service: WorkPackService, input: unknown) {
    const choice = issueUpdateChoice.safeParse(input)
    const pending = this.pendingIssue
    if (!choice.success || !pending || this.job || pending.service !== service ||
      pending.draft.ticket !== choice.data.ticket || this.active?.identity.workspaceId !== pending.draft.previous.workspaceId) {
      throw new Error('事项预览已失效，请重新读取。')
    }
    const result = applyIssueUpdate(service, pending.draft, choice.data.follow)
    this.pendingIssue = undefined
    return result
  }

  previewProjectUpdate(service: WorkPackService, projectId: string): Promise<LinearProjectPreview> {
    return this.read(async (binding, signal) => {
      this.pendingUpdate = undefined
      const previous = service.linearProjectSource(projectId)
      const result = await this.reader.projectUpdate(binding, previous, signal)
      if (result.state !== 'ready') return result
      const draft = projectUpdatePreview(service, projectId, previous, result.next, result.customerUnavailable)
      this.pendingUpdate = { service, draft, customers: new Map(), cursor: null }
      return draft
    })
  }

  updateCustomers(service: WorkPackService, input: unknown) {
    return this.read(async (binding, signal) => {
      const selection = z.object({ ticket: z.uuid(), after: projectsInput.shape.after }).strict().safeParse(input)
      const pending = this.pendingUpdate
      if (!selection.success || !pending || service !== pending.service || pending.draft.ticket !== selection.data.ticket ||
        pending.draft.next.workspaceId !== binding.identity.workspaceId || pending.cursor !== selection.data.after) {
        throw new Error('客户预览已失效，请重新读取项目。')
      }
      const page = await this.reader.customers(binding, {
        projectId: pending.draft.next.project.id, after: pending.cursor
      }, signal)
      if (this.pendingUpdate !== pending || signal.aborted) throw new Error('已取消 Linear 请求。')
      if (!pending.cursor) pending.customers.clear()
      for (const customer of page.items) pending.customers.set(customer.id, customer)
      pending.cursor = page.next
      return page
    })
  }

  discardProjectUpdate(ticket: string) {
    if (this.pendingUpdate?.draft.ticket === ticket) this.pendingUpdate = undefined
  }

  confirmProjectUpdate(service: WorkPackService, input: unknown) {
    const choice = projectUpdateChoice.safeParse(input)
    const pending = this.pendingUpdate
    if (!choice.success || !pending || this.job || pending.service !== service ||
        pending.draft.ticket !== choice.data.ticket || this.active?.identity.workspaceId !== pending.draft.next.workspaceId) {
      throw new Error('项目预览已失效，请重新读取。')
    }
    const customer = choice.data.customerId ? pending.customers.get(choice.data.customerId) : undefined
    if (choice.data.customerId && !customer) throw new Error('请从此项目的候选客户中选择。')
    const result = applyProjectUpdate(service, pending.draft, choice.data.follow, customer)
    this.pendingUpdate = undefined
    return result
  }

  cancel() { if (this.reading) this.job?.abort() }

  connect(input: unknown) {
    return this.exclusive(async signal => {
      const parsed = connectInput.safeParse(input)
      if (!parsed.success) throw new Error('请填写有效的 Linear 个人 API 密钥。')
      const before = await this.load()
      if (before.state !== 'idle') throw new Error('请先断开已有的 Linear 连接。')
      const { key, remember } = parsed.data
      const identity = await this.reader.identify(key, signal)
      if (!await this.confirm(identity) || signal.aborted) return before
      if (remember) await this.save({ key, identity })
      this.active = { key, identity, remembered: remember }
      return this.load()
    })
  }

  check() {
    return this.exclusive(async signal => {
      await this.load()
      const previous = this.active
      if (!previous) throw new Error('请先连接 Linear。')
      const identity = await this.reader.identify(previous.key, signal)
      if (previous.identity.workspaceId !== identity.workspaceId || previous.identity.accountId !== identity.accountId) {
        throw new Error('Linear 工作空间或账号发生变化，请断开后重新确认。')
      }
      if (previous.remembered) await this.save({ key: previous.key, identity })
      this.active = { ...previous, identity }
      return this.load()
    })
  }

  disconnect() {
    return this.exclusive(async () => {
      try {
        fs.rmSync(this.file + '.tmp', { force: true })
        fs.rmSync(this.file, { force: true })
      } catch { throw new Error('无法清除本机保存的连接，请检查设置目录的写入权限。') }
      this.active = undefined
      this.clearPreview()
      return this.load()
    })
  }

  close() {
    this.job?.abort()
    this.clearPreview()
    this.active = undefined
  }
}
