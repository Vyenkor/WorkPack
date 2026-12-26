import { normalizeSearchText, searchTerms } from '../../shared/search-text'
import { finalVersion, isSupportedDocumentName, localDateInput } from '../../shared/model'
import type { OutputVersion, Project, ProjectOutput } from '../../shared/model'
import type { VersionTechnical } from './version-technical'
import { compareNames } from './name-sort'

export function visibleVersionCount(output: ProjectOutput) {
  return Math.max(1, output.versions.filter(v => v.status !== 'missing' && v.status !== 'deleted').length)
}

export function outputDeleteLabel(count: number, current: boolean) {
  return count <= 1 ? '删除产出文件' : current ? '删除当前版本' : '删除历史版本'
}

export function canDeleteOutputVersion(output: ProjectOutput, version: OutputVersion | undefined) {
  if (output.finalVersionId && output.finalVersionId === version?.id) return false
  if (version && (version.status !== 'confirmed' || version.contentMismatch)) return false
  if (version && version.version !== output.currentVersion) return true
  if (output.contentMismatch || output.pendingVersions.length) return false
  const previous = output.versions.filter(v =>
    v.version < output.currentVersion && v.status !== 'missing' && v.status !== 'deleted'
  ).at(-1)
  return previous?.status !== 'unverified' && !previous?.contentMismatch
}

export function canExportSavedVersion(version?: OutputVersion) {
  return Boolean(version && version.status === 'confirmed' && !version.archiveMissing &&
    isSupportedDocumentName(version.originalName || version.fileName) &&
    (version.archived || (version.exists && !version.contentMismatch)))
}

interface OutputFileName { version: number; name: string }

export interface OutputHistoryEntry {
  id: string
  version: number
  label?: string
  restoredFrom?: number
  details?: OutputVersion['details']
  technical: VersionTechnical
  name: string
  createdAt: string
  current: boolean
  final: boolean
  canOpen: boolean
  canExport: boolean
  warning: string
}

function inOutputHistory(version: OutputVersion) { return version.status !== 'deleted' }

export function outputHistoryEntries(output: ProjectOutput): OutputHistoryEntry[] {
  return output.versions.filter(inOutputHistory)
    .map(version => ({
      id: version.id, version: version.version, label: version.label, restoredFrom: version.restoredFrom,
      details: version.details,
      technical: { fileName: version.fileName, originalName: version.originalName, gitCommit: version.gitCommit, sha256: version.sha256 },
      name: version.originalName || version.fileName, createdAt: version.createdAt,
      current: version.version === output.currentVersion,
      final: version.id === output.finalVersionId,
      // Opening the current version reads the live file. Export can still use the saved Git bytes.
      canOpen: version.status === 'confirmed' && version.exists && !version.contentMismatch && isSupportedDocumentName(version.fileName),
      canExport: canExportSavedVersion(version),
      warning: version.status === 'missing' ? '缺少原件'
        : version.status === 'unverified' ? '版本待核对'
        : version.archiveMissing ? '版本库不可用'
        : version.contentMismatch ? '本地内容不一致'
        : !version.exists ? '文件失效'
        : !isSupportedDocumentName(version.fileName) ? '暂不支持该格式'
        : ''
    }))
    .sort((a, b) => b.version - a.version)
}

export interface OutputLibraryRow {
  id: string
  name: string
  projectId: string
  projectName: string
  projectArchived?: boolean
  customer: string
  eventId: string
  eventName: string
  disambiguator?: string
  updatedAt?: string
  currentVersion: number
  currentVersionLabel?: string
  currentId?: string
  canExportCurrent?: boolean
  final?: { id: string; version: number; canExport: boolean }
  files?: readonly OutputFileName[]
  historySource?: ProjectOutput
  historyCount?: number
  matchedFile?: OutputFileName
  canDelete?: boolean
  visibleVersionCount?: number
  exists: boolean
  contentMismatch: boolean
  archiveMissing: boolean
  supported: boolean
}

// Index each relevant project once. Only the expanded row needs the full history details.
export function buildOutputLibraryRows(projects: readonly Project[], outputs: readonly ProjectOutput[]): OutputLibraryRow[] {
  if (!outputs.length) return []
  const byProject = new Map(projects.map(project => [project.id, project]))
  const events = new Map<string, Map<string, Project['events'][number]>>()
  const rows: OutputLibraryRow[] = []
  for (const output of outputs) {
    const project = byProject.get(output.projectId)
    if (!project) continue
    let byEvent = events.get(project.id)
    if (!byEvent) {
      byEvent = new Map(project.events.map(event => [event.id, event]))
      events.set(project.id, byEvent)
    }
    const event = byEvent.get(output.eventId)
    if (!event) continue
    const current = output.versions.find(version => version.version === output.currentVersion)
    const selected = finalVersion(output)
    rows.push({
      id: output.id,
      name: output.name,
      projectId: project.id,
      projectName: project.name,
      projectArchived: Boolean(project.archivedAt),
      customer: project.customer,
      eventId: event.id,
      eventName: event.name,
      updatedAt: output.updatedAt,
      currentVersion: output.currentVersion,
      currentVersionLabel: current?.label ?? '',
      currentId: current?.id,
      canExportCurrent: canExportSavedVersion(current),
      historySource: output,
      historyCount: output.versions.filter(inOutputHistory).length,
      final: selected && { id: selected.id, version: selected.version, canExport: canExportSavedVersion(selected) },
      files: output.versions.filter(version => version.status === 'confirmed').reverse().map(version => ({
        version: version.version, name: version.originalName || version.fileName
      })),
      canDelete: canDeleteOutputVersion(output, current),
      visibleVersionCount: visibleVersionCount(output),
      exists: output.exists,
      contentMismatch: output.contentMismatch,
      archiveMissing: current?.archiveMissing ?? false,
      supported: isSupportedDocumentName(output.fileName)
    })
  }
  distinguishDuplicateNames(rows)
  return rows
}

// Label only duplicates. Use the current file index, without expanding history or depending on the active sort.
function distinguishDuplicateNames(rows: OutputLibraryRow[]) {
  const groups = new Map<string, OutputLibraryRow[]>()
  for (const row of rows) {
    const key = row.eventId + '\0' + row.name
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const names = group.map(row => row.files?.find(file => file.version === row.currentVersion)?.name ||
      row.historySource?.fileName || '未记录')
    const totals = new Map<string, number>()
    for (const name of names) totals.set(name, (totals.get(name) ?? 0) + 1)
    const seen = new Map<string, number>()
    group.forEach((row, index) => {
      const name = names[index]
      const ordinal = (seen.get(name) ?? 0) + 1
      seen.set(name, ordinal)
      row.disambiguator = `原文件名「${name}」${totals.get(name)! > 1 ? `（第 ${ordinal} 份）` : ''}`
    })
  }
}

export function outputLibraryActionState(row: OutputLibraryRow) {
  const canOpen = row.supported && row.exists && !row.contentMismatch
  const canEdit = canOpen && !row.archiveMissing
  const warning = !row.supported
    ? '请在项目文件夹中打开'
    : !row.exists
      ? '文件失效或版本库缺失'
      : row.contentMismatch
        ? '内容不一致，请先恢复正确版本'
        : row.archiveMissing
          ? '请恢复项目版本库后编辑'
          : ''
  return { canOpen, canEdit, warning }
}

export interface OutputLibraryFilters {
  keyword?: string
  updatedFrom?: string
  updatedTo?: string
  finalStatus?: '' | 'assigned' | 'unset'
  projectId: string
  eventId: string
}

export function defaultOutputLibraryFilters(): OutputLibraryFilters {
  return { keyword: '', projectId: '', eventId: '', updatedFrom: '', updatedTo: '', finalStatus: '' }
}

// Pending also narrows events by customer. Outputs keep customer names searchable only.
export function outputEventOptions(projects: readonly Project[], scope: { projectId: string; customer?: string }) {
  return projects.filter(project => (!scope.projectId || project.id === scope.projectId) &&
    (!scope.customer || project.customer.trim() === scope.customer))
    .flatMap(project => project.events.map(event => ({
      id: event.id,
      name: scope.projectId ? event.name : `${project.name} · ${event.name}`
    })))
}

export function outputDateRangeError(filters: OutputLibraryFilters) {
  return filters.updatedFrom && filters.updatedTo && filters.updatedFrom > filters.updatedTo
    ? '开始日期不能晚于结束日期。' : ''
}

export function outputLocalDay(timestamp?: string) {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime()) ? '' : localDateInput(date)
}

export { formatTimestamp as formatOutputUpdatedAt } from './date-format'

export function outputSearchMatch(row: OutputLibraryRow, terms: readonly string[]) {
  if (!terms.length) return { matchesRow: true, files: [] }
  const context = normalizeSearchText([row.projectName, row.customer, row.eventName].join(' '))
  const nameTerms = terms.filter(term => !context.includes(term))
  const title = normalizeSearchText(row.name)
  const matchesRow = nameTerms.every(term => title.includes(term))
  const files = row.files ?? []
  const names = files.map(file => normalizeSearchText(file.name))
  // A display name often comes from V1. If a term also occurs in a filename,
  // keep it in the version match so a shared extension cannot highlight unrelated versions.
  const fileTerms = nameTerms.length ? nameTerms : terms
  const required = fileTerms.filter(term => !title.includes(term) || names.some(name => name.includes(term)))
  const matches = required.length ? files.filter((_, i) => required.every(term => names[i].includes(term))) : []
  return { matchesRow, files: matches }
}

export function filterOutputLibrary(rows: readonly OutputLibraryRow[], filters: OutputLibraryFilters): OutputLibraryRow[] {
  if (outputDateRangeError(filters)) return []
  const terms = searchTerms(filters.keyword ?? '')
  const result: OutputLibraryRow[] = []
  for (const row of rows) {
    if (filters.finalStatus && (filters.finalStatus === 'assigned') !== Boolean(row.final)) continue
    if (filters.updatedFrom || filters.updatedTo) {
      const day = outputLocalDay(row.updatedAt)
      if (!day || (filters.updatedFrom && day < filters.updatedFrom) || (filters.updatedTo && day > filters.updatedTo)) continue
    }
    if ((filters.projectId && row.projectId !== filters.projectId) || (filters.eventId && row.eventId !== filters.eventId)) continue
    if (!terms.length) { result.push(row); continue }
    const { matchesRow, files } = outputSearchMatch(row, terms)
    // Prefer a historical filename in the hint. Actions still target the current version.
    const matchedFile = files.find(file => file.version !== row.currentVersion) ?? (matchesRow ? undefined : files[0])
    if (matchedFile) result.push({ ...row, matchedFile })
    else if (matchesRow) result.push(row)
  }
  return result
}

/** Count each project as it will appear after switching to it: an event selected in another project is cleared there. */
export function outputProjectCounts(rows: readonly OutputLibraryRow[], projects: readonly Project[], filters: OutputLibraryFilters) {
  const selectedEvent = filters.eventId
  const eventProject = selectedEvent ? projects.find(project => project.events.some(event => event.id === selectedEvent))?.id : undefined
  const eventValid = Boolean(selectedEvent && eventProject)
  const pool = filterOutputLibrary(rows, { ...filters, projectId: '', eventId: '' })
  const counts = new Map<string, number>()
  let total = 0
  for (const row of pool) {
    if (!eventValid || row.eventId === selectedEvent) total++
    const eventApplies = eventValid && row.projectId === eventProject
    if (!eventApplies || row.eventId === selectedEvent) counts.set(row.projectId, (counts.get(row.projectId) ?? 0) + 1)
  }
  counts.set('', total)
  return counts
}

export type OutputGroupBy = 'none' | 'project' | 'event'
export type OutputSort = { column: 'name' | 'projectName' | 'eventName' | 'updatedAt'; direction: 'ascending' | 'descending' }

export function sortedOutputs(rows: OutputLibraryRow[], sort: OutputSort | null) {
  if (!sort) return rows
  const { column, direction } = sort
  const sign = direction === 'ascending' ? 1 : -1
  return [...rows].sort((a, b) => {
    if (column !== 'updatedAt') return compareNames(a[column], b[column], direction)
    const left = Date.parse(a.updatedAt ?? ''), right = Date.parse(b.updatedAt ?? '')
    if (!Number.isFinite(left) || !Number.isFinite(right)) return Number.isFinite(left) ? -1 : Number.isFinite(right) ? 1 : 0
    return sign * (left - right)
  })
}

export const outputDisplayBatch = 30
export type OutputListFocus = { rowId: string; control: number } | { more: true }

/** Slice the display in group order while retaining each group's full count. */
export function displayOutputGroups(groups: ReturnType<typeof groupOutputLibrary>, limit: number) {
  let remaining = limit
  const result: (typeof groups[number] & { total: number })[] = []
  for (const group of groups) {
    if (remaining <= 0) break
    const rows = group.rows.slice(0, remaining)
    remaining -= rows.length
    result.push({ ...group, rows, total: group.rows.length })
  }
  return result
}

export function groupOutputLibrary(rows: readonly OutputLibraryRow[], by: OutputGroupBy) {
  if (by === 'none') return [{ key: 'all', label: '', rows: [...rows] }]
  const groups = new Map<string, { key: string; label: string; rows: OutputLibraryRow[] }>()
  for (const row of rows) {
    const key = by === 'project' ? row.projectId : JSON.stringify([row.projectId, row.eventId])
    const label = by === 'project' ? row.projectName : `${row.projectName} · ${row.eventName}`
    let group = groups.get(key)
    if (!group) {
      group = { key, label, rows: [] }
      groups.set(key, group)
    }
    group.rows.push(row)
  }
  const result = [...groups.values()]
  const used = new Set<string>()
  const nextNumber = new Map<string, number>()
  for (const group of result) {
    const base = group.label
    let n = nextNumber.get(base) ?? 2
    while (used.has(group.label)) group.label = `${base}（${n++}）`
    nextNumber.set(base, n)
    used.add(group.label)
  }
  return result
}
