import { normalizeSearchText, searchTerms } from './search-text'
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

type ResultBase = Omit<GlobalSearchResult, 'matchedField' | 'matchedText'>
type Field = { label: string; text: string; folded: string }
type Entry = { base: ResultBase; fields: Field[] }
type FileEntry = { kind: 'entry'; entry: Entry } | {
  kind: 'output'; fallback?: Entry; versions: Entry[]; currentByName?: Entry
}
type FieldInput = [string, string | undefined]
const label = (...parts: string[]) => parts.filter(Boolean).join(' · ')

function frequencies(keys: string[]) {
  const counts = new Map<string, number>()
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  return (key: string) => (counts.get(key) ?? 0) > 1
}

/** Build searchable fields once per reactive snapshot. Results keep the original navigation objects. */
export function createGlobalSearchIndex(projects: readonly Project[], outputs: readonly ProjectOutput[] = []) {
  const folded = new Map<string, string>()
  function entry(base: ResultBase, inputs: FieldInput[]): Entry {
    const fields: Field[] = []
    for (const [label, text] of inputs) {
      if (!text) continue
      let lower = folded.get(text)
      if (lower === undefined) { lower = normalizeSearchText(text); folded.set(text, lower) }
      fields.push({ label, text, folded: lower })
    }
    return { base, fields }
  }

  const projectEntries: Entry[][] = []
  const eventEntries: { name: Entry; owner: Entry }[] = []
  const fileEntries: FileEntry[] = []
  const taskEntries: Entry[] = []
  const outputsByItem = new Map<string, ProjectOutput[]>()
  for (const output of outputs) {
    const entries = outputsByItem.get(output.itemId) ?? []
    entries.push(output)
    outputsByItem.set(output.itemId, entries)
  }
  const identity = (p: Project) => JSON.stringify([p.name, p.customer, p.owner])
  const eventIdentity = (e: BusinessEvent) => JSON.stringify([e.name, e.date, e.owner])
  const duplicateName = frequencies(projects.map(p => p.name))
  const duplicateProject = frequencies(projects.map(identity))

  for (const project of projects) {
    const { name, customer, owner } = project
    const suffix = duplicateProject(identity(project)) ? project.folder || project.id.slice(0, 8) : ''
    const projectLabel = duplicateName(name) ? label(name, customer, owner, suffix) : name
    const projectBase = { key: 'project:' + project.id, kind: 'project' as const, project, title: name }
    projectEntries.push([
      entry({ ...projectBase, context: label(customer, owner, suffix) }, [['项目', name]]),
      entry({ ...projectBase, context: label(owner, suffix) }, [['客户', customer]]),
      entry({ ...projectBase, context: label(customer, suffix) }, [['负责人', owner]])
    ])
    const duplicateEventName = frequencies(project.events.map(e => e.name))
    const duplicateEvent = frequencies(project.events.map(eventIdentity))
    for (const event of project.events) {
      const repeated = duplicateEventName(event.name)
      const id = duplicateEvent(eventIdentity(event)) ? event.id.slice(0, 8) : ''
      const details = repeated ? label(event.date, event.owner, id) : ''
      const eventBase = { key: 'event:' + event.id, kind: 'event' as const, project, event, title: event.name }
      eventEntries.push({
        name: entry({ ...eventBase, context: label(projectLabel, details) }, [['事项', event.name], ['Linear 编号', event.linear?.identifier]]),
        owner: entry({ ...eventBase, context: label(projectLabel, repeated ? label(event.date, id) : '') }, [['经办人', event.owner]])
      })
      const context = label(projectLabel, event.name, details)
      for (const item of event.items) {
        const { id: itemId, name: itemName, attachments, tasks } = item
        fileEntries.push({ kind: 'entry', entry: entry({
          kind: 'item', key: 'item:' + itemId, project, event, title: itemName, context
        }, [['文件项', itemName]]) })
        const itemOutputs = (outputsByItem.get(itemId) ?? []).filter(output => output.projectId === project.id && output.eventId === event.id)
        const claimed = new Set<string>()
        const attachmentNames = new Map(attachments.map(file => [file.id, file.name]))
        for (const output of itemOutputs) {
          const { id: outputId, name: outputName, fileName, attachmentId, currentVersion, finalVersionId } = output
          const versions = output.versions
          let hasCurrent = false
          const group: Extract<FileEntry, { kind: 'output' }> = { kind: 'output', versions: [] }
          for (const version of versions) {
            const { id: versionId, version: number, originalName, fileName, label: versionLabel, status,
              attachmentId, archiveMissing, exists, contentMismatch } = version
            if (status === 'deleted') continue
            const fields: FieldInput[] = [['原文件名', originalName], ['文件名', fileName], ['版本标签', versionLabel]]
            if (status !== 'missing' && attachmentId) {
              claimed.add(attachmentId)
              fields.push(['附件', attachmentNames.get(attachmentId)])
            }
            const current = number === currentVersion && status !== 'missing'
            if (current) hasCurrent = true
            const flags = [
              current ? '当前版' : '', versionId === finalVersionId ? '最终版' : '',
              status === 'unverified' ? '待核对' : status === 'missing' ? '缺少原件'
                : archiveMissing || !exists ? '文件失效' : contentMismatch ? '内容不一致' : ''
            ].filter(Boolean).join('、')
            const base: ResultBase = {
              kind: 'output', key: 'version:' + versionId, project, event,
              title: originalName || fileName || outputName,
              context: label(context, itemName, outputName, 'V' + number, flags)
            }
            group.versions.push(entry(base, fields))
            if (current) group.currentByName = entry(base, [['产出名称', outputName]])
          }
          if (!hasCurrent) {
            const attachment = attachmentId ? attachmentNames.get(attachmentId) : undefined
            if (attachmentId) claimed.add(attachmentId)
            group.fallback = entry({
              kind: 'output', key: 'output:' + outputId, project, event, title: fileName || outputName,
              context: label(context, itemName, outputName, 'V' + currentVersion + ' · 当前版')
            }, [['文件名', fileName], ['文件名', attachment], ['产出名称', outputName]])
          }
          // Output-name matches apply only when no version field matches.
          fileEntries.push(group)
        }
        for (const file of attachments) {
          if (claimed.has(file.id)) continue
          fileEntries.push({ kind: 'entry', entry: entry({
            kind: 'attachment', key: 'attachment:' + file.id, project, event, title: file.name, context: label(context, itemName)
          }, [['附件', file.name]]) })
        }
        for (const task of tasks) taskEntries.push(entry({
          kind: 'task', key: 'task:' + task.id, project, event, title: task.name, context: label(context, itemName)
        }, [['待办', task.name]]))
      }
    }
  }

  return (keyword: string): GlobalSearchResult[] => {
    const terms = searchTerms(keyword)
    if (!terms.length) return []
    const singleTerm = terms.length === 1 ? terms[0] : undefined
    const identifier = terms.length > 1 ? terms.find(term => /^[a-z][a-z0-9_]*-\d+$/i.test(term)) : undefined
    function match(entry: Entry): GlobalSearchResult | undefined {
      // Ordinary terms must match the same field. Only a full Linear ID can join related fields.
      if (singleTerm !== undefined) {
        for (const field of entry.fields) {
          if (field.folded.includes(singleTerm)) return { ...entry.base, matchedField: field.label, matchedText: field.text }
        }
        return
      }
      const field = entry.fields.find(field => terms.every(term => field.folded.includes(term)))
      if (field) return { ...entry.base, matchedField: field.label, matchedText: field.text }
      const event = entry.base.event
      if (!identifier || !event?.linear || normalizeSearchText(event.linear.identifier) !== identifier) return
      const own = entry.fields.find(field => terms.some(term => field.folded.includes(term)))
      if (!own) return
      const context = normalizeSearchText([entry.base.context, event.name, event.owner, event.linear.identifier].join(' '))
      if (!terms.every(term => context.includes(term) || entry.fields.some(field => field.folded.includes(term)))) return
      return { ...entry.base, matchedField: 'Linear 编号', matchedText: event.linear.identifier }
    }
    const results: GlobalSearchResult[] = [], matters: GlobalSearchResult[] = []
    const files: GlobalSearchResult[] = [], tasks: GlobalSearchResult[] = [], owners: GlobalSearchResult[] = []
    for (const variants of projectEntries) {
      for (const variant of variants) {
        const found = match(variant)
        if (found) { results.push(found); break }
      }
    }
    for (const event of eventEntries) {
      const name = match(event.name)
      if (name) matters.push(name)
      else {
        const owner = match(event.owner)
        if (owner) owners.push(owner)
      }
    }
    for (const file of fileEntries) {
      if (file.kind === 'entry') {
        const found = match(file.entry)
        if (found) files.push(found)
      } else {
        if (file.fallback) {
          const found = match(file.fallback)
          if (found) files.push(found)
        }
        let matched = false
        for (const version of file.versions) {
          const found = match(version)
          if (found) { files.push(found); matched = true }
        }
        if (!matched && file.currentByName) {
          const found = match(file.currentByName)
          if (found) files.push(found)
        }
      }
    }
    for (const task of taskEntries) {
      const found = match(task)
      if (found) tasks.push(found)
    }
    return results.concat(matters, files, tasks, owners)
  }
}

/** Keep project, matter and file matches in their original order. */
export function globalSearchResults(projects: readonly Project[], keyword: string, outputs: readonly ProjectOutput[] = []): GlobalSearchResult[] {
  return keyword.trim() ? createGlobalSearchIndex(projects, outputs)(keyword) : []
}
