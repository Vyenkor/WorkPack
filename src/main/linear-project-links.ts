import type Database from 'better-sqlite3'
import { z } from 'zod'
import { urgencyLevels } from '../shared/model'
import { linearProjectFields, projectFields, type LinearProjectField, type LinearProjectDetails, type LinearProjectFields, type LinearProjectLink, type LinearProjectSource } from '../shared/linear'
import { linearId, linearLabel, linearProjectSchema } from './linear-projects'

const selection = {
  workspaceId: linearId, externalId: linearId, updatedAt: z.iso.datetime({ offset: true }), customerId: linearId.nullable()
}
const projectName = z.string().trim().min(1).max(100)
export const projectImportSchema = z.discriminatedUnion('action', [
  z.object({ ...selection, action: z.literal('create'), values: z.object({
    name: projectName, customer: projectName, owner: projectName,
    plannedStart: z.string(), targetDate: z.string(), urgency: z.enum(urgencyLevels)
  }).strict() }).strict(),
  z.object({ ...selection, action: z.literal('link'), localId: z.uuid() }).strict()
])
export const sourceSchema = z.object({
  workspaceId: linearId, workspace: linearLabel,
  project: linearProjectSchema.omit({ priority: true }).extend({ urgency: z.enum(urgencyLevels) }).strict(),
  customer: z.object({ id: linearId, name: linearLabel }).nullable()
}).strict()

export function installLinearProjectLinks(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS linear_project_links (
    project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL, external_id TEXT NOT NULL,
    source_json TEXT NOT NULL CHECK(json_valid(source_json)),
    synced_at TEXT NOT NULL,
    UNIQUE(workspace_id, external_id)
  )`)
}

export function linearProjectLinks(db: Database.Database) {
  const rows = db.prepare<[], LinearProjectLink & { projectId: string }>(`
    SELECT project_id AS projectId, workspace_id AS workspaceId, external_id AS externalId, synced_at AS syncedAt
    FROM linear_project_links
  `).all()
  return new Map(rows.map(({ projectId, ...link }) => [projectId, link]))
}

export function existingLinearProject(db: Database.Database, workspaceId: string, externalId: string) {
  const row = db.prepare<[string, string], { projectId: string; active: string | null }>(`
    SELECT l.project_id AS projectId, p.id AS active FROM linear_project_links l
    LEFT JOIN active_projects p ON p.id=l.project_id WHERE l.workspace_id=? AND l.external_id=?
  `).get(workspaceId, externalId)
  if (row && !row.active) throw new Error('这个 Linear 项目已关联到移除的项目，请先从「已移除」恢复。')
  return row?.projectId
}

export function linkLinearProject(db: Database.Database, projectId: string, source: LinearProjectSource) {
  if (db.prepare('SELECT 1 FROM linear_project_links WHERE project_id=?').get(projectId)) {
    throw new Error('该本地项目已关联其他 Linear 项目。')
  }
  const approved = sourceSchema.parse(source)
  db.prepare(`INSERT INTO linear_project_links (project_id, workspace_id, external_id, source_json, synced_at)
    VALUES (?, ?, ?, ?, ?)`).run(projectId, approved.workspaceId, approved.project.id, JSON.stringify(approved), new Date().toISOString())
}

export function parseProjectLink(row: Record<string, unknown>): LinearProjectSource {
  try {
    const source = sourceSchema.parse(JSON.parse(String(row.source_json)))
    if (source.workspaceId === row.workspace_id && source.project.id === row.external_id &&
      z.iso.datetime().safeParse(row.synced_at).success) return source
  } catch { /* A bad source row must never be treated as an approval to link another project. */ }
  throw new Error('Linear 项目关联记录无效。')
}

export function linearProjectDetails(db: Database.Database, projectId: string): LinearProjectDetails {
  const row = db.prepare<[string], LinearProjectFields & { source_json: string; workspace_id: string; external_id: string; synced_at: string }>(`
    SELECT l.*, p.name, p.owner, p.customer, p.planned_start AS plannedStart, p.target_date AS targetDate, p.urgency
    FROM linear_project_links l JOIN active_projects p ON p.id=l.project_id WHERE l.project_id=?
  `).get(projectId)
  if (!row) throw new Error('没有找到这个项目的 Linear 关联。')
  const source = parseProjectLink(row)
  const original = linearProjectFields(source.project, source.customer)
  const local: LinearProjectFields = {
    name: row.name, customer: row.customer, owner: row.owner,
    plannedStart: row.plannedStart, targetDate: row.targetDate, urgency: row.urgency
  }
  const pinned = db.prepare<[string], { field: LinearProjectField }>(
    'SELECT field FROM linear_project_overrides WHERE project_id=?'
  ).all(projectId).map(item => item.field)
  const localFields = projectFields.filter(field => pinned.includes(field) || original[field] !== local[field])
  return { ...source, local, localFields, syncedAt: row.synced_at }
}

export function installProjectOverrides(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS linear_project_overrides (
    project_id TEXT NOT NULL REFERENCES linear_project_links(project_id) ON DELETE CASCADE,
    field TEXT NOT NULL CHECK(field IN ('name','owner','customer','plannedStart','targetDate','urgency')),
    PRIMARY KEY(project_id, field)
  )`)
}

// A local edit stays local even if a later source value happens to match it.
export function markEditedProjectFields(db: Database.Database, projectId: string, previous: LinearProjectFields) {
  const current = db.prepare<[string], LinearProjectFields>(`
    SELECT p.name, p.customer, p.owner, p.planned_start AS plannedStart,
      p.target_date AS targetDate, p.urgency
    FROM projects p JOIN linear_project_links l ON l.project_id=p.id WHERE p.id=?
  `).get(projectId)
  if (!current) return
  const insert = db.prepare('INSERT OR IGNORE INTO linear_project_overrides(project_id,field) VALUES (?,?)')
  for (const field of projectFields) if (previous[field] !== current[field]) insert.run(projectId, field)
}
