import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinearReader } from '../src/main/linear-api'
import { LinearConnection } from '../src/main/linear-connection'
import { projectPage } from '../src/main/linear-projects'
import { currentSchemaVersion, WorkPackService } from '../src/main/service'
import { createWorkspaceBackup } from '../src/main/workspace-backup'
import { restoreWorkspaceBackup } from '../src/main/workspace-restore'
import { developmentGit } from '../src/main/output-history'
import { linearProjectFields, projectFields, suggestedProjectFields, type LinearProjectField } from '../src/shared/linear'
import { exampleProject, identity, pageOf } from './linear-fixtures'

const customer = { id: 'c1', name: '培训中心' }
const project = projectPage({ projects: pageOf([exampleProject]) }, null).items[0]
const source = { workspaceId: identity.organization.id, workspace: identity.organization.name, project, customer }
const changed = {
  ...exampleProject, name: '新名称', lead: { id: 'n', displayName: '赵工' }, priority: 1,
  startDate: '2027-01-01', startDateResolution: null, targetDate: '2027-05-01',
  updatedAt: '2026-12-04T00:00:00.000Z', archivedAt: null, trashed: false,
  status: { id: 's2', name: '已完成', type: 'completed' }
}
let root: string, data: string, projects: string, id: string
let service: WorkPackService, connection: LinearConnection
let rows: unknown[], customers: unknown[], queries: string[]

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-update-'))
  data = path.join(root, '工作空间')
  projects = path.join(root, '项目')
  fs.mkdirSync(projects)
  service = new WorkPackService(data, undefined, { projectRoot: projects })
  id = service.importLinearProject({
    workspaceId: source.workspaceId, externalId: project.id, updatedAt: project.updatedAt, customerId: customer.id,
    action: 'create', values: linearProjectFields(project, customer)
  }, source)
  rows = [changed]
  customers = [{ project: { id: project.id }, customer: { ...customer, name: '实训中心', archivedAt: null } }]
  queries = []
  connection = new LinearConnection(data, new LinearReader(async (_, init) => {
    const { query, variables } = JSON.parse(String(init.body))
    queries.push(query)
    if (query.includes('WorkPackIdentity')) return Response.json({ data: identity })
    if (query.includes('WorkPackProjectCustomers')) {
      if (variables.projectId !== project.id) throw new Error()
      const page = variables.after ? pageOf(customers.slice(1)) : pageOf(customers.slice(0, 1), 'next')
      return Response.json({ data: { ...identity, customerNeeds: page } })
    }
    if (query.includes('WorkPackLinkedCustomer')) {
      if (variables.projectId !== project.id || variables.customerId !== customer.id) throw new Error()
      return Response.json({ data: { ...identity, customerNeeds: pageOf(customers) } })
    }
    if (!query.includes('WorkPackLinkedProject') || variables.projectId !== project.id) throw new Error()
    return Response.json({ data: { ...identity, projects: pageOf(rows) } })
  }), async () => true)
  await connection.connect({ key: 'synthetic-update-key', remember: false })
})

afterEach(() => {
  connection.close()
  if (service.db.open) service.close()
  fs.rmSync(root, { recursive: true, force: true })
})

async function preview() {
  const value = await connection.previewProjectUpdate(service, id)
  if (value.state !== 'ready') throw new Error('缺少预览')
  const follow = suggestedProjectFields(value)
  return { ...value, follow, confirm: (fields: LinearProjectField[] = follow) =>
    connection.confirmProjectUpdate(service, { ticket: value.ticket, follow: fields }) }
}

it('previews without writes, applies selected fields, and never renames project folders or finishes tasks', async () => {
  const eventId = service.createLibraryEvent({ projectId: id, name: '签收' })
  service.saveItem({ eventId, name: '签收单', note: '' })
  const original = service.snapshot().projects[0]
  service.saveProject({ ...original, contact: '刘老师', note: '现场资料', owner: '现场负责人' })
  const plan = await preview()
  expect(plan.follow).toEqual(['customer', 'plannedStart', 'targetDate', 'urgency'])
  expect(service.linearProjectSource(id).project.name).toBe(project.name)
  expect(plan.confirm()).toEqual({ updated: plan.follow, kept: ['name', 'owner'] })
  const updated = service.snapshot().projects[0]
  expect(updated).toMatchObject({ owner: '现场负责人', note: '现场资料', contact: '刘老师', name: original.name,
    plannedStart: changed.startDate, targetDate: changed.targetDate, customer: '实训中心', urgency: 'urgent' })
  expect(updated.events).toEqual(original.events)
  expect(service.linearProjectSource(id).project.status.name).toBe('已完成')
  expect(() => plan.confirm()).toThrow('失效')
  const resume = await preview()
  expect(resume.follow).not.toContain('owner')
  resume.confirm([...projectFields])
  expect(service.snapshot().projects[0]).toMatchObject({ owner: '赵工', name: changed.name, folder: original.folder, folderExists: true })
  expect(fs.readdirSync(projects)).toEqual([project.name])
  expect(service.linearProjectSource(id).localFields).toEqual([])
  expect(queries.every(query => query.startsWith('query WorkPack') && !query.includes('mutation'))).toBe(true)
})

it('keeps an explicit local override when the source catches up and after restart or restore', async () => {
  const plan = await preview()
  plan.confirm(plan.follow.filter(field => field !== 'urgency'))
  rows = [{ ...changed, priority: 2 }]
  ;(await preview()).confirm()
  expect(service.linearProjectSource(id).localFields).toContain('urgency')
  const git = developmentGit()
  const backup = await createWorkspaceBackup(service, git, root)
  service.close()
  service = new WorkPackService(data, undefined, { projectRoot: projects })
  rows = [changed]
  expect((await preview()).follow).not.toContain('urgency')
  const destination = path.join(root, '副本')
  fs.mkdirSync(destination)
  const restored = await restoreWorkspaceBackup(service, git, backup.folder, destination)
  const copy = new WorkPackService(restored.workspace, undefined, { projectRoot: restored.project, templateRoot: restored.template })
  try { expect(copy.linearProjectSource(id).localFields).toContain('urgency') }
  finally { copy.close() }
})

it('blocks stale, cross-workspace, forged and disconnected previews', async () => {
  const first = await preview()
  const next = await preview()
  expect(() => first.confirm()).toThrow('失效')
  expect(() => connection.confirmProjectUpdate(service, {
    ticket: next.ticket, follow: ['owner'], source: { name: '非预览值' }
  })).toThrow('失效')
  expect(() => next.confirm(['owner', 'owner'])).toThrow('失效')
  const other = new WorkPackService(path.join(root, '其他'))
  try { expect(() => connection.confirmProjectUpdate(other, { ticket: next.ticket, follow: [] })).toThrow('失效') }
  finally { other.close() }
  service.saveProject({ ...service.snapshot().projects[0], customer: '新填客户' })
  expect(() => next.confirm()).toThrow('已变化')
  const last = await preview()
  await connection.disconnect()
  expect(() => last.confirm()).toThrow('失效')
  expect(service.linearProjectSource(id).project).toEqual(project)
})

it('Linear 更新预览阻止与全角本地名称冲突的改名', async () => {
  service.saveProject({ name: 'ＡＢＣ项目', customer: '学校', owner: '孙工', contact: '', note: '' })
  rows = [{ ...changed, name: 'abc项目' }]
  const plan = await preview()
  expect(plan.blocked.name).toContain('同名')
  expect(() => plan.confirm([...plan.follow, 'name'])).toThrow('同名')
})

it('rolls back source, fields and overrides together; revalidates duplicate names and date ranges', async () => {
  const before = service.linearProjectSource(id)
  const plan = await preview()
  service.db.exec(`CREATE TRIGGER fail_pin BEFORE INSERT ON linear_project_overrides
    BEGIN SELECT RAISE(ABORT,'pin failed'); END`)
  expect(() => plan.confirm()).toThrow('pin failed')
  expect(service.linearProjectSource(id)).toEqual(before)
  service.db.exec('DROP TRIGGER fail_pin')
  service.saveProject({ name: changed.name, customer: '学校', owner: '孙工', contact: '', note: '' })
  expect(() => plan.confirm([...plan.follow, 'name'])).toThrow('同名')
  rows = [{ ...changed, startDate: '2027-04-01' }]
  const next = await preview()
  expect(() => next.confirm(['plannedStart'])).toThrow('目标完成')
  expect(service.linearProjectSource(id)).toEqual(before)
  expect(next.confirm(['plannedStart', 'targetDate']).updated).toEqual(['plannedStart', 'targetDate'])
})

it('retains local dates and names on reduced precision, invalid names or missing customer links', async () => {
  rows = [{ ...changed, name: '新:项目', targetDateResolution: 'month', lead: null }]
  customers = [{ project: { id: 'not-this-project' }, customer: { ...customer, name: '无关客户', archivedAt: null } }]
  const plan = await preview()
  expect(plan.follow).toEqual(['plannedStart', 'urgency'])
  expect(plan.customerUnavailable).toBe(true)
  expect(() => plan.confirm(['name'])).toThrow('名称')
  expect(() => plan.confirm(['customer'])).toThrow('客户关联')
  expect(() => plan.confirm(['owner'])).toThrow('负责人')
  plan.confirm()
  expect(service.linearProjectSource(id).project.targetDateResolution).toBe('month')
  expect(service.linearProjectSource(id).local).toMatchObject({ customer: customer.name, targetDate: '2027-02-03', owner: '李工' })
})

it('keeps all local data and differentiates missing, archived, trashed and invalid sources', async () => {
  const original = service.linearProjectSource(id)
  for (const [state, nodes] of [
    ['archived', [{ ...changed, archivedAt: changed.updatedAt }]],
    ['deleted', [{ ...changed, trashed: true }]],
    ['unavailable', []]
  ] as [string, unknown[]][]) {
    rows = nodes
    expect(await connection.previewProjectUpdate(service, id)).toEqual({ state })
  }
  rows = [{ ...changed, id: 'different' }]
  await expect(preview()).rejects.toThrow('不符')
  rows = [{ ...changed, updatedAt: '1999-01-01T00:00:00.000Z' }]
  await expect(preview()).rejects.toThrow('早于')
  expect(service.linearProjectSource(id)).toEqual(original)
})

it('keeps the Linear source and pins a confirmed local customer rename', () => {
  const before = service.linearProjectSource(id)
  service.saveCustomer({ previousName: customer.name, name: '培训中心新址', projectIds: [id], contact: '', note: '' })
  const after = service.linearProjectSource(id)
  expect(after.customer).toEqual(before.customer)
  expect(after.local.customer).toBe('培训中心新址')
  expect(after.localFields).toContain('customer')
})

it('upgrades version 10 links and restores old backups while preserving differences', async () => {
  service.saveProject({ ...service.snapshot().projects[0], owner: '本机负责人' })
  service.db.exec('DROP TABLE customers; DROP TABLE project_archives; DROP TABLE output_version_details; DROP TRIGGER detach_changed_restore_source; DROP TABLE output_restore_sources; DROP TABLE linear_issue_imports; DROP TABLE linear_issue_links; DROP TABLE linear_project_overrides; PRAGMA user_version=10')
  const git = developmentGit()
  const backup = await createWorkspaceBackup(service, git, root)
  service.close()
  service = new WorkPackService(data, undefined, { projectRoot: projects })
  expect(service.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
  const destination = path.join(root, '旧版恢复')
  fs.mkdirSync(destination)
  const restored = await restoreWorkspaceBackup(service, git, backup.folder, destination)
  const copy = new WorkPackService(restored.workspace, undefined, { projectRoot: restored.project, templateRoot: restored.template })
  try {
    expect(copy.linearProjectSource(id)).toEqual(service.linearProjectSource(id))
    expect(copy.linearProjectSource(id).localFields).toContain('owner')
  } finally { copy.close() }
})

it('requires an explicit, verified replacement when a customer relationship changes', async () => {
  customers = [
    { project: { id: 'different' }, customer: { id: 'wrong', name: '其他项目', archivedAt: null } },
    { project: { id: project.id }, customer: { id: 'new', name: '更新后的客户', archivedAt: null } }
  ]
  const { ticket, customerUnavailable, follow } = await preview()
  expect(customerUnavailable).toBe(true)
  const apply = (customerId: string) => connection.confirmProjectUpdate(service, { ticket, follow, customerId })
  expect(() => apply('new')).toThrow('候选客户')
  await expect(connection.updateCustomers(service, { ticket, after: 'forged' })).rejects.toThrow('失效')
  expect(await connection.updateCustomers(service, { ticket, after: null })).toEqual({ items: [], next: 'next' })
  expect(await connection.updateCustomers(service, { ticket, after: 'next' })).toEqual({
    items: [{ id: 'new', name: '更新后的客户' }], next: null
  })
  expect(() => apply('wrong')).toThrow('候选客户')
  apply('new')
  expect(service.linearProjectSource(id).customer?.id).toBe('new')
  expect(service.linearProjectSource(id).local.customer).toBe(customer.name)
  expect(service.linearProjectSource(id).localFields).toContain('customer')
})

it('invalidates a discarded preview without affecting a newer one', async () => {
  const first = await preview()
  connection.discardProjectUpdate(first.ticket)
  expect(() => first.confirm()).toThrow('失效')
  await expect(connection.updateCustomers(service, { ticket: first.ticket, after: null })).rejects.toThrow('失效')
  const newer = await preview()
  connection.discardProjectUpdate(first.ticket)
  expect(newer.confirm().updated).toEqual(newer.follow)
})
