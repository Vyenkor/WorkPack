import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { LinearReader } from '../src/main/linear-api'
import { issuePage, issuesInput } from '../src/main/linear-issues'
import { exampleIssue as issue, identity, pageOf } from './linear-fixtures'

const binding = {
  key: 'synthetic-issue-key',
  identity: { workspaceId: identity.organization.id, workspace: identity.organization.name,
    accountId: identity.viewer.id, account: identity.viewer.displayName }
}
const link = { workspaceId: binding.identity.workspaceId, externalId: issue.project.id }
const signal = new AbortController().signal
const read = (rows: unknown[]) => issuePage({ issues: pageOf(rows) }, link.externalId, null).items

it('limits remote queries to the linked project and transmits the title only as a variable', async () => {
  const request = vi.fn<ConstructorParameters<typeof LinearReader>[0]>(async () => Response.json({
    data: { ...identity, issues: pageOf([issue], 'next') }
  }))
  const reader = new LinearReader(request)
  const input = { search: '测试 " } 事项', after: 'start' }
  expect(await reader.issues(binding, link, input, signal)).toMatchObject({
    items: [{ title: issue.title, identifier: issue.identifier, urgency: 'high', projectId: issue.project.id }], next: 'next'
  })
  const { query, variables } = JSON.parse(String(request.mock.calls[0][1].body))
  expect(query).toContain('query WorkPackProjectIssues')
  expect(query).not.toContain(input.search)
  expect(query).not.toMatch(/mutation|subscription|attachment|comments/i)
  expect(variables).toEqual({ filter: { project: { id: { eq: issue.project.id } },
    title: { containsIgnoreCase: input.search } }, after: 'start' })
  await expect(reader.issues(binding, { ...link, workspaceId: 'another' }, input, signal)).rejects.toThrow('工作空间')
  expect(request).toHaveBeenCalledTimes(1)
  const valid = { projectId: randomUUID(), search: '', after: null }
  expect(issuesInput.parse(valid)).toEqual(valid)
  expect(issuesInput.safeParse({ ...valid, externalId: 'forced' }).success).toBe(false)
  expect(issuesInput.safeParse({ ...valid, projectId: 'not-a-local-id' }).success).toBe(false)
})

it('preserves nullable fields and distinguishes same-titled issues by ID and assignee', () => {
  const items = read([0, 1, 2, 3, 4].map((priority, index) => ({
    ...issue, id: 'i' + index, priority, dueDate: null, assignee: null, description: null
  })))
  expect(items.map(item => item.urgency)).toEqual(['none', 'urgent', 'high', 'normal', 'low'])
  expect(items[0]).toMatchObject({ id: 'i0', dueDate: null, assignee: null, description: null })
  expect(read([{ ...issue, dueDate: '2028-02-29' }])[0].dueDate).toBe('2028-02-29')
})

it('omits archived, trashed, detached and transferred issues', () => {
  expect(read([{ ...issue, project: { id: 'unrelated' } }, { ...issue, project: null },
    { ...issue, archivedAt: issue.updatedAt }, { ...issue, trashed: true }])).toEqual([])
})

it('rejects invalid dates, unsafe URLs, invalid priority and repeated cursors', () => {
  for (const fields of [{ dueDate: '2027-02-29' }, { priority: 1.1 }, { priority: -1 }, { title: '' },
    { url: 'file:///private' }, { url: 'https://linear.app.example.com/issue/123' }]) {
    expect(() => read([{ ...issue, ...fields }])).toThrow('不完整')
  }
  expect(() => issuePage({ issues: pageOf([issue], 'same') }, link.externalId, 'same')).toThrow('下一页')
})

it('discards partial results and rejects another account on a later page', async () => {
  const reader = new LinearReader(async () => Response.json({
    data: { ...identity, issues: pageOf([issue]) }, errors: [{ message: 'private' }]
  }))
  await expect(reader.issues(binding, link, { search: '', after: null }, signal)).rejects.toThrow('不完整')
  const changed = new LinearReader(async () => Response.json({
    data: { ...identity, viewer: { id: 'another' }, issues: pageOf([issue]) }
  }))
  await expect(changed.issues(binding, link, { search: '', after: 'more' }, signal)).rejects.toThrow('账号发生变化')
})
