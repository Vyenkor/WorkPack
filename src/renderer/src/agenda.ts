import { compareUrgency, effectiveUrgency, type Project } from '../../shared/model'
import { indexCalendar } from './calendar'

export function workbenchAgenda(projects: readonly Project[], today: string) {
  const index = indexCalendar(projects, today, '', true)
  const day = index.dates.find(date => date >= today)
  if (!day) return null
  const entries = index.days.get(day) ?? []
  const urgency = (entry: typeof entries[number]) => entry.event
    ? effectiveUrgency(entry.event, entry.project)
    : entry.project.urgency
  const ranked = [...entries].sort((a, b) => compareUrgency(urgency(a), urgency(b)))
  return { day, count: entries.length, entries: ranked.slice(0, 2) }
}
