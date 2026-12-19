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
}

export type LinearIssueResult = { externalId: string; identifier: string } & (
  | { status: 'created'; eventId: string }
  | { status: 'skipped' | 'failed'; message: string }
)
export type LinearIssuePage = import('./linear').LinearPage<LinearIssue> & {
  previewId: string
}
