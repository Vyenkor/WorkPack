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
