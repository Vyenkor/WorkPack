import { localDateInput, type Project } from '../../shared/model'
import { matchesSearchTerms, searchTerms } from '../../shared/search-text'
import { sortedCustomers, type Customer, type CustomerFilter, type CustomerMaterial } from './customers'
import { columnCounts } from './column-counts'
import { compareNames } from './name-sort'
import type { Activity } from './project-activity'
import type { ProjectListSummary } from './project-list'

type Cells = Record<string, string | string[]>
type Entry<T> = { row: T; id: string; fields: (string | undefined)[]; cells: Cells }
interface Column {
  key: string
  label: string
  choices: Map<string, string>
}
export interface CustomerTable<T> {
  entries: Entry<T>[]
  columns: Column[]
  events?: Map<string, { projectId: string; name: string }>
}
type Labels = Map<string, string>
type Selected = CustomerFilter['selected']

function values(cell: string | string[]) { return Array.isArray(cell) ? cell : [cell] }

function table<T>(entries: Entry<T>[], headings: Record<string, string>, labels: Record<string, Labels> = {}): CustomerTable<T> {
  const columns = Object.entries(headings).map(([key, label]) => {
    const choices = new Map<string, string>()
    for (const entry of entries) {
      for (const value of values(entry.cells[key])) {
        if (!choices.has(value)) choices.set(value, labels[key]?.get(value) ?? value)
      }
    }
    // Activity arrives newest first, so keep the natural order for its calendar days.
    const sorted = key === 'day' ? choices : new Map([...choices].sort((a, b) => compareNames(a[1], b[1])))
    return { key, label, choices: sorted }
  })
  return { entries, columns }
}

// The empty string belongs to the menu's "all" option, even for a blank field.
const missing = '\0'
const contacts = new Map([[missing, '未填写']])

export function directoryTable(directory: Map<string, Customer>) {
  return table(sortedCustomers(directory).map(customer => {
    const archived = customer.projects.filter(project => project.archivedAt).length
    const items = customer.projects.reduce((count, project) =>
      count + project.events.reduce((n, event) => n + event.items.length, 0), 0)
    return {
      row: { customer, archived, items }, id: customer.name,
      fields: [customer.name, ...customer.contacts, ...customer.projects.map(p => p.name)],
      cells: {
        customer: customer.name, contact: customer.contacts.length ? customer.contacts : missing,
        current: customer.projects.length > archived ? '有当前项目' : '无当前项目',
        archived: archived ? '有归档' : '无归档', items: items ? '有文件项' : '无文件项'
      }
    }
  }), { customer: '客户', contact: '联系方式', current: '当前项目', archived: '已归档', items: '文件项' }, { contact: contacts })
}

function progress({ done, total }: ProjectListSummary) {
  if (!total) return '无待办'
  return done === total ? '已完成' : '未完成'
}

export function customerProjectTable(projects: Project[], labels: Labels, summary: (p: Project) => ProjectListSummary) {
  const ordered = [...projects].sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt))
  return table(ordered.map(row => ({
    row, id: row.id, fields: [labels.get(row.id), row.owner, row.contact, row.archivedAt ? '已归档' : ''],
    cells: {
      scope: row.archivedAt ? '已归档' : '当前项目', owner: row.owner || missing, contact: row.contact.trim() || missing,
      events: row.events.length ? '有事项' : '无事项', progress: progress(summary(row))
    }
  })), { scope: '项目', owner: '负责人', contact: '联系方式', events: '事项', progress: '待办进度' }, { contact: contacts, owner: contacts })
}

function materialEvents(materials: CustomerMaterial[]) {
  const unique = [...new Map(materials.map(row => [row.event.id, row.event])).values()]
  const names = columnCounts(unique, e => e.projectId + ':' + e.name)
  const dates = columnCounts(unique, e => e.projectId + ':' + e.date + ':' + e.name)
  return new Map(unique.map(({ id, projectId, name, date }) => {
    if (names.get(projectId + ':' + name)! > 1) {
      const suffix = date && dates.get(projectId + ':' + date + ':' + name) === 1 ? date : id.slice(0, 8)
      name += ' · ' + suffix
    }
    return [id, { projectId, name }]
  }))
}

function materialKinds(row: CustomerMaterial) {
  if (row.warning === '未上传') return ['未上传']
  const kind = row.version ? '产出文件' : '附件'
  return row.warning ? [kind, row.warning] : [kind]
}

export function customerMaterialTable(materials: CustomerMaterial[], project: Labels) {
  const events = materialEvents(materials)
  const event = new Map([...events].map(([id, e]) => [id, project.get(e.projectId) + ' · ' + e.name]))
  const result = table(materials.map(row => ({
    row, id: row.target,
    fields: [row.name, row.fileName, row.item.name, project.get(row.project.id), row.event.name, row.warning, row.project.archivedAt ? '已归档' : ''],
    cells: {
      file: materialKinds(row), project: row.project.id, event: row.event.id,
      version: row.final ? '已指定最终版' : row.version ? '未指定最终版' : '无版本'
    }
  })), { file: '文件', project: '项目', event: '事项', version: '版本' }, { project, event })
  return { ...result, events }
}

function activityKind(row: Activity) {
  if (row.icon === 'file') return row.target?.startsWith('attachment:') ? '添加附件' : '产出文件'
  return { cube: '新建项目', archive: '归档项目', event: '新建事项', check: '完成待办' }[row.icon]
}

export function customerHistoryTable(history: Activity[], project: Labels) {
  return table(history.map(row => ({
    row, id: row.id, fields: [row.title, project.get(row.project.id), row.event?.name, row.project.archivedAt ? '已归档' : ''],
    cells: { activity: activityKind(row), project: row.project.id, day: localDateInput(new Date(row.at)) }
  })), { activity: '动态', project: '项目', day: '时间' }, { project })
}

export function selectColumn(table: CustomerTable<unknown>, selected: Selected, key: string, value?: string) {
  const next = { ...selected }
  if (value === undefined) delete next[key]
  else next[key] = value
  if (key === 'project' && value && table.events?.get(next.event)?.projectId !== value) delete next.event
  return next
}

export function filterCustomers<T>(table: CustomerTable<T>, { keyword, selected }: CustomerFilter) {
  const terms = searchTerms(keyword)
  const conditions = Object.entries(selected)
  const searched = terms.length ? table.entries.filter(entry => matchesSearchTerms(entry.fields, terms)) : table.entries
  function matches(cells: Cells, skip?: string, resetEvent = false) {
    return conditions.every(([key, value]) => key === skip || (resetEvent && key === 'event') || values(cells[key]).includes(value))
  }
  const matchesAll = conditions.length ? searched.filter(entry => matches(entry.cells)) : searched
  // Only the open menu needs counts. Switching projects drops an incompatible event,
  // while choosing "all projects" preserves that event.
  function counts(key: string) {
    const totals = new Map<string, number>([['', 0]])
    const eventProject = key === 'project' && table.events?.get(selected.event)?.projectId
    for (const { cells } of searched) {
      const match = matches(cells, key)
      if (match) totals.set('', totals.get('')! + 1)
      if (!match && !(eventProject && cells.project !== eventProject && matches(cells, key, true))) continue
      for (const value of values(cells[key])) totals.set(value, (totals.get(value) ?? 0) + 1)
    }
    return totals
  }
  return { matches: matchesAll, counts }
}
