import type { BusinessEvent, Project } from './model'

export type GlobalSearchKind = 'project' | 'event' | 'item' | 'attachment' | 'task'
export interface GlobalSearchResult {
  key: string
  kind: GlobalSearchKind
  project: Project
  event?: BusinessEvent
  title: string
  matchedField: string
  matchedText: string
  context: string
}

function frequencies(keys: string[]) {
  const counts = new Map<string, number>()
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  return (key: string) => (counts.get(key) ?? 0) > 1
}

const label = (...parts: string[]) => parts.filter(Boolean).join(' · ')

/** Keep project, matter and file matches in their original order. */
export function globalSearchResults(projects: readonly Project[], keyword: string): GlobalSearchResult[] {
  const query = keyword.trim().toLocaleLowerCase()
  if (!query) return []
  const matches = (text: string) => text.toLocaleLowerCase().includes(query)
  const results: GlobalSearchResult[] = [], matters: GlobalSearchResult[] = []
  const files: GlobalSearchResult[] = [], tasks: GlobalSearchResult[] = [], owners: GlobalSearchResult[] = []
  const identity = (p: Project) => JSON.stringify([p.name, p.customer, p.owner])
  const duplicateName = frequencies(projects.map(p => p.name))
  const duplicateProject = frequencies(projects.map(identity))
  const eventIdentity = (e: BusinessEvent) => JSON.stringify([e.name, e.date, e.owner])
  for (const project of projects) {
    const { name, customer, owner } = project
    const suffix = duplicateProject(identity(project)) ? project.folder || project.id.slice(0, 8) : ''
    const projectLabel = duplicateName(name) ? label(name, customer, owner, suffix) : name
    const fields = [['项目', name], ['客户', customer], ['负责人', owner]]
    const match = fields.find(([, value]) => matches(value))
    if (match) {
      const [matchedField, matchedText] = match
      const context = label(matchedField === '客户' ? '' : customer, matchedField === '负责人' ? '' : owner, suffix)
      results.push({ key: 'project:' + project.id, kind: 'project', project, title: name, matchedField, matchedText, context })
    }
    const duplicateEventName = frequencies(project.events.map(e => e.name))
    const duplicateEvent = frequencies(project.events.map(eventIdentity))
    for (const event of project.events) {
      const repeated = duplicateEventName(event.name)
      const id = duplicateEvent(eventIdentity(event)) ? event.id.slice(0, 8) : ''
      const details = repeated ? label(event.date, event.owner, id) : ''
      const byName = matches(event.name)
      if (byName || matches(event.owner)) {
        const context = label(projectLabel, byName ? details : repeated ? label(event.date, id) : '')
        const bucket = byName ? matters : owners
        bucket.push({ key: 'event:' + event.id, kind: 'event', project, event, title: event.name, context,
          matchedField: byName ? '事项' : '经办人', matchedText: byName ? event.name : event.owner })
      }
      const context = label(projectLabel, event.name, details)
      for (const item of event.items) {
        if (matches(item.name)) files.push({ kind: 'item', key: 'item:' + item.id, project, event, title: item.name,
          matchedField: '文件项', matchedText: item.name, context })
        for (const file of item.attachments) {
          if (matches(file.name)) files.push({ kind: 'attachment', key: 'attachment:' + file.id, project, event, title: file.name,
            matchedField: '附件', matchedText: file.name, context: label(context, item.name) })
        }
        for (const task of item.tasks) {
          if (matches(task.name)) tasks.push({ kind: 'task', key: 'task:' + task.id, project, event, title: task.name,
            matchedField: '待办', matchedText: task.name, context: label(context, item.name) })
        }
      }
    }
  }
  return results.concat(matters, files, tasks, owners)
}
