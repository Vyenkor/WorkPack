import { eventOverdue, type BusinessEvent, type Project, type Snapshot } from '../../shared/model'

export function overduePendingCount(rows: readonly { event: BusinessEvent; gaps: string[] }[], today: string) {
  const overdue = new Map<BusinessEvent, boolean>()
  let count = 0
  for (const row of rows) {
    if (!row.gaps.length) continue
    let late = overdue.get(row.event)
    if (late === undefined) {
      late = eventOverdue(row.event, today)
      overdue.set(row.event, late)
    }
    if (late) count++
  }
  return count
}

export function summarizePending(rows: readonly { gaps: string[] }[]) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    // The destination lists files, so count each file only once per label.
    for (const label of new Set(row.gaps)) counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return Array.from(counts, ([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count)
}

interface Activity {
  id: string
  icon: 'cube' | 'event' | 'file' | 'check'
  title: string
  at: number
  project: Project
  event?: BusinessEvent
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
  const events = new Map<string, { project: Project; event: BusinessEvent }>()
  const outputFiles = new Set<string>()
  for (const output of snapshot.outputs) {
    if (output.attachmentId) outputFiles.add(output.attachmentId)
    for (const version of output.versions) if (version.attachmentId) outputFiles.add(version.attachmentId)
  }
  for (const project of snapshot.projects) {
    if (project.createdAt) add({ project, id: project.id, icon: 'cube', title: '新建项目 ' + project.name, at: Date.parse(project.createdAt) })
    for (const event of project.events) {
      events.set(event.id, { project, event })
      if (event.createdAt) add({ project, event, id: event.id, icon: 'event', title: '新建事项 ' + event.name, at: Date.parse(event.createdAt) })
      for (const item of event.items) {
        for (const file of item.attachments) {
          if (!outputFiles.has(file.id)) add({ project, event, id: file.id, icon: 'file', title: '添加附件 ' + file.name, at: Date.parse(file.createdAt) })
        }
        for (const task of item.tasks) {
          if (task.done && task.completedAt) add({ project, event, id: task.id, icon: 'check', title: `完成 ${item.name} · ${task.name}`, at: Date.parse(task.completedAt) })
        }
      }
    }
  }
  for (const output of snapshot.outputs) {
    const target = events.get(output.eventId)
    if (!target) continue
    for (const version of output.versions) {
      if (version.status !== 'confirmed') continue
      const title = version.version === 1 ? '新增产出 ' + version.fileName : `更新产出 ${version.fileName} · V${version.version}`
      add({ ...target, id: version.id, icon: 'file', title, at: Date.parse(version.createdAt) })
    }
  }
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
  return date.toLocaleDateString('zh-CN')
}
