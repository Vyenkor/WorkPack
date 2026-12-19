import type Database from 'better-sqlite3'
import { z } from 'zod'
import { urgencyLevels } from '../shared/model'
import { linearIssueFields, type LinearIssue, type LinearIssueDetails, type LinearIssueFields,
  type LinearIssueLink, type LinearIssueResult } from '../shared/linear-issues'
import { issueSchema } from './linear-issues'
import { linearId } from './linear-projects'
import { linearProjectDetails } from './linear-project-links'

const localFields = z.object({
  name: z.string().trim().min(1).max(100),
  owner: z.string().trim().max(100),
  deadline: z.iso.date().refine(value => !value.startsWith('0000')).or(z.literal('')),
  urgency: z.enum(['inherit', ...urgencyLevels])
}).strict()
const selection = z.object({
  externalId: linearId,
  updatedAt: issueSchema.shape.updatedAt,
  values: localFields
}).strict()
export const issueImportSchema = z.object({
  projectId: z.uuid(), previewId: z.uuid(),
  selections: z.array(selection).min(1).max(100)
    .refine(rows => new Set(rows.map(row => row.externalId)).size === rows.length)
}).strict()

export const savedIssue = issueSchema.omit({ project: true, priority: true, archivedAt: true, trashed: true })
  .extend({ projectId: linearId, urgency: z.enum(urgencyLevels) }).strict()
const overrides = z.array(localFields.keyof()).max(4).refine(fields => new Set(fields).size === fields.length)
type ImportedIssue = { issue: LinearIssue; values: LinearIssueFields }

export function installLinearIssueLinks(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS linear_issue_links (
    event_id TEXT PRIMARY KEY NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL, external_id TEXT NOT NULL, external_project TEXT NOT NULL,
    identifier TEXT NOT NULL,
    source_json TEXT NOT NULL CHECK(json_valid(source_json)),
    overrides_json TEXT NOT NULL CHECK(json_valid(overrides_json)),
    synced_at TEXT NOT NULL,
    UNIQUE(workspace_id, external_id)
  )`)
}

export function linearIssueLinks(db: Database.Database) {
  const links = db.prepare<[], LinearIssueLink & { eventId: string }>(`
    SELECT event_id AS eventId, external_id AS externalId, identifier FROM linear_issue_links
  `).all()
  return new Map(links.map(({ eventId, ...link }) => [eventId, link]))
}

export function parseIssueLink(row: Record<string, unknown>) {
  try {
    const issue = savedIssue.parse(JSON.parse(String(row.source_json)))
    const fields = overrides.parse(JSON.parse(String(row.overrides_json)))
    if (issue.id === row.external_id && issue.identifier === row.identifier && issue.projectId === row.external_project &&
        linearId.safeParse(row.workspace_id).success && z.iso.datetime().safeParse(row.synced_at).success) {
      return { issue, fields }
    }
  } catch { /* Do not report source contents from a malformed backup. */ }
  throw new Error('Linear 事项关联记录无效。')
}

export function verifyIssueProjects(db: Database.Database) {
  if (db.prepare(`SELECT 1 FROM linear_issue_links i
    JOIN events e ON e.id=i.event_id
    LEFT JOIN linear_project_links p ON p.project_id=e.project_id
    WHERE p.project_id IS NULL OR p.workspace_id<>i.workspace_id OR p.external_id<>i.external_project LIMIT 1`).get()) {
    throw new Error('Linear 事项与所属项目的关联不一致。')
  }
}

function customFields(issue: LinearIssue, local: LinearIssueFields) {
  const original = linearIssueFields(issue)
  return (Object.keys(original) as Array<keyof LinearIssueFields>).filter(key => original[key] !== local[key])
}

export function markEditedIssueFields(db: Database.Database, eventId: string, previous: LinearIssueFields) {
  const current = db.prepare<[string], LinearIssueFields & { overrides_json: string }>(`
    SELECT e.name, e.owner, e.deadline, e.urgency, i.overrides_json FROM events e
    JOIN linear_issue_links i ON i.event_id=e.id WHERE e.id=?
  `).get(eventId)
  if (!current) return
  const pinned = new Set(overrides.parse(JSON.parse(current.overrides_json)))
  const count = pinned.size
  for (const key of localFields.keyof().options) {
    if (current[key] !== previous[key]) pinned.add(key)
  }
  if (pinned.size !== count) db.prepare('UPDATE linear_issue_links SET overrides_json=? WHERE event_id=?')
    .run(JSON.stringify([...pinned]), eventId)
}

export function linearIssueDetails(db: Database.Database, eventId: string): LinearIssueDetails {
  const row = db.prepare<[string], Record<string, unknown> & LinearIssueFields & { project_id: string; synced_at: string; workspace_id: string }>(`
    SELECT i.*, e.project_id, e.name, e.owner, e.deadline, e.urgency FROM linear_issue_links i
    JOIN active_events e ON e.id=i.event_id WHERE i.event_id=?
  `).get(eventId)
  if (!row) throw new Error('没有找到这个事项的 Linear 关联。')
  const project = linearProjectDetails(db, row.project_id)
  const { issue, fields } = parseIssueLink(row)
  if (row.workspace_id !== project.workspaceId || issue.projectId !== project.project.id) {
    throw new Error('Linear 事项与所属项目的关联不一致。')
  }
  return {
    issue, workspaceId: project.workspaceId, workspace: project.workspace, syncedAt: row.synced_at,
    local: { name: row.name, owner: row.owner, deadline: row.deadline, urgency: row.urgency },
    localFields: [...new Set([...fields, ...customFields(issue, row)])]
  }
}

export function importLinearIssues(db: Database.Database, projectId: string,
  source: { workspaceId: string; rows: ImportedIssue[] },
  create: (values: LinearIssueFields) => string): LinearIssueResult[] {
  const project = linearProjectDetails(db, projectId)
  if (source.workspaceId !== project.workspaceId || source.rows.some(row => row.issue.projectId !== project.project.id)) {
    throw new Error('Linear 事项与当前项目不匹配，请重新读取。')
  }
  const find = db.prepare<[string, string], { project_id: string | null }>(`
    SELECT e.project_id FROM linear_issue_links i LEFT JOIN active_events e ON e.id=i.event_id
    WHERE i.workspace_id=? AND i.external_id=?
  `)
  const insert = db.prepare(`INSERT INTO linear_issue_links
    (event_id, workspace_id, external_id, external_project, identifier, source_json, overrides_json, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  const save = db.transaction(({ issue, values }: ImportedIssue): LinearIssueResult => {
    const key = { externalId: issue.id, identifier: issue.identifier }
    const existing = find.get(source.workspaceId, issue.id)
    if (existing) {
      const message = !existing.project_id ? '已移除，可从「已移除」恢复' :
        existing.project_id === projectId ? '已导入当前项目' : '已关联其他项目，请核对事项归属'
      return { ...key, status: 'skipped', message }
    }
    const approved = savedIssue.parse(issue)
    const local = localFields.parse(values)
    const eventId = create(local)
    insert.run(eventId, source.workspaceId, issue.id, issue.projectId, issue.identifier,
      JSON.stringify(approved), JSON.stringify(customFields(issue, local)), new Date().toISOString())
    return { ...key, status: 'created', eventId }
  })

  return source.rows.map(row => {
    try { return save(row) }
    catch {
      return { externalId: row.issue.id, identifier: row.issue.identifier, status: 'failed',
        message: '未保存，请检查项目文件夹及工作空间写入权限后重试' }
    }
  })
}
