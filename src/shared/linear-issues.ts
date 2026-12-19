import type { Urgency } from './model'

export interface LinearIssue {
  id: string
  identifier: string
  title: string
  projectId: string
  url: string
  description: string | null
  assignee: { id: string; displayName: string } | null
  state: { id: string; name: string; type: string }
  dueDate: string | null
  urgency: Urgency
  updatedAt: string
}

export interface LinearIssuesInput {
  projectId: string
  search: string
  after: string | null
}

export interface LinearIssueFields {
  name: string
  owner: string
  deadline: string
  urgency: import('./model').EventUrgency
}

export function linearIssueFields(issue: LinearIssue): LinearIssueFields {
  return {
    name: issue.title,
    owner: issue.assignee?.displayName ?? '',
    deadline: issue.dueDate ?? '',
    urgency: issue.urgency === 'none' ? 'inherit' : issue.urgency
  }
}

export interface LinearIssueLink {
  externalId: string
  identifier: string
}

export interface LinearIssueDetails {
  issue: LinearIssue
  local: LinearIssueFields
  workspaceId: string
  workspace: string
  syncedAt: string
  localFields: Array<keyof LinearIssueFields>
}

export interface LinearIssueSelection {
  externalId: string
  updatedAt: string
  values: LinearIssueFields
}

export interface LinearIssueImport {
  projectId: string
  previewId: string
  selections: LinearIssueSelection[]
  retry?: boolean
}

export type LinearIssueResult = { externalId: string; identifier: string } & (
  | { status: 'created'; eventId: string }
  | { status: 'skipped' | 'failed'; message: string }
)
export const linearIssueFieldLabels: Record<LinearIssueField, string> = {
  name: '事项名称', owner: '经办人', deadline: '资料截止日期', urgency: '紧急程度'
}

export const issueImportReasons = {
  removed: '已移除，可从「已移除」恢复',
  existing: '已导入当前项目',
  transferred: '已关联其他项目，请核对事项归属',
  failed: '未保存，请检查项目文件夹及工作空间写入权限后重试'
} as const

export type LinearImportRecord = { externalId: string; identifier: string; title: string } & (
  | { status: 'created'; localFields: Array<keyof LinearIssueFields> }
  | { status: 'skipped'; reason: 'removed' | 'existing' | 'transferred' }
  | { status: 'failed' }
)
export interface LinearImportBatch {
  sequence: number
  action: 'import' | 'retry'
  finishedAt: string
  records: LinearImportRecord[]
}
export interface LinearImportPage {
  batches: LinearImportBatch[]
  next: number | null
}
export type LinearIssuePage = import('./linear').LinearPage<LinearIssue> & {
  previewId: string
}

export const issueFields = ['name', 'owner', 'deadline', 'urgency'] as const
export type LinearIssueField = typeof issueFields[number]

export interface LinearIssueUpdate {
  state: 'ready'
  eventId: string
  ticket: string
  previous: LinearIssueDetails
  next: LinearIssue
  blocked: Partial<Record<LinearIssueField, string>>
}
export type LinearIssuePreview = LinearIssueUpdate | import('./linear').LinearMissingSource |
  { state: 'transferred'; project: string | null }
export interface ApplyIssueUpdate { ticket: string; follow: LinearIssueField[] }

export function suggestedIssueFields({ previous, next, blocked }: LinearIssueUpdate) {
  const incoming = linearIssueFields(next)
  return issueFields.filter(key => !blocked[key] && !previous.localFields.includes(key) &&
    (Boolean(incoming[key]) || !previous.local[key]))
}

export function chosenIssueFields({ previous, next }: LinearIssueUpdate, follow: LinearIssueField[]) {
  const incoming = linearIssueFields(next)
  const result = { ...previous.local }
  for (const key of follow) {
    if (key === 'urgency') result.urgency = incoming.urgency
    else result[key] = incoming[key]
  }
  return result
}
