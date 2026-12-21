import { normalizeSearchText, searchTerms } from '../../shared/search-text'
import { isSupportedDocumentName, localDateInput } from '../../shared/model'
import type { OutputStage, OutputVersion, Project, ProjectOutput } from '../../shared/model'
import type { VersionTechnical } from './version-technical'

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
  stages?: readonly OutputStage[]
  current: boolean
  final: boolean
  canOpen: boolean
  canExport: boolean
  warning: string
}

export function outputHistoryEntries(output: ProjectOutput): OutputHistoryEntry[] {
  return output.versions.filter(version => version.status !== 'deleted')
    .map(version => ({
      id: version.id, version: version.version, label: version.label, restoredFrom: version.restoredFrom,
      details: version.details,
      technical: { fileName: version.fileName, originalName: version.originalName, gitCommit: version.gitCommit, sha256: version.sha256 },
      name: version.originalName || version.fileName, createdAt: version.createdAt,
      stages: version.status === 'confirmed' ? version.stages ?? [] : undefined,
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
  customer: string
  eventId: string
  eventName: string
  updatedAt?: string
  currentVersion: number
  currentVersionLabel?: string
  currentId?: string
  stages?: readonly OutputStage[]
  canExportCurrent?: boolean
  final?: { id: string; version: number; canExport: boolean }
  files?: readonly OutputFileName[]
  history?: readonly OutputHistoryEntry[]
  matchedFile?: OutputFileName
  canDelete?: boolean
  visibleVersionCount?: number
  exists: boolean
  contentMismatch: boolean
  archiveMissing: boolean
  supported: boolean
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
  stage?: '' | 'pending' | OutputStage
  finalStatus?: '' | 'assigned' | 'unset'
  projectId: string
  customer: string
  eventId: string
}

export function defaultOutputLibraryFilters(): OutputLibraryFilters {
  return { keyword: '', projectId: '', customer: '', eventId: '', updatedFrom: '', updatedTo: '', stage: '', finalStatus: '' }
}

type OutputScope = Pick<OutputLibraryFilters, 'projectId' | 'customer'>

function matchesScope(item: { projectId: string; customer: string }, scope: OutputScope) {
  return (!scope.projectId || item.projectId === scope.projectId) &&
    (!scope.customer || item.customer.trim() === scope.customer)
}

export function outputEventOptions(projects: readonly Project[], scope: OutputScope) {
  return projects.filter(project => matchesScope({ projectId: project.id, customer: project.customer }, scope))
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
    if (filters.stage === 'pending' ? row.stages?.length !== 0 : filters.stage && !row.stages?.includes(filters.stage)) continue
    if (filters.finalStatus && (filters.finalStatus === 'assigned') !== Boolean(row.final)) continue
    if (filters.updatedFrom || filters.updatedTo) {
      const day = outputLocalDay(row.updatedAt)
      if (!day || (filters.updatedFrom && day < filters.updatedFrom) || (filters.updatedTo && day > filters.updatedTo)) continue
    }
    if (!matchesScope(row, filters) || (filters.eventId && row.eventId !== filters.eventId)) continue
    if (!terms.length) { result.push(row); continue }
    const { matchesRow, files } = outputSearchMatch(row, terms)
    // Prefer a historical filename in the hint. Actions still target the current version.
    const matchedFile = files.find(file => file.version !== row.currentVersion) ?? (matchesRow ? undefined : files[0])
    if (matchedFile) result.push({ ...row, matchedFile })
    else if (matchesRow) result.push(row)
  }
  return result
}

export type OutputGroupBy = 'none' | 'project' | 'customer' | 'event'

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
    const key = by === 'project' ? row.projectId : by === 'customer' ? row.customer.trim() : JSON.stringify([row.projectId, row.eventId])
    const label = by === 'project' ? row.projectName : by === 'customer' ? row.customer.trim() || '未填写客户' : `${row.projectName} · ${row.eventName}`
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
