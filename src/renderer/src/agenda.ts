import { compareUrgency, effectiveUrgency, type Project } from '../../shared/model'
import { filterCalendarKinds, indexCalendar, type CalendarEntry, type CalendarIndex } from './calendar'

function unfinishedSchedule(projects: readonly Project[], today: string) {
  return filterCalendarKinds(indexCalendar(projects, today, '', true), 'all')
}

export function workbenchAgenda(projects: readonly Project[], today: string) {
  return datedAgenda(unfinishedSchedule(projects, today), today)
}

function rankedEntries(entries: CalendarEntry[]) {
  const urgency = (entry: typeof entries[number]) => entry.event
    ? effectiveUrgency(entry.event, entry.project)
    : entry.project.urgency
  return [...entries].sort((a, b) => compareUrgency(urgency(a), urgency(b))).slice(0, 2)
}

function datedAgenda(index: CalendarIndex, today: string) {
  const day = index.dates.find(date => date >= today)
  if (!day) return null
  const entries = index.days.get(day) ?? []
  return { day, count: entries.length, entries: rankedEntries(entries) }
}

export function workbenchSchedule(projects: readonly Project[], today: string) {
  const index = unfinishedSchedule(projects, today)
  const entries = index.days.get('') ?? []
  return {
    agenda: datedAgenda(index, today),
    unplanned: entries.length ? { count: entries.length, entries: rankedEntries(entries) } : null
  }
}
