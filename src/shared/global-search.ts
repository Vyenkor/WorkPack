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

/** Preserve the project, matter, file priority used by findSearchTarget. */
export function globalSearchResults(projects: readonly Project[], keyword: string): GlobalSearchResult[] {
  const query = keyword.trim().toLocaleLowerCase()
  if (!query) return []
  const results: GlobalSearchResult[] = []
  const events = projects.flatMap(project => project.events.map(event => ({ project, event })))
  const projectNames = new Map<string, Project[]>()
  const eventNames = new Map<string, BusinessEvent[]>()
  for (const project of projects) {
    const group = projectNames.get(project.name) ?? []
    group.push(project)
    projectNames.set(project.name, group)
    for (const event of project.events) {
      const key = project.id + ':' + event.name
      const group = eventNames.get(key) ?? []
      group.push(event)
      eventNames.set(key, group)
    }
  }
  const projectContext = (project: Project) => {
    const duplicates = projectNames.get(project.name) ?? []
    if (duplicates.length < 2) return project.name
    const details = [project.customer, project.owner].filter(Boolean)
    if (duplicates.some(p => p.id !== project.id && p.customer === project.customer && p.owner === project.owner)) {
      details.push(project.folder || project.id.slice(0, 8))
    }
    return [project.name, ...details].join(' · ')
  }
  const eventDetails = (project: Project, event: BusinessEvent) => {
    const duplicates = eventNames.get(project.id + ':' + event.name) ?? []
    const details = duplicates.length > 1 ? [event.date, event.owner].filter(Boolean) : []
    if (duplicates.some(e => e.id !== event.id && e.date === event.date && e.owner === event.owner)) details.push(event.id.slice(0, 8))
    return details
  }
  const add = (entry: Omit<GlobalSearchResult, 'matchedField' | 'matchedText'>, fields: [string, string][]) => {
    const match = fields.find(([, value]) => value.toLocaleLowerCase().includes(query))
    if (match) results.push({ ...entry, matchedField: match[0], matchedText: match[1] })
  }
  for (const project of projects) {
    const context = [project.customer, project.owner].filter(Boolean)
    if (projectNames.get(project.name)?.some(p => p.id !== project.id && p.customer === project.customer && p.owner === project.owner)) {
      context.push(project.folder || project.id.slice(0, 8))
    }
    add({ key: 'project:' + project.id, kind: 'project', project, title: project.name,
      context: context.join(' · ') },
    [['项目', project.name], ['客户', project.customer], ['负责人', project.owner]])
  }
  for (const { project, event } of events) {
    add({ key: 'event:' + event.id, kind: 'event', project, event, title: event.name,
      context: [projectContext(project), ...eventDetails(project, event)].join(' · ') }, [['事项', event.name]])
  }
  for (const { project, event } of events) {
    for (const item of event.items) {
      const context = [projectContext(project), event.name, ...eventDetails(project, event)].join(' · ')
      add({ key: 'item:' + item.id, kind: 'item', project, event, title: item.name, context }, [['文件项', item.name]])
      for (const file of item.attachments) {
        add({ key: 'attachment:' + file.id, kind: 'attachment', project, event, title: file.name,
          context: [context, item.name].join(' · ') }, [['附件', file.name]])
      }
    }
  }
  for (const { project, event } of events) {
    const context = [projectContext(project), event.name, ...eventDetails(project, event)].join(' · ')
    for (const item of event.items) {
      for (const task of item.tasks) {
        add({ key: 'task:' + task.id, kind: 'task', project, event, title: task.name,
          context: [context, item.name].join(' · ') }, [['待办', task.name]])
      }
    }
  }
  return results
}
