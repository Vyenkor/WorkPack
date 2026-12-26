import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinearConnection } from '../src/main/linear-connection'
import { LinearReader } from '../src/main/linear-api'
import { importHistoryRequest, parseImportBatch } from '../src/main/linear-import-history'
import { issueImportSchema, parseIssueLink, verifyIssueProjects } from '../src/main/linear-issue-links'
import { issuePage } from '../src/main/linear-issues'
import { projectPage } from '../src/main/linear-projects'
import { currentSchemaVersion, WorkPackService } from '../src/main/service'
import { createWorkspaceBackup } from '../src/main/workspace-backup'
import { restoreWorkspaceBackup } from '../src/main/workspace-restore'
import { developmentGit } from '../src/main/output-history'
import { linearIssueFields, type LinearIssue, type LinearIssueImport } from '../src/shared/linear-issues'
import { exampleIssue, exampleProject, identity, pageOf } from './linear-fixtures'
import { calendarRescheduleInput } from '../src/renderer/src/calendar'

const workspaceId = identity.organization.id
const project = projectPage({ projects: pageOf([exampleProject]) }, null).items[0]
const link = { workspaceId, externalId: project.id }
const issues = issuePage({ issues: pageOf([exampleIssue, { ...exampleIssue, id: 'i2', identifier: 'WP-22',
  state: { id: 's4', name: '已完成', type: 'completed' }, dueDate: null, priority: 0, assignee: null }]) }, project.id, null).items
const row = (issue: LinearIssue) => ({ issue, values: linearIssueFields(issue) })
const selected = (issue: LinearIssue) => ({ externalId: issue.id, updatedAt: issue.updatedAt, values: linearIssueFields(issue) })

it('rejects a Linear issue title with a lone surrogate before import', () => {
  expect(() => issuePage({ issues: pageOf([{ ...exampleIssue, title: '事项\uD800' }]) }, project.id, null)).toThrow('不完整')
})

let root: string, projects: string, data: string, projectId: string, service: WorkPackService
function addProject(externalId: string, name: string, workspace = workspaceId) {
  return service.importLinearProject({
    action: 'create', externalId, workspaceId: workspace, customerId: null, updatedAt: project.updatedAt,
    values: { name, customer: '培训中心', owner: '王工', plannedStart: '', targetDate: '', urgency: 'high' }
  }, { workspaceId: workspace, workspace: '交付组', project: { ...project, id: externalId, name }, customer: null })
}
const events = () => service.snapshot().projects.find(p => p.id === projectId)!.events
const save = (items = issues) => service.importLinearIssues(projectId, { workspaceId, rows: items.map(row) })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-issue-'))
  projects = path.join(root, '项目')
  fs.mkdirSync(projects)
  data = path.join(root, '工作空间')
  service = new WorkPackService(data, undefined, { projectRoot: projects })
  projectId = addProject(project.id, project.name)
})
afterEach(() => {
  if (service.db.open) service.close()
  fs.rmSync(root, { recursive: true, force: true })
})

it('isolates same-titled issues and records due dates without inventing business dates or completing work', () => {
  const localId = service.createLibraryEvent({ projectId, name: exampleIssue.title })
  expect(save().map(result => result.status)).toEqual(['created', 'created'])
  expect(events()).toHaveLength(3)
  expect(events().find(event => event.id === localId)?.linear).toBeUndefined()
  const [one, two] = issues.map(issue => events().find(event => event.linear?.externalId === issue.id)!)
  expect(one).toMatchObject({ name: exampleIssue.title, deadline: '2027-01-15', date: '', owner: '陈工', urgency: 'high',
    items: [], templateIds: [], linear: { identifier: 'WP-21' } })
  expect(two).toMatchObject({ name: one.name, deadline: '', date: '', urgency: 'inherit', owner: '', items: [] })
  expect(service.linearIssueSource(two.id)).toMatchObject({ issue: { urgency: 'none', state: { name: '已完成' } }, localFields: [] })
  expect(service.snapshot().outputs).toEqual([])
  expect(fs.readdirSync(service.snapshot().projects[0].folder)).toEqual(['.workpack-project.json'])
  service.updateEvent({ ...one, name: '本地名称', date: '2026-12-11' })
  expect(save().map(result => result.status)).toEqual(['skipped', 'skipped'])
  expect(events().find(event => event.id === one.id)).toMatchObject({ name: '本地名称', date: '2026-12-11' })
  expect(service.linearIssueSource(one.id).localFields).toEqual(['name'])
  service.updateEvent({ ...one, date: '2026-12-12' })
  expect(service.linearIssueSource(one.id).localFields).toEqual(['name'])
  service.deleteEvent(two.id)
  expect(save().map(result => result.status)).toEqual(['skipped', 'created'])
})

it('calendar rescheduling marks only the changed Linear deadline as local', () => {
  save([issues[0]])
  const event = events()[0]
  service.updateEvent(calendarRescheduleInput(event, 'date', '2027-02-01'))
  expect(service.linearIssueSource(event.id).localFields).toEqual([])
  const dated = events()[0]
  service.updateEvent(calendarRescheduleInput(dated, 'deadline', '2027-03-01'))
  expect(service.linearIssueSource(event.id).localFields).toEqual(['deadline'])
  expect(events()[0]).toMatchObject({ date: '2027-02-01', deadline: '2027-03-01' })
})

it('keeps the source separate from edited fields and retains it across a restart', () => {
  const values = { ...linearIssueFields(issues[0]), deadline: '', name: '本地验收单', owner: '张工' }
  service.importLinearIssues(projectId, { workspaceId, rows: [{ issue: issues[0], values }] })
  const id = events()[0].id
  service.close()
  service = new WorkPackService(data, undefined, { projectRoot: projects })
  expect(events()[0]).toMatchObject({ ...values, date: '' })
  const source = service.linearIssueSource(id)
  expect(source.issue).toEqual(issues[0])
  expect(source.localFields).toEqual(['name', 'owner', 'deadline'])
  expect(JSON.stringify(service.snapshot())).not.toContain(exampleIssue.description)
})

it('validates preview selection, field types, bounds, dates and duplicate IDs before writing', () => {
  const entry = selected(issues[0])
  const input = { projectId, previewId: randomUUID(), selections: [entry] }
  expect(issueImportSchema.parse(input)).toEqual(input)
  for (const invalid of [[], [entry, entry], [{ ...entry, title: 'injected' }], [{ ...entry, issue: issues[0] }],
    ...[{ date: '2027-01-01' }, { name: ' ' }, { owner: 'a'.repeat(101) }, { deadline: '2027-02-29' },
      { deadline: '0000-02-29' }, { urgency: 'super' }].map(overrides => [{ ...entry, values: { ...entry.values, ...overrides } }]),
    Array.from({ length: 101 }, (_, index) => ({ ...entry, externalId: 'i' + index }))]) {
    expect(issueImportSchema.safeParse({ ...input, selections: invalid }).success).toBe(false)
  }
  expect(events()).toEqual([])
})

it('uses only the current connection, workspace, project and page sequence for an import', async () => {
  const reader = new LinearReader(async (_url: string, init: RequestInit) => {
    const { variables, query } = JSON.parse(String(init.body))
    const page = variables?.after ? pageOf([{ ...exampleIssue, id: 'i2', identifier: 'WP-22' }]) : pageOf([exampleIssue], 'p2')
    return Response.json({ data: query.includes('WorkPackIdentity') ? identity : { ...identity, issues: page } })
  })
  const connection = new LinearConnection(root, reader, async () => true)
  await connection.connect({ key: 'synthetic-read-key', remember: false })
  const query = { projectId, after: null, search: '' }
  const first = await connection.issues(service, link, query)
  const input: LinearIssueImport = { projectId, previewId: first.previewId, selections: [selected(issues[0])] }
  expect(connection.selectedIssues(service, input).rows[0].issue).toEqual(issues[0])
  expect(() => connection.selectedIssues({}, input)).toThrow('变化')
  for (const change of [{ previewId: randomUUID() }, { projectId: randomUUID() }, { selections: [selected(issues[1])] },
    { selections: [{ ...selected(issues[0]), updatedAt: '2027-01-01T00:00:00.000Z' }] }]) {
    expect(() => connection.selectedIssues(service, { ...input, ...change })).toThrow('变化')
  }
  await expect(connection.issues(service, link, { ...query, after: 'p2', search: 'other' })).rejects.toThrow('分页')
  const second = await connection.issues(service, link, { ...query, after: 'p2' })
  expect(second.previewId).toBe(first.previewId)
  const selection = connection.selectedIssues(service, { ...input, selections: [selected(second.items[0])] })
  service.importLinearIssues(projectId, selection)
  expect(events().map(event => event.linear?.externalId)).toEqual(['i2'])
  const replacement = await connection.issues(service, link, query)
  connection.closeIssues(first.previewId)
  expect(() => connection.selectedIssues(service, input)).toThrow('变化')
  connection.closeIssues(replacement.previewId)
  expect(() => connection.selectedIssues(service, { ...input, previewId: replacement.previewId })).toThrow('重新读取')
  const current = await connection.issues(service, link, query)
  await connection.disconnect()
  expect(() => connection.selectedIssues(service, { ...input, previewId: current.previewId })).toThrow('重新读取')
})

it('rolls back only a failed row and permits retry without duplicate local events', () => {
  service.db.exec(`CREATE TRIGGER fail_issue BEFORE INSERT ON linear_issue_links WHEN NEW.external_id='issue1'
    BEGIN SELECT RAISE(ABORT, 'private trigger exception'); END`)
  const initial = save()
  expect(initial.map(result => result.status)).toEqual(['failed', 'created'])
  expect(JSON.stringify(initial)).not.toContain('private')
  expect(events().map(event => event.linear?.externalId)).toEqual(['i2'])
  service.db.exec('DROP TRIGGER fail_issue')
  expect(save().map(result => result.status)).toEqual(['created', 'skipped'])
  expect(events()).toHaveLength(2)
  const { batches } = service.linearImportHistory(projectId, null)
  expect(batches.map(batch => batch.records.map(record => record.status))).toEqual([['created', 'skipped'], ['failed', 'created']])
  expect(batches[0].records[1]).toMatchObject({ reason: 'existing', identifier: 'WP-22' })
  expect(JSON.stringify(batches)).not.toMatch(/private|trigger|description|https:|source_json|assignee|previewId/)
})

it('rejects mismatches, preserves transferred or removed records, and deduplicates after restore', () => {
  const one = issues[0]
  const moved = { ...one, projectId: 'other' }
  const otherId = addProject('other', '另一项目')
  const nextId = addProject(project.id, '另一工作空间', 'work2')
  expect(() => save([one, moved])).toThrow('不匹配')
  expect(() => service.importLinearIssues(projectId, { workspaceId: 'work2', rows: [row(one)] })).toThrow('不匹配')
  expect(events()).toEqual([])
  save([one])
  expect(service.importLinearIssues(otherId, { workspaceId, rows: [row(moved)] })[0]).toMatchObject({
    status: 'skipped', message: expect.stringContaining('归属')
  })
  expect(service.importLinearIssues(nextId, { workspaceId: 'work2', rows: [row(one)] })[0].status).toBe('created')
  const eventId = events()[0].id
  service.updateEvent({ ...events()[0], name: '本地事项名', owner: '本地经办' })
  service.saveItem({ eventId, name: '验收单', note: '' })
  const itemId = events()[0].items[0].id
  const file = path.join(root, '确认.pdf')
  fs.writeFileSync(file, 'signed')
  service.recordOutput(file, { projectId, itemId, version: 1, outputId: randomUUID(),
    imported: true, sha256: createHash('sha256').update('signed').digest('hex') })
  service.removeRecord({ kind: 'event', targetId: eventId })
  expect(service.snapshot().removed![0].linear).toEqual({ workspaceId, externalId: one.id })
  expect(save([one])[0]).toMatchObject({ status: 'skipped', message: expect.stringContaining('已移除') })
  expect(service.linearImportHistory(otherId, null).batches[0].records[0]).toMatchObject({ reason: 'transferred' })
  expect(service.linearImportHistory(projectId, null).batches[0].records[0]).toMatchObject({ reason: 'removed' })
  expect(events()).toEqual([])
  expect(() => service.linearIssueSource(eventId)).toThrow('没有找到')
  service.restoreRecord(service.snapshot().removed![0].id)
  expect(events()[0].id).toBe(eventId)
  expect(events()[0]).toMatchObject({ name: '本地事项名', owner: '本地经办', linear: { identifier: 'WP-21' } })
  expect(service.snapshot().outputs).toHaveLength(1)
  expect(save([one])[0]).toMatchObject({ status: 'skipped', message: expect.stringContaining('已导入当前项目') })
  const history = service.linearImportHistory(projectId, null)
  service.removeRecord({ kind: 'project', targetId: projectId })
  expect(() => service.linearImportHistory(projectId, null)).toThrow('没有找到')
  service.restoreRecord(service.snapshot().removed![0].id)
  expect(service.linearImportHistory(projectId, null)).toEqual(history)
})

it('rejects tampered source metadata and cross-project links before activating a backup', () => {
  save()
  const query = () => service.db.prepare<[], Record<string, unknown>>('SELECT * FROM linear_issue_links LIMIT 1').get()!
  const original = query()
  for (const key of ['identifier', 'source_json', 'external_project', 'synced_at', 'external_id', 'overrides_json']) {
    expect(() => parseIssueLink({ ...original, [key]: 'bad' })).toThrow('无效')
  }
  expect(() => parseIssueLink({ ...original, overrides_json: '["date"]' })).toThrow('无效')
  expect(() => verifyIssueProjects(service.db)).not.toThrow()
  service.db.exec("UPDATE linear_issue_links SET workspace_id='another'")
  expect(() => verifyIssueProjects(service.db)).toThrow('不一致')
  expect(() => service.linearIssueSource(events()[0].id)).toThrow('不一致')
})

it.each([11, 12, 13, 14, 15, 16, 17])('restores version %i backups and reopens the original working copy independently', async version => {
  if (version < 17) service.db.exec('DROP TABLE customers')
  if (version < 16) service.db.exec('DROP TABLE project_archives')
  if (version < 15) service.db.exec('DROP TABLE output_version_details')
  if (version < 14) service.db.exec('DROP TRIGGER detach_changed_restore_source; DROP TABLE output_restore_sources')
  if (version === 11) {
    service.createLibraryEvent({ projectId, name: '手动登记' })
    service.db.exec('DROP TABLE linear_issue_imports; DROP TABLE linear_issue_links; PRAGMA user_version=11')
  } else {
    save()
    if (version === 12) service.db.exec('DROP TABLE linear_issue_imports; PRAGMA user_version=12')
    if (version === 13) service.db.exec('PRAGMA user_version=13')
    if (version === 14) service.db.exec('PRAGMA user_version=14')
    if (version === 15) service.db.exec('PRAGMA user_version=15')
    if (version === 16) service.db.exec('PRAGMA user_version=16')
  }
  const git = developmentGit()
  const backup = await createWorkspaceBackup(service, git, root)
  service.close()
  service = new WorkPackService(data, undefined, { projectRoot: projects })
  expect(service.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
  const destination = path.join(root, '恢复')
  fs.mkdirSync(destination)
  const restored = await restoreWorkspaceBackup(service, git, backup.folder, destination)
  const copy = new WorkPackService(restored.workspace, undefined, { projectRoot: restored.project, templateRoot: restored.template })
  try {
    expect(copy.snapshot().projects[0].events).toEqual(events())
    expect(copy.linearImportHistory(projectId, null)).toEqual(service.linearImportHistory(projectId, null))
    expect(copy.linearImportHistory(projectId, null).batches).toHaveLength(version >= 13 ? 1 : 0)
    if (version >= 12) {
      for (const event of events()) expect(copy.linearIssueSource(event.id)).toEqual(service.linearIssueSource(event.id))
      expect(copy.importLinearIssues(projectId, { workspaceId, rows: issues.map(row) }).every(item => item.status === 'skipped')).toBe(true)
    } else {
      expect(events()[0].linear).toBeUndefined()
      expect(copy.importLinearIssues(projectId, { workspaceId, rows: issues.map(row) }).every(item => item.status === 'created')).toBe(true)
      expect(events()).toHaveLength(1)
    }
  } finally { copy.close() }
})

it('replays the last completed page after a late cancellation and rejects cursor cycles without losing selected work', async () => {
  const calls: (string | null)[] = []
  const reader = new LinearReader(async (_url, init) => {
    const { variables, query } = JSON.parse(String(init.body))
    if (query.includes('WorkPackIdentity')) return Response.json({ data: identity })
    const after = variables.after
    calls.push(after)
    const page = after === null ? pageOf([exampleIssue], 'p2') :
      after === 'p2' ? pageOf([{ ...exampleIssue, id: 'i2', identifier: 'WP-22' }], 'p3') :
        calls.length === 3 ? pageOf([{ ...exampleIssue, id: 'bad' }], 'p2') :
          pageOf([{ ...exampleIssue, id: 'i3', identifier: 'WP-23' }])
    return Response.json({ data: { ...identity, issues: page } })
  })
  const connection = new LinearConnection(root, reader, async () => true)
  await connection.connect({ key: 'synthetic-read-key', remember: false })
  const load = (after: string | null) => connection.issues(service, link, { projectId, search: '', after })
  const first = await load(null)
  const second = await load(first.next)
  connection.cancel() // Response completed in the main process, but was dropped by the UI.
  await expect(load(first.next)).resolves.toEqual(second)
  await expect(connection.issues({}, link, { projectId, search: '', after: first.next })).rejects.toThrow('分页')
  await expect(connection.issues(service, link, { projectId, search: 'changed', after: first.next })).rejects.toThrow('分页')
  await expect(load(second.next)).rejects.toThrow('重复')
  const pick = (id: string) => connection.selectedIssues(service, {
    projectId, previewId: first.previewId, selections: [selected({ ...issues[0], id })]
  })
  expect(() => pick('bad')).toThrow('变化')
  const last = await load(second.next)
  expect(last.next).toBeNull()
  connection.cancel()
  await expect(load(second.next)).resolves.toEqual(last)
  await expect(load(first.next)).rejects.toThrow('分页')
  expect(calls).toEqual([null, 'p2', 'p3', 'p3'])
  expect([pick('issue1'), pick('i2'), pick('i3')].map(data => data.rows[0].issue.identifier))
    .toEqual(['WP-21', 'WP-22', 'WP-23'])
  const choice = selected(issues[0])
  choice.values.name = '跨页核对后保留的名称'
  const valid = connection.selectedIssues(service, {
    projectId, previewId: first.previewId, selections: [choice, selected(second.items[0])]
  })
  expect(valid.rows[0].values.name).toBe(choice.values.name)
  connection.closeIssues(first.previewId)
  await expect(load(second.next)).rejects.toThrow('分页')
})

it('paginates local imports by project without shifting when another batch arrives', () => {
  const otherId = addProject('other', '另一项目')
  const entry = row(issues[0])
  entry.values.owner = '本地经办人'
  expect(service.linearImportHistory(projectId, null)).toEqual({ batches: [], next: null })
  service.importLinearIssues(projectId, { workspaceId, rows: [entry] })
  for (let i = 0; i < 6; i++) save([issues[1]])
  const first = service.linearImportHistory(projectId, null)
  expect(first.batches).toHaveLength(5)
  expect(first.next).toEqual(first.batches[4].sequence)
  save()
  const second = service.linearImportHistory(projectId, first.next)
  expect(second.batches).toHaveLength(2)
  expect(second.next).toBeNull()
  expect(second.batches[1].records).toEqual([{ identifier: issues[0].identifier, externalId: issues[0].id,
    title: issues[0].title, status: 'created', localFields: ['owner'] }])
  expect(service.linearImportHistory(otherId, null)).toEqual({ batches: [], next: null })
  for (const before of [0, -1, 1.2, '5', Number.MAX_SAFE_INTEGER + 1]) {
    expect(importHistoryRequest.safeParse({ projectId, before }).success).toBe(false)
  }
})

it('rolls back imported items if saving the batch fails and stops on a full transaction rollback', () => {
  service.db.exec(`CREATE TRIGGER drop_receipt BEFORE INSERT ON linear_issue_imports
    BEGIN SELECT RAISE(ABORT, 'private error'); END`)
  expect(() => save()).toThrow('本批事项已撤销')
  expect(events()).toHaveLength(0)
  expect(service.linearImportHistory(projectId, null).batches).toHaveLength(0)
  service.db.exec(`DROP TRIGGER drop_receipt;
    CREATE TRIGGER rollback_import BEFORE INSERT ON linear_issue_links WHEN NEW.external_id='issue1'
    BEGIN SELECT RAISE(ROLLBACK, 'private rollback'); END`)
  expect(() => save()).toThrow('中断')
  expect(events()).toHaveLength(0)
  expect(service.linearImportHistory(projectId, null).batches).toHaveLength(0)
  service.db.exec('DROP TRIGGER rollback_import')
  expect(save().map(result => result.status)).toEqual(['created', 'created'])
})

it('validates the import batch shape, dates and fixed reasons before restoring a backup', () => {
  save()
  const record = service.db.prepare<[], { records_json: string }>('SELECT * FROM linear_issue_imports').get()!
  const [first] = JSON.parse(record.records_json)
  for (const change of [{ sequence: -1 }, { action: 'unrecognized' }, { finished_at: 'today' }, ...[[], [first, first],
    [{ ...first, message: 'private' }], [{ ...first, localFields: ['unknown'] }],
    [{ ...first, status: 'skipped', reason: 'not-known' }]].map(items => ({ records_json: JSON.stringify(items) }))]) {
    expect(() => parseImportBatch({ ...record, ...change })).toThrow('无效')
  }
})
