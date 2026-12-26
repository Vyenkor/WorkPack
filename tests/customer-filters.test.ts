import { expect, it } from 'vitest'
import type { BusinessEvent, Item, Project } from '../src/shared/model'
import {
  customerHistoryTable, customerMaterialTable, customerProjectTable, directoryTable,
  filterCustomers, selectColumn, type CustomerTable
} from '../src/renderer/src/customer-filters'
import { customerDirectory, newCustomerFilter, type CustomerMaterial } from '../src/renderer/src/customers'
import { summarizeProject } from '../src/renderer/src/project-list'
import { projectFilterOptions } from '../src/renderer/src/project-filter-options'

function project(id: string, customer = '云峰', contact = '林工'): Project {
  return {
    id, customer, contact, owner: '周宁', name: '交付', note: '', folder: '', folderExists: true,
    events: [{ id: 'event-' + id, name: '验收', projectId: id, templateId: '', templateIds: [], owner: '', date: '', items: [] }]
  }
}
function file(id: string, event: BusinessEvent): Item {
  return { id, eventId: event.id, templateId: null, name: '清单 ' + id, note: '', attachments: [], tasks: [] }
}

function apply(table: CustomerTable<unknown>, selected: Record<string, string> = {}, keyword = '') {
  return filterCustomers(table, { ...newCustomerFilter(), selected, keyword })
}

// A menu count predicts the list after changing just that header, before pagination.
function checkCounts(table: CustomerTable<unknown>, selected: Record<string, string>, keyword = '') {
  const result = apply(table, selected, keyword)
  for (const { key, choices } of table.columns) {
    const totals = result.counts(key)
    for (const value of ['', ...choices.keys()]) {
      if (key === 'event' && value && selected.project && table.events?.get(value)?.projectId !== selected.project) continue
      const next = selectColumn(table, selected, key, value || undefined)
      expect(totals.get(value) ?? 0, key + '=' + value).toBe(apply(table, next, keyword).matches.length)
    }
  }
}

it('counts a customer once across repeated contacts, includes blank contacts and all pages', () => {
  const archived = { ...project('a', '云峰', '陈工'), archivedAt: '2026-10-01' }
  archived.events[0].items.push(file('合同', archived.events[0]))
  const directory = customerDirectory([archived, project('b'), project('c'), project('d', '清岚', '')], [
    { name: '云峰', contact: '林工', note: '' },
    ...Array.from({ length: 35 }, (_, i) => ({ name: '客户' + i, contact: '', note: '' }))
  ])
  const table = directoryTable(directory)
  expect(apply(table).counts('contact').get('')).toBe(37)
  expect(apply(table).counts('contact').get('林工')).toBe(1)
  expect(apply(table, { contact: '陈工' }).matches.map(r => r.id)).toEqual(['云峰'])
  const blank = [...table.columns.find(c => c.key === 'contact')!.choices].find(([, label]) => label === '未填写')![0]
  expect(apply(table, { contact: blank }).matches).toHaveLength(36)
  checkCounts(table, { customer: '云峰', current: '有当前项目', items: '有文件项' })
  checkCounts(table, { archived: '无归档', contact: '林工' }, '交付')
  checkCounts(table, { contact: blank })
})

it('uses visible task progress and distinguishes an empty project from an unfinished project', () => {
  const projects = [project('a'), project('b'), project('c')]
  projects[0].archivedAt = '2026-10-01'
  projects[2].events = []
  for (const p of projects.slice(0, 2)) {
    const item = file(p.id, p.events[0])
    item.tasks.push({ id: 't-' + p.id, name: '复核', itemId: item.id, position: 1, done: p.id === 'a' })
    p.events[0].items.push(item)
  }
  const table = customerProjectTable(projects, new Map(), summarizeProject)
  expect(apply(table, { progress: '已完成' }).matches.map(r => r.id)).toEqual(['a'])
  expect(apply(table, { progress: '未完成' }).matches.map(r => r.id)).toEqual(['b'])
  expect(apply(table, { progress: '无待办', events: '无事项' }).matches.map(r => r.id)).toEqual(['c'])
  checkCounts(table, { scope: '已归档', progress: '未完成' })
})

it('keeps event IDs distinct and predicts counts when switching between same-name projects', () => {
  const a = project('a'), b = project('b')
  const labels = new Map(projectFilterOptions([a, b]).map(p => [p.id, p.label]))
  const materials: CustomerMaterial[] = []
  function add(p: Project, event: BusinessEvent, version?: number, final?: number) {
    const target = 'item:' + materials.length
    materials.push({ name: '清单', target, event, project: p, item: file(target, event),
      version, final, warning: version ? '' : '未上传' })
  }
  add(a, a.events[0], 2, 1)
  add(a, a.events[0])
  add(a, { ...a.events[0], id: 'extra', name: '审批' }, 1)
  add(b, b.events[0], 3, 3)
  add(b, b.events[0], 1)
  const table = customerMaterialTable(materials, labels)
  const filter = { project: a.id, event: a.events[0].id }
  expect(new Set(table.columns.find(c => c.key === 'event')!.choices.values()).size).toBe(3)
  expect(apply(table, filter).counts('project')).toEqual(new Map([['', 2], ['a', 2], ['b', 2]]))
  expect(apply(table, { file: '产出文件' }).matches).toHaveLength(4)
  expect(selectColumn(table, filter, 'project', 'b')).toEqual({ project: 'b' })
  expect(selectColumn(table, filter, 'project')).toEqual({ event: 'event-a' })
  for (const version of ['', '已指定最终版', '未指定最终版', '无版本']) {
    const selected = version ? { ...filter, version } : filter
    checkCounts(table, selected)
    checkCounts(table, selected, '审批')
    checkCounts(table, { ...selected, file: '未上传' })
  }
})

it('groups history by local calendar day and distinguishes attachments from output versions', () => {
  const p = project('a')
  const day = new Date(2026, 4, 15, 0, 0).getTime()
  const table = customerHistoryTable([
    { project: p, id: 'a', icon: 'file', target: 'attachment:a', title: '附件', at: day },
    { project: p, id: 'b', icon: 'file', target: 'version:b', title: '产出', at: day - 1 }
  ], new Map([[p.id, p.name]]))
  expect(apply(table, { day: '2026-05-15' }).matches.map(row => row.id)).toEqual(['a'])
  expect(apply(table, { activity: '产出文件' }).matches.map(row => row.id)).toEqual(['b'])
  checkCounts(table, { day: '2026-05-14', activity: '添加附件' })
})

it('labels same-name events within one project and counts damaged files in both type and status', () => {
  const p = project('p')
  const materials: CustomerMaterial[] = ['2026-04-06', '2026-04-07', '2026-04-07'].map((date, i) => {
    const event = { ...p.events[0], id: 'e' + i, date }
    return {
      project: p, event, item: file(String(i), event), target: 'attachment:' + i,
      name: '验收单.pdf', warning: i === 0 ? '附件失效' : ''
    }
  })
  const table = customerMaterialTable(materials, new Map([['p', '交付']]))
  expect([...table.events.values()].map(event => event.name)).toEqual(['验收 · 2026-04-06', '验收 · e1', '验收 · e2'])
  expect(apply(table).counts('file')).toEqual(new Map([['', 3], ['附件', 3], ['附件失效', 1]]))
  checkCounts(table, { file: '附件失效', project: 'p', event: 'e1' })
})
