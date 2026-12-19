import type { OutputVersion, Project, ProjectOutput } from '../../shared/model'

export function canDeleteOutputVersion(output: ProjectOutput, version: OutputVersion | undefined) {
  if (version && version.status !== 'confirmed') return false
  if (version && version.version !== output.currentVersion) return true
  if (output.pendingVersions.length) return false
  const previous = output.versions.filter(v =>
    v.version < output.currentVersion && v.status !== 'missing' && v.status !== 'deleted'
  ).at(-1)
  return previous?.status !== 'unverified'
}

export interface OutputLibraryRow {
  id: string
  name: string
  projectId: string
  projectName: string
  customer: string
  eventId: string
  eventName: string
  currentVersion: number
  currentVersionLabel?: string
  canDelete?: boolean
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
  projectId: string
  customer: string
  eventId: string
}

export function defaultOutputLibraryFilters(): OutputLibraryFilters {
  return { projectId: '', customer: '', eventId: '' }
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

export function filterOutputLibrary(rows: readonly OutputLibraryRow[], filters: OutputLibraryFilters) {
  return rows.filter(row => matchesScope(row, filters) && (!filters.eventId || row.eventId === filters.eventId))
}
export type OutputGroupBy = 'none' | 'project' | 'customer' | 'event'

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
  const labelCounts = new Map<string, number>()
  for (const group of result) labelCounts.set(group.label, (labelCounts.get(group.label) ?? 0) + 1)
  for (const group of result) {
    if ((labelCounts.get(group.label) ?? 0) > 1) {
      const first = group.rows[0]
      if (by === 'customer') {
        group.label = first.customer.trim() ? `客户：${first.customer.trim()}` : '未设置客户'
        continue
      }
      const identifier = by === 'project' ? first.projectId : first.eventId
      group.label += ` · ${identifier}`
    }
  }
  return result
}
