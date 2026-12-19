export interface LinearIdentity {
  workspaceId: string
  workspace: string
  accountId: string
  account: string
}

export type LinearStatus =
  | { state: 'idle'; canRemember: boolean }
  | { state: 'unreadable' }
  | { state: 'connected'; identity: LinearIdentity; remembered: boolean }

export type LinearDateResolution = 'month' | 'quarter' | 'halfYear' | 'year' | null
export interface LinearProject {
  id: string
  name: string
  url: string
  description: string
  lead: { id: string; displayName: string } | null
  startDate: string | null
  startDateResolution: LinearDateResolution
  targetDate: string | null
  targetDateResolution: LinearDateResolution
  urgency: import('./model').Urgency
  status: { id: string; name: string; type: string }
  updatedAt: string
}
export interface LinearCustomer { id: string; name: string }
export interface LinearPage<T> { items: T[]; next: string | null }
export interface LinearProjectsInput { search: string; after: string | null }
export interface LinearCustomersInput { projectId: string; after: string | null }

export function linearDateLabel(value: string | null, resolution: LinearDateResolution) {
  if (!value) return '未设置'
  const [year, month, day] = value.split('-').map(Number)
  if (resolution === 'year') return `${year}年`
  if (resolution === 'halfYear') return `${year}年${month <= 6 ? '上' : '下'}半年`
  if (resolution === 'quarter') return `${year}年第${Math.ceil(month / 3)}季度`
  if (resolution === 'month') return `${year}年${month}月`
  return `${year}年${month}月${day}日`
}

export type LinearProjectFields = Pick<import('./model').ProjectInput, 'name' | 'customer' | 'owner'> & {
  plannedStart: string
  targetDate: string
  urgency: import('./model').Urgency
}
export interface ProjectSelection {
  workspaceId: string
  externalId: string
  updatedAt: string
  customerId: string | null
}
export type LinearProjectImport = ProjectSelection & (
  | { action: 'create'; values: LinearProjectFields }
  | { action: 'link'; localId: string }
)
export interface LinearProjectSource {
  workspaceId: string
  workspace: string
  project: LinearProject
  customer: LinearCustomer | null
}
export interface LinearProjectLink {
  workspaceId: string
  externalId: string
  syncedAt: string
}
export interface LinearProjectDetails extends LinearProjectSource {
  syncedAt: string
  localFields: Array<keyof LinearProjectFields>
}

export function linearProjectFields(project: LinearProject, customer: LinearCustomer | null): LinearProjectFields {
  return {
    name: project.name, owner: project.lead?.displayName ?? '', customer: customer?.name ?? '',
    plannedStart: project.startDateResolution ? '' : project.startDate ?? '',
    targetDate: project.targetDateResolution ? '' : project.targetDate ?? '',
    urgency: project.urgency
  }
}
