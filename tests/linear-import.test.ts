import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinearReader } from '../src/main/linear-api'
import { LinearConnection } from '../src/main/linear-connection'
import { projectPage } from '../src/main/linear-projects'
import { parseProjectLink } from '../src/main/linear-project-links'
import { WorkPackService } from '../src/main/service'
import { createWorkspaceBackup } from '../src/main/workspace-backup'
import { restoreWorkspaceBackup } from '../src/main/workspace-restore'
import { developmentGit } from '../src/main/output-history'
import { linearProjectFields, type LinearProjectImport, type LinearProjectSource } from '../src/shared/linear'
import { exampleProject, identity, pageOf } from './linear-fixtures'

const project = projectPage({ projects: pageOf([exampleProject]) }, null).items[0]
const customer = { id: 'c1', name: '培训中心' }
const source: LinearProjectSource = { workspaceId: 'work1', workspace: '交付组', project, customer }
const selection = { workspaceId: 'work1', externalId: project.id, updatedAt: project.updatedAt, customerId: customer.id }
const request: LinearProjectImport = { ...selection, action: 'create', values: linearProjectFields(project, customer) }
let root: string, projects: string, data: string, service: WorkPackService
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-linear-import-'))
  projects = path.join(root, '项目')
  fs.mkdirSync(projects)
  data = path.join(root, '本机')
  service = new WorkPackService(data, undefined, { projectRoot: projects })
})
afterEach(() => {
  if (service.db.open) service.close()
  fs.rmSync(root, { recursive: true, force: true })
})

it('creates an independent project once, keeps coarse dates out of the calendar and retains local fields', () => {
  const id = service.importLinearProject(request, source)
  expect(service.importLinearProject(request, source)).toBe(id)
  expect(service.snapshot().projects).toHaveLength(1)
  const row = service.snapshot().projects[0]
  expect(row).toMatchObject({ owner: '李工', customer: customer.name, plannedStart: '', targetDate: '2027-02-03',
    note: '', urgency: 'high', linear: { workspaceId: 'work1', externalId: project.id } })
  expect(service.linearProjectSource(id)).toMatchObject({ ...source, localFields: [] })
  service.saveProject({ ...row, note: '仅本机可见', owner: '本机负责人' })
  expect(service.importLinearProject(request, source)).toBe(id)
  expect(service.linearProjectSource(id).localFields).toEqual(['owner'])
  expect(service.snapshot().projects[0].note).toBe('仅本机可见')
  expect(fs.readdirSync(row.folder)).toEqual(['.workpack-project.json'])
  service.close()
  service = new WorkPackService(data, undefined, { projectRoot: projects })
  expect(service.linearProjectSource(id).project.startDateResolution).toBe('quarter')
  const other = { ...source, workspaceId: 'work2' }
  const second = service.importLinearProject({ ...request, workspaceId: 'work2', values: { ...request.values, name: '另一个项目' } }, other)
  expect(second).not.toBe(id)
})

it('Linear 导入按规范化名称查重，保留本地原名且不自动关联', () => {
  const id = service.saveProject({ name: 'Ｖｉｐ客户', owner: '甲', customer: '客户', contact: '', note: '' })
  expect(() => service.importLinearProject({ ...request, values: { ...request.values, name: 'VIP客户' } }, source)).toThrow('同名')
  expect(service.snapshot().projects.map(p => p.name)).toEqual(['Ｖｉｐ客户'])
  expect(service.hasLinearProjectNameConflict('vip客户', id)).toBe(false)
})

function addOutput(projectId: string, file: string) {
  const eventId = service.createLibraryEvent({ projectId, name: '设备交付' })
  service.saveItem({ eventId, name: '签收单', note: '' })
  const itemId = service.snapshot().projects.find(p => p.id === projectId)!.events[0].items[0].id
  service.recordOutput(file, { projectId, itemId, version: 1, outputId: randomUUID(),
    imported: true, sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') })
}

it('Linear 同名项目同时存在时优先提示关联可用项目，只剩已移除项目时提示恢复', () => {
  const fields = { owner: '甲', customer: '客户', contact: '', note: '' }
  const removed = service.saveProject({ ...fields, name: 'Ｖｉｐ客户' })
  const file = path.join(service.snapshot().projects[0].folder, '保留.pdf')
  fs.writeFileSync(file, 'local')
  addOutput(removed, file)
  service.removeRecord({ kind: 'project', targetId: removed })
  const active = service.saveProject({ ...fields, name: 'VIP客户' })
  const create = () => service.importLinearProject({ ...request, values: { ...request.values, name: 'vip客户' } }, source)
  expect(create).toThrow('关联已有项目')
  expect(service.hasLinearProjectNameConflict('vip客户', active)).toBe(true)
  service.deleteProject(active)
  expect(create).toThrow('已移除')
})

it('never matches by name and links existing local records without changing their folders, files or metadata', () => {
  const localId = service.saveProject({ name: project.name, owner: '甲', customer: '自有客户', contact: '本地联系人', note: '现场记录' })
  const before = service.snapshot().projects[0]
  const file = path.join(before.folder, '保留.pdf')
  fs.writeFileSync(file, 'local')
  expect(() => service.importLinearProject(request, source)).toThrow('同名')
  const link = { ...selection, action: 'link' as const, localId }
  expect(service.importLinearProject(link, source)).toBe(localId)
  const after = service.snapshot().projects[0]
  expect({ ...after, linear: undefined }).toEqual(before)
  expect(fs.readFileSync(file, 'utf8')).toBe('local')
  const two = { ...source, project: { ...project, id: 'other' } }
  expect(() => service.importLinearProject({ ...link, externalId: 'other' }, two)).toThrow('已关联')
  expect(service.linearProjectSource(localId).localFields).toContain('customer')
  addOutput(localId, file)
  service.removeRecord({ kind: 'project', targetId: localId })
  expect(service.snapshot().removed![0].linear).toEqual({ workspaceId: source.workspaceId, externalId: project.id })
  const createAgain = () => service.saveProject({ name: project.name, owner: '甲', customer: '客户', contact: '', note: '' })
  expect(createAgain).toThrow('已移除')
  expect(() => service.importLinearProject({ ...request, externalId: 'other' }, two)).toThrow('已移除')
  fs.renameSync(before.folder, before.folder + '-offline')
  expect(createAgain).toThrow('已移除')
  expect(fs.existsSync(before.folder)).toBe(false)
  fs.renameSync(before.folder + '-offline', before.folder)
  expect(() => service.importLinearProject(request, source)).toThrow('已移除')
  expect(() => service.linearProjectSource(localId)).toThrow('没有找到')
  service.restoreRecord(service.snapshot().removed![0].id)
  expect(service.importLinearProject(request, source)).toBe(localId)
  expect(service.snapshot().projects).toHaveLength(1)
})

it('rolls back both the project and its folder if link insertion fails', () => {
  service.db.exec(`CREATE TRIGGER inject_failure BEFORE INSERT ON linear_project_links
    BEGIN SELECT RAISE(ABORT,'link failed'); END`)
  expect(() => service.importLinearProject(request, source)).toThrow('link failed')
  expect(service.snapshot().projects).toEqual([])
  expect(fs.readdirSync(projects)).toEqual([])
})

it('limits selection to the confirmed source and customers previously read for that project', async () => {
  const connection = new LinearConnection(data, new LinearReader(async () => Response.json({ data: {
    ...identity, projects: pageOf([exampleProject]),
    customerNeeds: pageOf([{ project: { id: project.id }, customer: { ...customer, archivedAt: null } }])
  } })), async () => true)
  await connection.connect({ key: 'local-test-credential', remember: false })
  expect(() => connection.selectedProject(selection)).toThrow('预览')
  await connection.projects({ search: '', after: null })
  expect(() => connection.selectedProject(selection)).toThrow('客户')
  await connection.customers({ projectId: project.id, after: null })
  expect(connection.selectedProject(selection)).toEqual(source)
  for (const changes of [{ workspaceId: 'work2' }, { externalId: 'other' }, { updatedAt: 'earlier' }, { customerId: 'missing' }]) {
    expect(() => connection.selectedProject({ ...selection, ...changes })).toThrow()
  }
  await connection.disconnect()
  expect(() => connection.selectedProject(selection)).toThrow('预览')
})

it('restores verified source information without credentials, rejects mismatched source identifiers', async () => {
  const id = service.importLinearProject(request, source)
  const git = developmentGit()
  const backup = await createWorkspaceBackup(service, git, root)
  const destination = path.join(root, '副本')
  fs.mkdirSync(destination)
  const restored = await restoreWorkspaceBackup(service, git, backup.folder, destination)
  const copy = new WorkPackService(restored.workspace, undefined, { projectRoot: restored.project, templateRoot: restored.template })
  try {
    expect(copy.linearProjectSource(id)).toEqual(service.linearProjectSource(id))
    expect(copy.importLinearProject(request, source)).toBe(id)
  } finally { copy.close() }
  const raw = service.db.prepare('SELECT * FROM linear_project_links').get() as Record<string, unknown>
  expect(() => parseProjectLink({ ...raw, workspace_id: 'foreign' })).toThrow('无效')
  expect(() => parseProjectLink({ ...raw, external_id: 'foreign' })).toThrow('无效')
})
