import { normalizeSearchText, searchTerms } from '../../shared/search-text'
import { eventOverdue, gaps, projectComplete, projectOverdue, type BusinessEvent, type EventUpdateInput, type Item, type PendingFilterQuery, type Project, type ProjectOutput } from '../../shared/model'

export interface CalendarTaskBatch { limit: number; recent?: string }

export interface CalendarView {
  mode: 'month' | 'week' | 'list'
  /** Only the default view and the Today button follow the system calendar. */
  day: string
  projectId: string
  onlyPending: boolean
  undated: boolean
  query: string
  selectedForScheduling?: string
  pendingFileIds?: string[]
  kind: CalendarKindFilter
  expansion?: { scope: string; agendaLimit: number; fileLimits: Record<string, number>; taskBatches?: Record<string, CalendarTaskBatch> }
}

export function initialCalendarView(): CalendarView {
  return { mode: 'month', day: '', projectId: '', onlyPending: false, undated: false, query: '', kind: 'all' }
}

export type CalendarEventDateField = 'date' | 'deadline'

/** Preserve the other event fields when changing one calendar date. */
export function calendarRescheduleInput(event: BusinessEvent, field: CalendarEventDateField, day: string): EventUpdateInput {
  return {
    id: event.id, projectId: event.projectId, name: event.name, owner: event.owner,
    urgency: event.urgency, date: field === 'date' ? day : event.date,
    deadline: field === 'deadline' ? day : event.deadline ?? ''
  }
}

/** Open the document deadline represented by a pending group. */
export function pendingCalendarDestination(day: string, filter: PendingFilterQuery, projects: readonly Project[], pendingFileIds: string[]): CalendarView | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const projectId = filter.projectId || (filter.eventId
    ? projects.find(project => project.events.some(event => event.id === filter.eventId))?.id ?? '' : '')
  return { ...initialCalendarView(), day, projectId, pendingFileIds, kind: 'deadline', onlyPending: filter.status === 'open' }
}

/** Prefer an event date, then the nearest project milestone. */
export function projectCalendarDestination(project: Project, today: string): { view: CalendarView; eventId?: string } {
  const candidates = project.events.flatMap(event => {
    const complete = event.items.length > 0 && event.items.every(item => gaps(item).length === 0)
    const dates = [...new Set([event.deadline, event.date].filter((day): day is string => Boolean(day)))]
    return (dates.length ? dates : ['']).map(day => ({ eventId: event.id, day, complete }))
  })
  const rank = (day: string) => !day ? 2 : day >= today ? 0 : 1
  candidates.sort((a, b) => Number(a.complete) - Number(b.complete) || rank(a.day) - rank(b.day) ||
    (rank(a.day) === 1 ? b.day.localeCompare(a.day) : a.day.localeCompare(b.day)))
  const selected = candidates[0]
  const milestones = [project.plannedStart, project.targetDate].filter((day): day is string => Boolean(day)).sort()
  const milestone = milestones.find(day => day >= today) ?? milestones.at(-1)
  const day = selected ? selected.day : milestone
  return {
    view: { ...initialCalendarView(), projectId: project.id, day: day ?? '',
      undated: Boolean(selected && !selected.day) },
    eventId: selected?.eventId
  }
}

export const weekdays = ['一', '二', '三', '四', '五', '六', '日']
type Kind = 'deadline' | 'business' | 'target' | 'start' | 'undated'
export const calendarKinds: Record<Kind, string> = {
  deadline: '资料截止', business: '事项日期', target: '目标完成', start: '项目开始', undated: '未排期'
}
export interface CalendarEntry {
  id: string
  project: Project
  event?: BusinessEvent
  name: string
  kinds: Kind[]
  overdue: boolean
  complete: boolean
  files: { id: string; name: string; gaps: string[] }[]
  outputNames?: ReadonlyMap<string, string[]>
}

export function calendarChecklistHint(entry: CalendarEntry, today: string): string {
  if (!entry.event || entry.event.items.length) return ''
  return entry.kinds.includes('deadline') && entry.event.deadline && entry.event.deadline < today
    ? '已过截止日，尚未添加文件项' : '尚未添加文件项'
}

/** The month cell and the hover summary should refer to the same matching task. */
export function calendarTaskPreview(entry: CalendarEntry, today: string, query: string) {
  if (!entry.event || entry.complete) return { cell: '', lines: [] as string[] }
  const hint = calendarChecklistHint(entry, today)
  if (hint) return { cell: hint, lines: [hint] }
  const files = entry.files
  let first = 0, gapIndex = -1
  if (query.trim()) {
    const context = searchableText(calendarFields(entry))
    const terms = searchTerms(query).filter(term => !context.includes(term))
    if (terms.length) {
      const matches = (value: string) => {
        const text = normalizeSearchText(value)
        return terms.some(term => text.includes(term))
      }
      // Favor a named task, then a matching file. Stop as soon as a task matches.
      let fileMatch = -1
      for (const [i, file] of files.entries()) {
        const gap = file.gaps.findIndex(matches)
        if (gap !== -1) { first = i; gapIndex = gap; break }
        if (fileMatch === -1 && (matches(file.name) || entry.outputNames?.get(file.id)?.some(matches))) fileMatch = i
      }
      if (gapIndex === -1 && fileMatch !== -1) first = fileMatch
    }
  }
  const selected = first > 0 ? [files[first], files[0]] : files.slice(0, 2)
  const lines = selected.map((file, i) => {
    const gaps = file.gaps
    const visible = i === 0 && gapIndex > 1 ? [gaps[gapIndex], gaps[0]] : gaps.slice(0, 2)
    return `${file.name} · ${visible.join('、')}${gaps.length > 2 ? ` 等 ${gaps.length} 项` : ''}`
  })
  const gaps = files[first]?.gaps
  const cell = gapIndex !== -1 ? gaps[gapIndex] : gaps?.[0] === '待准备文件' ? gaps[1] ?? gaps[0] : gaps?.[0]
  return { cell: cell ?? '', lines }
}

// Use local noon for date arithmetic, including the days when daylight saving time changes.
function calendarDate(year: number, month: number, day: number) {
  const date = new Date(2000, 0, 1, 12)
  date.setFullYear(year, month - 1, day)
  return date
}
function dateKey(date: Date): string {
  const year = date.getFullYear()
  if (year < 1 || year > 9999) return ''
  return [String(year).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}
export function offsetDay(key: string, delta: number) {
  const [year, month, day] = key.split('-').map(Number)
  return dateKey(calendarDate(year, month, day + delta))
}
export function offsetMonth(key: string, delta: number) {
  const [year, month, day] = key.split('-').map(Number)
  const last = calendarDate(year, month + delta + 1, 0).getDate()
  return dateKey(calendarDate(year, month + delta, Math.min(last, day)))
}
export function calendarLabel(key: string) {
  const [year, month, day] = key.split('-').map(Number)
  return `${year}年${month}月${day}日`
}
export function calendarWeeks(key: string) {
  const [year, month] = key.split('-').map(Number)
  const leading = (calendarDate(year, month, 1).getDay() + 6) % 7
  return Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, weekday) =>
    dateKey(calendarDate(year, month, 1 - leading + week * 7 + weekday))))
}

export function calendarWeek(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  const leading = (calendarDate(year, month, date).getDay() + 6) % 7
  return weekdays.map((_, index) => dateKey(calendarDate(year, month, date - leading + index)))
}

export interface CalendarIndex {
  days: Map<string, CalendarEntry[]>
  dates: string[]
  // Built on the first search and owned by this index snapshot.
  searchText?: Map<BusinessEvent | Project, string>
}

export function indexCalendar(projects: readonly Project[], today: string, projectId: string, onlyPending: boolean,
  outputs: readonly Pick<ProjectOutput, 'itemId' | 'name'>[] = []): CalendarIndex {
  const days = new Map<string, CalendarEntry[]>()
  const outputNames = new Map<string, string[]>()
  for (const output of outputs) {
    const names = outputNames.get(output.itemId)
    if (names) names.push(output.name)
    else outputNames.set(output.itemId, [output.name])
  }
  function add(day: string, entry: CalendarEntry) {
    if (onlyPending && entry.complete) return
    const entries = days.get(day)
    if (entries) entries.push(entry)
    else days.set(day, [entry])
  }
  for (const project of projects) {
    if (projectId && project.id !== projectId) continue
    if (project.plannedStart || project.targetDate) {
      const data = { id: project.id, name: project.name, project, complete: projectComplete(project), files: [] }
      if (project.targetDate) add(project.targetDate, { ...data, overdue: projectOverdue(project, today),
        kinds: project.plannedStart === project.targetDate ? ['target', 'start'] : ['target'] })
      if (project.plannedStart && project.plannedStart !== project.targetDate) {
        add(project.plannedStart, { ...data, overdue: false, kinds: ['start'] })
      }
    }
    for (const event of project.events) {
      const files = event.items.map(item => ({ id: item.id, name: item.name, gaps: gaps(item) })).filter(file => file.gaps.length)
      const data = { id: event.id, name: event.name, event, project, files, outputNames, complete: event.items.length > 0 && files.length === 0 }
      if (event.deadline) add(event.deadline, { ...data, overdue: eventOverdue(event, today),
        kinds: event.date === event.deadline ? ['deadline', 'business'] : ['deadline'] })
      if (event.date && event.date !== event.deadline) add(event.date, { ...data, overdue: false, kinds: ['business'] })
      if (!event.date && !event.deadline) add('', { ...data, overdue: false, kinds: ['undated'] })
    }
  }
  const order: Record<Kind, number> = { deadline: 0, business: 1, target: 2, start: 3, undated: 4 }
  for (const entries of days.values()) {
    entries.sort((a, b) => Number(b.overdue) - Number(a.overdue) || Number(a.complete) - Number(b.complete) ||
      order[a.kinds[0]] - order[b.kinds[0]])
  }
  return { days, dates: [...days.keys()].filter(Boolean).sort() }
}

export function filterCalendarIndex(index: ReturnType<typeof indexCalendar>, query: string) {
  const terms = searchTerms(query)
  if (!terms.length) return index
  const texts = index.searchText ??= new Map<BusinessEvent | Project, string>()
  function matches(entry: CalendarEntry) {
    const key = entry.event ?? entry.project
    let text = texts.get(key)
    if (text === undefined) {
      const fields = calendarFields(entry)
      for (const item of entry.event?.items ?? []) appendItemFields(fields, item, entry.outputNames)
      text = searchableText(fields)
      texts.set(key, text)
    }
    return terms.every(term => text.includes(term))
  }
  const days = new Map<string, CalendarEntry[]>()
  for (const [day, entries] of index.days) {
    const filtered = entries.filter(matches)
    if (filtered.length) days.set(day, filtered)
  }
  return { days, dates: index.dates.filter(day => days.has(day)) }
}

export function calendarSearchDetails(entry: CalendarEntry, query: string) {
  const terms = searchTerms(query)
  if (!terms.length) return []
  const details = new Set<string>()
  const outputDetails = new Set<string>()
  function add(label: string, value: string, target = details) {
    const text = normalizeSearchText(value)
    if (terms.some(term => text.includes(term))) target.add(`${label} · ${value}`)
  }
  add('客户', entry.project.customer)
  if (entry.project.owner !== entry.event?.owner) add('项目负责人', entry.project.owner)
  if (entry.event) {
    add('Linear 编号', entry.event.linear?.identifier ?? '')
    for (const item of entry.event.items) {
      for (const name of entry.outputNames?.get(item.id) ?? []) {
        add('产出 · ' + item.name, name, outputDetails)
        if (outputDetails.size === 3) return [...outputDetails]
      }
      if (details.size + outputDetails.size >= 3) continue
      add('文件', item.name)
      if (details.size + outputDetails.size >= 3) continue
      for (const task of calendarTaskRows(item, query)) {
        add('待办', task.name)
        if (details.size + outputDetails.size >= 3) break
      }
      for (const file of item.attachments) {
        if (details.size + outputDetails.size >= 3) break
        add('附件', file.name)
      }
    }
  }
  return [...outputDetails, ...details].slice(0, 3)
}

function searchableText(values: string[]) {
  return normalizeSearchText(values.join(' '))
}

function calendarFields({ project, event }: CalendarEntry) {
  return [project.name, project.owner, project.customer, event?.name ?? '', event?.owner ?? '', event?.linear?.identifier ?? '']
}

function appendItemFields(fields: string[], item: Item, outputNames?: ReadonlyMap<string, string[]>) {
  fields.push(item.name)
  for (const name of outputNames?.get(item.id) ?? []) fields.push(name)
  for (const task of item.tasks) fields.push(task.name)
  for (const file of item.attachments) fields.push(file.name)
}

type CalendarFileRow = { item: Item; index: number; section: '' | 'matched' | 'other' }

// Keep original item positions when moving matching files to the front.
export function calendarFileRows(entry: CalendarEntry, query: string) {
  const items = entry.event?.items ?? []
  const context = searchableText(calendarFields(entry))
  const fileTerms = searchTerms(query).filter(term => !context.includes(term))
  const matched: CalendarFileRow[] = [], others: CalendarFileRow[] = []
  items.forEach((item, index) => {
    const fields: string[] = []
    if (fileTerms.length) appendItemFields(fields, item, entry.outputNames)
    const text = fields.length ? searchableText(fields) : ''
    const section = fileTerms.some(term => text.includes(term)) ? matched : others
    section.push({ item, index, section: '' })
  })
  if (!matched.length) return others
  matched[0].section = 'matched'
  if (others.length) others[0].section = 'other'
  return matched.concat(others)
}

/** Keep preparation first. For a multi-word search, reveal the strongest task matches
 * without changing task positions in the underlying document. */
export function calendarTaskRows(item: Pick<Item, 'tasks'>, query: string) {
  const terms = [...new Set(searchTerms(query))]
  if (!terms.length || item.tasks.length < 2) return item.tasks
  const ranked = item.tasks.map(task => {
    const text = normalizeSearchText(task.name)
    const matches = terms.reduce((count, term) => count + Number(text.includes(term)), 0)
    return { task, matches: task.position === 0 ? Infinity : matches }
  })
  return ranked.sort((a, b) => b.matches - a.matches).map(row => row.task)
}

export type CalendarKindFilter = 'all' | 'deadline' | 'business' | 'target' | 'start'

export function filterCalendarKinds(index: ReturnType<typeof indexCalendar>, kind: CalendarKindFilter) {
  // 只在同一天、同一项目内优先展示事项。单独筛选项目节点时仍使用完整索引。
  if (kind === 'all') {
    let visible = index.days
    for (const [day, entries] of index.days) {
      if (entries.length < 2 || entries.every(entry => entry.event)) continue
      const projects = new Set(entries.filter(entry => entry.event).map(entry => entry.project.id))
      const rows = entries.filter(entry => entry.event || !projects.has(entry.project.id))
      if (rows.length === entries.length) continue
      if (visible === index.days) visible = new Map(index.days)
      visible.set(day, rows)
    }
    return visible === index.days ? index : { days: visible, dates: index.dates }
  }
  const days = new Map<string, CalendarEntry[]>()
  for (const [day, entries] of index.days) {
    const filtered = entries.filter(entry => entry.kinds.includes(kind))
    if (filtered.length) days.set(day, filtered)
  }
  return { days, dates: index.dates.filter(day => days.has(day)) }
}

interface CalendarPreviewProject {
  project: Project
  entries: CalendarEntry[]
}

export function calendarMonthAgenda(index: CalendarIndex, month: string) {
  const groups: { day: string; count: number; remaining: number; preview: CalendarPreviewProject[] }[] = []
  for (const day of index.dates) {
    if (!day.startsWith(month + '-')) continue
    const entries = index.days.get(day) ?? []
    if (!entries.length) continue
    // 先截取清单前三项，再按项目合并。
    const visible = entries.slice(0, 3)
    const preview: CalendarPreviewProject[] = []
    for (const entry of visible) {
      let group = preview.find(row => row.project.id === entry.project.id)
      if (!group) {
        group = { project: entry.project, entries: [] }
        preview.push(group)
      }
      group.entries.push(entry)
    }
    groups.push({ day, count: entries.length, remaining: entries.length - visible.length, preview })
  }
  return groups
}
