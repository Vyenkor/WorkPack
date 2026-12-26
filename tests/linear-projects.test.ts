import { describe, expect, it, vi } from 'vitest'
import { LinearReader } from '../src/main/linear-api'
import { customerPage, linearProjectSchema, projectPage } from '../src/main/linear-projects'
import { linearDateLabel } from '../src/shared/linear'
import { exampleProject as project, identity, pageOf } from './linear-fixtures'

const binding = {
  key: 'synthetic-test-credential',
  identity: { workspaceId: 'work1', workspace: '交付组', accountId: 'user1', account: '王工' }
}
const signal = new AbortController().signal
const customers = { projectId: project.id, after: null }
const empty = { search: '', after: null }
const response = (data: object) => Response.json({ data: { ...identity, ...data } })

describe('Linear project previews', () => {
  it('uses a fixed query and passes search text and paging as variables', async () => {
    const one = { ...project, name: '同名', lead: null }
    const two = { ...one, id: 'project-two', priority: 0 }
    const fetch = vi.fn<ConstructorParameters<typeof LinearReader>[0]>(async () => response({ projects: pageOf([one, two], 'more') }))
    const reader = new LinearReader(fetch)
    const search = '同名 " } 案例'
    const result = await reader.projects(binding, { search, after: 'old' }, signal)
    expect(result.items).toHaveLength(2)
    expect(result.items.map(({ id }) => id)).toEqual(['project-one', 'project-two'])
    expect(result.items.map(({ urgency }) => urgency)).toEqual(['high', 'none'])
    expect(result.next).toBe('more')
    const { query, variables } = JSON.parse(String(fetch.mock.calls[0][1].body))
    expect(query).toContain('query WorkPackProjects')
    expect(query).not.toContain(search)
    expect(query).not.toMatch(/mutation|subscription/)
    expect(variables).toEqual({ after: 'old', filter: { name: { containsIgnoreCase: search } } })
    expect(JSON.stringify(result)).not.toContain(binding.key)
  })

  it('retains the source date precision, maps all priorities and rejects impossible dates', () => {
    const projects = pageOf([0, 1, 2, 3, 4].map(priority => ({ ...project, priority, id: 'p' + priority })))
    expect(projectPage({ projects }, null).items.map(row => row.urgency)).toEqual(['none', 'urgent', 'high', 'normal', 'low'])
    expect(linearDateLabel(null, null)).toBe('未设置')
    expect(linearDateLabel('2026-12-31', 'year')).toBe('2026年')
    expect(linearDateLabel('2026-06-30', 'halfYear')).toBe('2026年上半年')
    expect(linearDateLabel('2026-07-01', 'halfYear')).toBe('2026年下半年')
    expect(linearDateLabel('2026-10-01', 'quarter')).toBe('2026年第4季度')
    expect(linearDateLabel('2026-09-30', 'month')).toBe('2026年9月')
    expect(linearDateLabel('2028-02-29', null)).toBe('2028年2月29日')
    for (const change of [{ targetDate: '2026-02-29' }, { startDateResolution: 'unknown' },
      { url: 'https://linear.app.evil.example/' }, { url: 'file:///remote' }, { priority: 5 }]) {
      expect(() => projectPage({ projects: pageOf([{ ...project, ...change }]) }, null)).toThrow('不完整')
    }
  })

  it('rejects lone UTF-16 surrogates before a Linear project can be imported', () => {
    expect(linearProjectSchema.parse({ ...project, name: '旧数据\ud800' }).name).toBe('旧数据\ud800')
    for (const value of ['甲\u0000乙', '甲\u001f乙', '甲\u007f乙', '甲\u2067乙', '甲\udc00乙']) {
      expect(() => projectPage({ projects: pageOf([{ ...project, name: value }]) }, null)).toThrow('不完整')
    }
    expect(() => projectPage({ projects: pageOf([{ ...project, description: '说明\ud800' }]) }, null)).toThrow('不完整')
    expect(() => projectPage({ projects: pageOf([{ ...project, name: '客户\uD800' }]) }, null)).toThrow('不完整')
    expect(projectPage({ projects: pageOf([{ ...project, name: '客户😀' }]) }, null).items[0].name).toBe('客户😀')
    expect(() => projectPage({ projects: pageOf([{ ...project, name: '客户\u202e名称' }]) }, null)).toThrow('不完整')
    expect(() => customerPage({ customerNeeds: pageOf([{ project: { id: project.id }, customer: { id: 'c1', name: '客户\uDC00', archivedAt: null } }]) }, customers)).toThrow('不完整')
  })

  it('only includes customers explicitly related to the selected project, once per source ID', () => {
    const request = { project: { id: project.id }, customer: { id: 'customer1', name: '同名客户', archivedAt: null } }
    const items = [request, request, { ...request, customer: { ...request.customer, id: 'customer2' } },
      { ...request, project: null }, { ...request, project: { id: 'different' }, customer: { ...request.customer, id: 'c3' } },
      { ...request, customer: null }, { ...request, customer: { ...request.customer, id: 'c4', archivedAt: project.updatedAt } }]
    expect(customerPage({ customerNeeds: pageOf(items, 'more') }, customers)).toEqual({
      items: [{ id: 'customer1', name: '同名客户' }, { id: 'customer2', name: '同名客户' }], next: 'more'
    })
  })

  it('rejects a cross-account or cross-workspace response on any page', async () => {
    const reader = new LinearReader(async () => response({ projects: pageOf([project]), organization: { id: 'different' } }))
    await expect(reader.projects(binding, empty, signal)).rejects.toThrow('变化')
    const changed = new LinearReader(async () => response({ customerNeeds: pageOf([]), viewer: { id: 'different' } }))
    await expect(changed.customers(binding, customers, signal)).rejects.toThrow('变化')
  })

  it('rejects a missing or repeated cursor and sanitizes inaccessible customer information', async () => {
    const page = { nodes: [], pageInfo: { hasNextPage: true, endCursor: null } }
    expect(() => projectPage({ projects: page }, null)).toThrow('下一页')
    expect(() => projectPage({ projects: pageOf([], 'a') }, 'a')).toThrow('下一页')
    const reader = new LinearReader(async () => Response.json({ data: { ...identity, customerNeeds: pageOf([]) },
      errors: [{ message: binding.key, extensions: { code: 'FORBIDDEN' } }] }))
    await expect(reader.customers(binding, customers, signal)).rejects.toThrow('权限')
  })

  it('validates all renderer inputs before contacting Linear', async () => {
    const request = vi.fn()
    const reader = new LinearReader(request)
    await expect(reader.projects(binding, { ...empty, search: 'a'.repeat(201) }, signal)).rejects.toThrow('名称')
    await expect(reader.customers(binding, { ...customers, query: 'custom' }, signal)).rejects.toThrow('项目')
    await expect(reader.customers(binding, { projectId: '', after: null }, signal)).rejects.toThrow('项目')
    expect(request).not.toHaveBeenCalled()
  })
})
