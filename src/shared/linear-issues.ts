import type { EventUrgency } from './model'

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
  urgency: EventUrgency
  updatedAt: string
}

export interface LinearIssuesInput {
  projectId: string
  search: string
  after: string | null
}
