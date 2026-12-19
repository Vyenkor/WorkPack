import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinearReader } from '../src/main/linear-api'
import { LinearConnection } from '../src/main/linear-connection'
import { issuePage, linkedIssue } from '../src/main/linear-issues'
import { projectPage } from '../src/main/linear-projects'
import { WorkPackService } from '../src/main/service'
import { issueFields, linearIssueFields, suggestedIssueFields, type LinearIssueField } from '../src/shared/linear-issues'
import { exampleProject, exampleIssue, pageOf, identity } from './linear-fixtures'

const workspaceId = identity.organization.id
const project = projectPage({ projects: pageOf([exampleProject]) }, null).items[0]
const issue = issuePage({ issues: pageOf([exampleIssue]) }, project.id, null).items[0]
const changed = {
  ...exampleIssue, title: '新验收名称', identifier: 'ZY-321', priority: 0, dueDate: '2028-02-29',
  description: '请同事复核', assignee: { id: 'new-id', displayName: '李工' },
  project: { id: project.id, name: project.name }, updatedAt: '2027-03-01T21:15:42.200Z',
  state: { id: 'finished', name: '已完成', type: 'completed' }
}
let service: WorkPackService, root: string, eventId: string, connection: LinearConnection
let calls: { query: string; variables: unknown }[], remote: unknown[], status: number
const event = () => service.snapshot().projects[0].events[0]
const source = () => service.linearIssueSource(eventId)
const confirm = (ticket: string, follow: LinearIssueField[]) => connection.confirmIssueUpdate(service, { ticket, follow })
const preview = async () => {
  const result = await connection.previewIssueUpdate(service, eventId)
  if (result.state !== 'ready') throw new Error(result.state)
  return result
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-refresh-'))
  const projectRoot = path.join(root, '项目')
  fs.mkdirSync(projectRoot)
  service = new WorkPackService(path.join(root, '数据'), undefined, { projectRoot })
  const projectId = service.importLinearProject({
    action: 'create', externalId: project.id, workspaceId, updatedAt: project.updatedAt, customerId: null,
    values: { name: project.name, owner: '张工', customer: '培训中心', targetDate: '', plannedStart: '', urgency: 'high' }
  }, { workspaceId, workspace: '交付组', project, customer: null })
  service.importLinearIssues(projectId, { workspaceId, rows: [{ issue, values: linearIssueFields(issue) }] })
  eventId = event().id
  calls = []
  status = 200
  remote = [changed]
  connection = new LinearConnection(root, new LinearReader(async (_url, init) => {
    const { query, variables } = JSON.parse(String(init.body))
    if (query.includes('WorkPackIdentity')) return Response.json({ data: identity })
    calls.push({ query, variables })
    return Response.json({ data: { ...identity, issues: { nodes: remote } } }, { status })
  }), async () => true)
  await connection.connect({ key: 'synthetic-readonly-key', remember: false })
})

afterEach(() => {
  connection.close()
  service.close()
  fs.rmSync(root, { recursive: true, force: true })
})

it('only queries the stable issue ID and writes the four confirmed fields without changing local business data', async () => {
  service.updateEvent({ ...event(), date: '2026-12-31' })
  service.saveItem({ eventId, name: '签收材料', note: '签收后存档' })
  const item = event().items[0]
  service.saveDocumentTask({ itemId: item.id, name: '核对签名' })
  const original = event()
  const draft = await preview()
  expect(calls).toHaveLength(1)
  expect(calls[0].query).toContain('includeArchived: true')
  expect(calls[0].query).not.toMatch(/attachment|comment|mutation|subscription/i)
  expect(calls[0].variables).toEqual({ issueId: issue.id })
  expect(event()).toEqual(original)
  expect(draft.previous.localFields).toEqual([])
  expect(suggestedIssueFields(draft)).toEqual(issueFields)
  expect(confirm(draft.ticket, [...issueFields])).toEqual({ updated: [...issueFields], kept: [] })
  expect(event()).toEqual({ ...original, name: changed.title, deadline: changed.dueDate, urgency: 'inherit',
    owner: changed.assignee.displayName, linear: { externalId: issue.id, identifier: changed.identifier } })
  expect(source().issue).toMatchObject({ state: { name: '已完成' }, urgency: 'none', description: changed.description })
  expect(() => confirm(draft.ticket, [])).toThrow('失效')
  expect(confirm((await preview()).ticket, [...issueFields]).updated).toEqual([])
  expect(service.snapshot().projects[0].events).toHaveLength(1)
})

it('remembers local edits through convergence, and allows returning to the source explicitly', async () => {
  service.updateEvent({ ...event(), owner: '现场负责人' })
  remote = [{ ...changed, assignee: { ...changed.assignee, displayName: '现场负责人' } }]
  const first = await preview()
  expect(suggestedIssueFields(first)).not.toContain('owner')
  expect(confirm(first.ticket, ['deadline', 'urgency']).kept).toEqual(['name', 'owner'])
  expect(event().name).toBe(issue.title)
  remote = [changed]
  const second = await preview()
  expect(suggestedIssueFields(second)).toEqual(['deadline', 'urgency'])
  expect(confirm(second.ticket, [...issueFields]).updated).toEqual(['name', 'owner'])
  expect(event().owner).toBe('李工')
  expect(source().localFields).toEqual([])
})

it('requires an explicit choice before clearing values and blocks values outside local field limits', async () => {
  remote = [{ ...changed, dueDate: null, assignee: null }]
  const clear = await preview()
  expect(suggestedIssueFields(clear)).toEqual(['name', 'urgency'])
  confirm(clear.ticket, ['owner'])
  expect(event()).toMatchObject({ owner: '', deadline: issue.dueDate })
  remote = [{ ...changed, title: '长'.repeat(101), assignee: { id: 'u', displayName: '姓'.repeat(101) } }]
  const blocked = await preview()
  expect(blocked.blocked).toMatchObject({ name: expect.any(String), owner: expect.any(String) })
  expect(() => confirm(blocked.ticket, ['name'])).toThrow('100')
  confirm(blocked.ticket, ['deadline'])
  expect(event().deadline).toBe(changed.dueDate)
})

it('rejects changes, cancellations, stale copies, fabricated fields and replays', async () => {
  const cancelled = await preview()
  connection.discardIssueUpdate(cancelled.ticket)
  expect(() => confirm(cancelled.ticket, ['owner'])).toThrow('失效')
  const older = await preview()
  const newPreview = await preview()
  expect(() => confirm(older.ticket, [])).toThrow('失效')
  const { ticket } = newPreview
  expect(() => confirm(randomUUID(), [])).toThrow('失效')
  expect(() => confirm(ticket, ['deadline', 'deadline'])).toThrow('失效')
  for (const extra of [{ follow: ['date'] }, { follow: ['items'] }, { next: changed }, { eventId }]) {
    expect(() => connection.confirmIssueUpdate(service, { ticket, follow: [], ...extra })).toThrow('失效')
  }
  const other = new WorkPackService(path.join(root, '副本'), undefined, { projectRoot: path.join(root, '项目') })
  try {
    expect(() => connection.confirmIssueUpdate(other, { ticket, follow: ['owner'] })).toThrow('失效')
  } finally { other.close() }
  service.updateEvent({ ...event(), owner: '本地修改' })
  expect(() => confirm(ticket, ['owner'])).toThrow('变化')
  expect(event().owner).toBe('本地修改')
  const valid = await preview()
  await connection.disconnect()
  expect(() => confirm(valid.ticket, [])).toThrow('失效')
})

it('rolls back local and source changes together and allows a deliberate retry', async () => {
  const { ticket } = await preview()
  const local = event(), remoteCopy = source()
  service.db.exec(`CREATE TRIGGER block_issue BEFORE UPDATE ON linear_issue_links
    BEGIN SELECT RAISE(ABORT, 'unable to write link'); END`)
  expect(() => confirm(ticket, [...issueFields])).toThrow('unable to write link')
  expect(event()).toEqual(local)
  expect(source()).toEqual(remoteCopy)
  service.db.exec('DROP TRIGGER block_issue')
  confirm(ticket, ['name'])
  expect(event().name).toBe(changed.title)
  expect(source().issue.title).toBe(changed.title)
})

it('distinguishes archived, deleted, moved and inaccessible sources without touching local files', async () => {
  const original = event()
  const previous = source()
  const examples = [
    { nodes: [{ ...changed, trashed: true }], expected: { state: 'deleted' } },
    { nodes: [{ ...changed, archivedAt: changed.updatedAt }], expected: { state: 'archived' } },
    { nodes: [{ ...changed, project: { id: 'other', name: '新区改造' } }], expected: { state: 'transferred', project: '新区改造' } },
    { nodes: [{ ...changed, project: null }], expected: { state: 'transferred', project: null } },
    { nodes: [], expected: { state: 'unavailable' } }
  ]
  const { ticket } = await preview()
  for (const { nodes, expected } of examples) {
    remote = nodes
    expect(await connection.previewIssueUpdate(service, eventId)).toEqual(expected)
    expect(() => confirm(ticket, [])).toThrow('失效')
  }
  for (const statusCode of [403, 429, 503]) {
    status = statusCode
    await expect(preview()).rejects.toThrow()
  }
  expect(event()).toEqual(original)
  expect(source()).toEqual(previous)
})

it('rejects stale, mismatched or malformed source responses before use', async () => {
  const before = source()
  for (const changes of [{ id: 'wrong' }, { updatedAt: '2025-01-01T00:00:00Z' }, { project: {} },
    { title: '' }, { priority: 10 }, { dueDate: '2026-02-29' }, { url: 'file:///a' }]) {
    remote = [{ ...changed, ...changes }]
    await expect(preview()).rejects.toThrow()
  }
  expect(() => linkedIssue({ issues: { nodes: [changed, changed] } }, issue)).toThrow('不完整')
  expect(source()).toEqual(before)
})

it('does not write the business date even when it changes after the preview', async () => {
  const { ticket } = await preview()
  service.updateEvent({ ...event(), date: '2027-11-09' })
  confirm(ticket, [...issueFields])
  expect(event()).toMatchObject({ date: '2027-11-09', deadline: changed.dueDate })
})
