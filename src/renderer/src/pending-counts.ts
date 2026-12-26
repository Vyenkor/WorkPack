import {
  defaultPendingFilter,
  effectiveUrgency,
  matchesPendingDeadline,
  matchesPendingQuery,
  type BusinessEvent,
  type Item,
  type PendingDeadlineFilter,
  type PendingFilterQuery,
  type Project
} from '../../shared/model'
import { columnCounts } from './column-counts'

export type PendingCountRow = { project: Project; event: BusinessEvent; item: Item; gaps: string[] }
export type PendingCountColumn = 'projectId' | 'eventId' | 'status' | 'owner' | 'deadline' | 'customer' | 'urgency'

/** Switching to another project or customer clears the event only if it leaves the selected scope. */
function scopeCounts(rows: readonly PendingCountRow[], projects: readonly Project[], filter: PendingFilterQuery,
  column: 'projectId' | 'customer', today: string) {
  const scope = (project: Project) => column === 'projectId' ? project.id : project.customer.trim()
  const { eventId } = filter
  const selected = eventId
    ? projects.find(project => project.events.some(event => event.id === eventId))
    : undefined
  const selectedScope = selected && scope(selected)
  const otherFilters = { ...filter, [column]: '', eventId: '' }
  const counts = new Map<string, number>()
  let total = 0
  for (const row of rows) {
    if (!matchesPendingQuery(row, otherFilters, today)) continue
    const key = scope(row.project)
    const matchesEvent = !selected || row.event.id === eventId
    if (matchesEvent) total++
    if (matchesEvent || key !== selectedScope) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  counts.set('', total)
  return counts
}

export function pendingColumnCounts(rows: readonly PendingCountRow[], projects: readonly Project[], filter: PendingFilterQuery,
  column: PendingCountColumn, today: string, deadlineOptions: readonly { value: PendingDeadlineFilter }[]) {
  if (column === 'projectId' || column === 'customer') return scopeCounts(rows, projects, filter, column, today)
  const countFilter = {
    ...filter,
    [column]: defaultPendingFilter()[column]
  } as PendingFilterQuery
  const pool = rows.filter(row => matchesPendingQuery(row, countFilter, today))
  if (column === 'deadline') {
    return new Map(deadlineOptions.map(({ value }) => [value, pool.filter(row =>
      matchesPendingDeadline(row.event.deadline, row.gaps.length > 0, value, today)).length]))
  }
  if (column === 'urgency') {
    const counts = columnCounts(pool, row => effectiveUrgency(row.event, row.project))
    const inherited = pool.filter(row => !row.event.urgency || row.event.urgency === 'inherit').length
    return counts.set('all', pool.length).set('inherit', inherited).set('custom', pool.length - inherited)
  }
  return columnCounts(pool, row => {
    if (column === 'eventId') return row.event.id
    if (column === 'owner') return row.event.owner.trim() ? 'owner:' + row.event.owner.trim() : 'unassigned'
    return row.gaps.length ? 'open' : row.item.tasks.length ? 'done' : undefined
  })
}
