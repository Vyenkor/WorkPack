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

function projectCounts(rows: readonly PendingCountRow[], projects: readonly Project[], filter: PendingFilterQuery, today: string) {
  const pool = rows.filter(row => matchesPendingQuery(row, { ...filter, projectId: '', eventId: '' }, today))
  const selectedEvent = filter.eventId
  const eventExists = Boolean(selectedEvent && projects.some(project => project.events.some(event => event.id === selectedEvent)))
  const counts = new Map<string, number>()
  let total = 0
  for (const row of pool) {
    if (!eventExists || row.event.id === selectedEvent) total++
    const eventBelongsToProject = eventExists && row.project.events.some(event => event.id === selectedEvent)
    if (!eventBelongsToProject || row.event.id === selectedEvent) {
      counts.set(row.project.id, (counts.get(row.project.id) ?? 0) + 1)
    }
  }
  counts.set('', total)
  return counts
}

function customerCounts(rows: readonly PendingCountRow[], projects: readonly Project[], filter: PendingFilterQuery, today: string) {
  const pool = rows.filter(row => matchesPendingQuery(row, { ...filter, customer: '', eventId: '' }, today))
  const selectedEvent = filter.eventId
  const eventProject = selectedEvent ? projects.find(project => project.events.some(event => event.id === selectedEvent)) : undefined
  const eventCustomer = eventProject?.customer.trim() ?? ''
  const counts = new Map<string, number>()
  let total = 0
  for (const row of pool) {
    if (!eventProject || row.event.id === selectedEvent) total++
    const customer = row.project.customer.trim()
    const eventApplies = Boolean(eventProject) && customer === eventCustomer
    if (!eventApplies || row.event.id === selectedEvent) counts.set(customer, (counts.get(customer) ?? 0) + 1)
  }
  counts.set('', total)
  return counts
}

export function pendingColumnCounts(rows: readonly PendingCountRow[], projects: readonly Project[], filter: PendingFilterQuery,
  column: PendingCountColumn, today: string, deadlineOptions: readonly { value: PendingDeadlineFilter }[]) {
  if (column === 'projectId') return projectCounts(rows, projects, filter, today)
  if (column === 'customer') return customerCounts(rows, projects, filter, today)
  const countFilter = {
    ...filter,
    [column]: column === 'status' ? 'all' : defaultPendingFilter()[column]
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
