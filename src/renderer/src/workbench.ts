import { visitActivity, type Activity } from './project-activity'
import { formatDate } from './date-format'
import { localDateInput, matchesPendingDeadline, type BusinessEvent, type Snapshot } from '../../shared/model'

export function overduePendingCount(rows: readonly { event: BusinessEvent; gaps: string[] }[], today: string) {
  return rows.filter(row => matchesPendingDeadline(row.event.deadline, row.gaps.length > 0, 'overdue', today)).length
}

export function summarizePending(rows: readonly { gaps: string[] }[]) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    // The destination lists files, so count each file only once per label.
    for (const label of new Set(row.gaps)) counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return Array.from(counts, ([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count)
}

export function recentActivity(snapshot: Snapshot): Activity[] {
  const recent: Activity[] = []
  function add(entry: Activity) {
    if (!Number.isFinite(entry.at)) return
    const index = recent.findIndex(other => other.at < entry.at)
    if (index < 0) recent.push(entry)
    else recent.splice(index, 0, entry)
    if (recent.length > 6) recent.pop()
  }
  visitActivity(snapshot, add)
  return recent
}

export function activityTime(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return minutes + ' 分钟前'
  const date = new Date(at)
  const today = new Date(now)
  if (date.toDateString() === today.toDateString()) return Math.floor(minutes / 60) + ' 小时前'
  today.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return '昨天'
  return formatDate(localDateInput(date))
}
