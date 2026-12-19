import type { BusinessEvent, Project, ProjectOutput } from './model'

export type GlobalSearchKind = 'project' | 'event' | 'item' | 'attachment' | 'task' | 'output'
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
// These locales have additional lowercase rules for Turkish, Azerbaijani and Lithuanian.
const localeSensitive = /^(tr|az|lt)(-|$)/i.test(Intl.DateTimeFormat().resolvedOptions().locale)
const lowerText = (text: string) => localeSensitive ? text.toLocaleLowerCase() : text.toLowerCase()

/** Reuse snapshot metadata and normalized text across consecutive queries. */
export function createGlobalSearchIndex(projects: readonly Project[], outputs: readonly ProjectOutput[] = []) {
  const outputsByItem = new Map<string, ProjectOutput[]>()
  for (const output of outputs) {
    const entries = outputsByItem.get(output.itemId) ?? []
    entries.push(output)
    outputsByItem.set(output.itemId, entries)
  }
  const identity = (p: Project) => JSON.stringify([p.name, p.customer, p.owner])
  const duplicateName = frequencies(projects.map(p => p.name))
  const duplicateProject = frequencies(projects.map(identity))
  const eventIdentity = (e: BusinessEvent) => JSON.stringify([e.name, e.date, e.owner])
  const metadata = new Map(projects.map(project => [project.id, {
    suffix: duplicateProject(identity(project)) ? project.folder || project.id.slice(0, 8) : '',
    duplicateEventName: frequencies(project.events.map(e => e.name)),
    duplicateEvent: frequencies(project.events.map(eventIdentity))
  }]))
  const normalized = new Map<string, string>()
  // Populate the text cache only for repeated searches.
  let searched = false
  return (keyword: string): GlobalSearchResult[] => {
  const query = keyword.trim().toLocaleLowerCase()
  if (!query) return []
    const reuseText = searched
    searched = true
  const matches = (text: string) => {
      if (!reuseText) return lowerText(text).includes(query)
    let value = normalized.get(text)
    if (value === undefined) { value = lowerText(text); normalized.set(text, value) }
    return value.includes(query)
  }
    const results: GlobalSearchResult[] = [], matters: GlobalSearchResult[] = []
    const files: GlobalSearchResult[] = [], tasks: GlobalSearchResult[] = [], owners: GlobalSearchResult[] = []
    for (const project of projects) {
      const { name, customer, owner } = project
      const { suffix, duplicateEventName, duplicateEvent } = metadata.get(project.id)!
      const projectLabel = duplicateName(name) ? label(name, customer, owner, suffix) : name
      const fields = [['项目', name], ['客户', customer], ['负责人', owner]]
      const match = fields.find(([, value]) => matches(value))
      if (match) {
        const [matchedField, matchedText] = match
        const context = label(matchedField === '客户' ? '' : customer, matchedField === '负责人' ? '' : owner, suffix)
        results.push({ key: 'project:' + project.id, kind: 'project', project, title: name, matchedField, matchedText, context })
      }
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
          const itemOutputs = (outputsByItem.get(item.id) ?? []).filter(output => output.projectId === project.id && output.eventId === event.id)
          const claimed = new Set<string>()
          const attachmentNames = new Map(item.attachments.map(file => [file.id, file.name]))
          for (const output of itemOutputs) {
            const versions = output.versions.filter(version => version.status !== 'deleted')
            const hasCurrent = versions.some(version => version.version === output.currentVersion && version.status !== 'missing')
            if (!hasCurrent) {
              const attachment = output.attachmentId && attachmentNames.get(output.attachmentId)
              if (output.attachmentId) claimed.add(output.attachmentId)
              const fileName = [output.fileName, attachment].find(name => name && matches(name))
              if (matches(output.name) || fileName) files.push({
                kind: 'output', key: 'output:' + output.id, project, event, title: output.fileName || output.name,
                matchedField: fileName ? '文件名' : '产出名称', matchedText: fileName || output.name,
                context: label(context, item.name, output.name, `V${output.currentVersion} · 当前版`)
              })
            }
            const versionMatches = versions.map(version => {
              const fields = [['原文件名', version.originalName], ['文件名', version.fileName], ['版本标签', version.label]]
              if (version.status !== 'missing' && version.attachmentId) {
                claimed.add(version.attachmentId)
                fields.push(['附件', attachmentNames.get(version.attachmentId)])
              }
              return { version, match: fields.find(([, text]) => text && matches(text)) }
            })
            const byOutput = matches(output.name) && !versionMatches.some(entry => entry.match)
            for (const { version, match } of versionMatches) {
              const current = version.version === output.currentVersion && version.status !== 'missing'
              if (!match && !(current && byOutput)) continue
              const flags = [
                current ? '当前版' : '',
                version.id === output.finalVersionId ? '最终版' : '',
                version.status === 'unverified' ? '待核对' : version.status === 'missing' ? '缺少原件'
                  : version.archiveMissing || !version.exists ? '文件失效' : version.contentMismatch ? '内容不一致' : ''
              ].filter(Boolean).join('、')
              files.push({ kind: 'output', key: 'version:' + version.id, project, event,
                title: version.originalName || version.fileName || output.name,
                matchedField: match?.[0] ?? '产出名称', matchedText: match?.[1] ?? output.name,
                context: label(context, item.name, output.name, `V${version.version}`, flags) })
            }
          }
          for (const file of item.attachments) {
            if (claimed.has(file.id)) continue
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
}

/** Keep project, matter and file matches in their original order. */
export function globalSearchResults(projects: readonly Project[], keyword: string, outputs: readonly ProjectOutput[] = []): GlobalSearchResult[] {
  return keyword.trim() ? createGlobalSearchIndex(projects, outputs)(keyword) : []
}
