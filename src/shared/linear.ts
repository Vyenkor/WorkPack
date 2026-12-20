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
  local: LinearProjectFields
  localFields: LinearProjectField[]
}

export function linearProjectFields(project: LinearProject, customer: LinearCustomer | null): LinearProjectFields {
  return {
    name: project.name, owner: project.lead?.displayName ?? '', customer: customer?.name ?? '',
    plannedStart: project.startDateResolution ? '' : project.startDate ?? '',
    targetDate: project.targetDateResolution ? '' : project.targetDate ?? '',
    urgency: project.urgency
  }
}

export const projectFields = ['name', 'owner', 'customer', 'plannedStart', 'targetDate', 'urgency'] as const
export type LinearProjectField = typeof projectFields[number]
export type LinearMissingSource = { state: 'archived' | 'deleted' | 'unavailable' }
export interface LinearProjectUpdate {
  state: 'ready'
  ticket: string
  projectId: string
  previous: LinearProjectDetails
  next: LinearProjectSource
  customerUnavailable: boolean
  blocked: Partial<Record<LinearProjectField, string>>
}
export type LinearProjectPreview = LinearMissingSource | LinearProjectUpdate
export interface ApplyProjectUpdate {
  ticket: string
  customerId?: string
  follow: LinearProjectField[]
}

export function suggestedProjectFields(update: LinearProjectUpdate) {
  const { previous, next, blocked } = update
  const source = linearProjectFields(next.project, next.customer)
  return projectFields.filter(key => {
    if (blocked[key] || previous.localFields.includes(key)) return false
    // Renaming or removing a specific day requires an explicit choice.
    if (key === 'name') return previous.local.name === source.name
    return Boolean(source[key]) || !previous.local[key]
  })
}

export function chosenProjectFields(update: LinearProjectUpdate, follow: LinearProjectField[]): LinearProjectFields {
  const incoming = linearProjectFields(update.next.project, update.next.customer)
  const result = { ...update.previous.local }
  for (const field of follow) {
    if (field === 'urgency') result.urgency = incoming.urgency
    else result[field] = incoming[field]
  }
  return result
}
