import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  chosenIssueFields, issueFields, type LinearIssue, type LinearIssueDetails, type LinearIssueField, type LinearIssueUpdate
} from '../shared/linear-issues'
import { savedIssue } from './linear-issue-links'
import type { WorkPackService } from './service'

export const issueUpdateChoice = z.object({
  ticket: z.uuid(),
  follow: z.array(z.enum(issueFields)).max(issueFields.length).refine(keys => new Set(keys).size === keys.length)
}).strict()

export function issueUpdatePreview(eventId: string, previous: LinearIssueDetails, next: LinearIssue): LinearIssueUpdate {
  const blocked: LinearIssueUpdate['blocked'] = {}
  if (next.title.length > 100) blocked.name = '来源名称超过 100 个字符'
  if (next.assignee && next.assignee.displayName.length > 100) blocked.owner = '来源经办人超过 100 个字符'
  if (next.dueDate?.startsWith('0000')) blocked.deadline = '日期超出可用范围'
  return { state: 'ready', ticket: randomUUID(), eventId, previous, next, blocked }
}

/** Only the four shared fields are writable. Business dates and the entire file tree stay local. */
export function applyIssueUpdate(service: WorkPackService, draft: LinearIssueUpdate, follow: LinearIssueField[]) {
  const { eventId, previous, blocked } = draft
  const next = savedIssue.parse(draft.next)
  const { db } = service
  return db.transaction(() => {
    const current = service.linearIssueSource(eventId)
    if (!isDeepStrictEqual(current, previous) || next.id !== current.issue.id || next.projectId !== current.issue.projectId) {
      throw new Error('事项或来源已变化，请重新预览。')
    }
    for (const field of follow) if (blocked[field]) throw new Error(blocked[field])
    const values = chosenIssueFields(draft, follow)
    const kept = issueFields.filter(key => !follow.includes(key))
    const updated = follow.filter(key => values[key] !== current.local[key])
    if (updated.length) {
      db.prepare('UPDATE events SET name=?, owner=?, deadline=?, urgency=? WHERE id=?')
        .run(values.name, values.owner, values.deadline, values.urgency, eventId)
    }
    db.prepare(`UPDATE linear_issue_links SET identifier=?, source_json=?, overrides_json=?, synced_at=?
      WHERE event_id=?`).run(next.identifier, JSON.stringify(next), JSON.stringify(kept), new Date().toISOString(), eventId)
    return { updated, kept }
  })()
}
