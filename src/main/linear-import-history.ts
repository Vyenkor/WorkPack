import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { LinearImportBatch, LinearImportPage, LinearImportRecord } from '../shared/linear-issues'
import { linearId, linearLabel } from './linear-projects'
import { linearProjectDetails } from './linear-project-links'

const sequence = z.int().positive()
export const importHistoryRequest = z.object({ projectId: z.uuid(), before: sequence.nullable() }).strict()

const item = z.object({ externalId: linearId, identifier: linearLabel, title: linearLabel }).strict()
const fields = z.array(z.enum(['name', 'owner', 'deadline', 'urgency'])).max(4)
  .refine(keys => new Set(keys).size === keys.length)
const records = z.array(z.discriminatedUnion('status', [
  item.extend({ status: z.literal('created'), localFields: fields }),
  item.extend({ status: z.literal('skipped'), reason: z.enum(['removed', 'existing', 'transferred']) }),
  item.extend({ status: z.literal('failed') })
])).min(1).max(100).refine(items => new Set(items.map(row => row.externalId)).size === items.length)

export function installImportHistory(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS linear_issue_imports (
    sequence INTEGER PRIMARY KEY CHECK(sequence > 0),
    project_id TEXT NOT NULL REFERENCES linear_project_links(project_id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK(action IN ('import', 'retry')),
    finished_at TEXT NOT NULL,
    records_json TEXT NOT NULL CHECK(json_valid(records_json))
  );
  CREATE INDEX IF NOT EXISTS issue_imports_by_project ON linear_issue_imports(project_id, sequence DESC)`)
}

export function saveImportHistory(db: Database.Database, projectId: string, action: LinearImportBatch['action'], rows: LinearImportRecord[]) {
  db.prepare('INSERT INTO linear_issue_imports (project_id, action, finished_at, records_json) VALUES (?, ?, ?, ?)')
    .run(projectId, action, new Date().toISOString(), JSON.stringify(records.parse(rows)))
}

export function parseImportBatch(row: Record<string, unknown>): LinearImportBatch {
  try {
    return {
      sequence: sequence.parse(row.sequence),
      action: z.enum(['import', 'retry']).parse(row.action),
      finishedAt: z.iso.datetime().parse(row.finished_at),
      records: records.parse(JSON.parse(String(row.records_json)))
    }
  } catch { throw new Error('Linear 事项导入记录无效。') }
}

export function importHistory(db: Database.Database, projectId: string, before: number | null): LinearImportPage {
  linearProjectDetails(db, projectId)
  const limit = 5
  const rows = db.prepare<[string, number, number], Record<string, unknown>>(`
    SELECT sequence, action, finished_at, records_json FROM linear_issue_imports
    WHERE project_id=? AND sequence<=? ORDER BY sequence DESC LIMIT ?
  `).all(projectId, before === null ? Number.MAX_SAFE_INTEGER : before - 1, limit + 1)
  const batches = rows.slice(0, limit).map(parseImportBatch)
  return { batches, next: rows.length > limit ? batches[limit - 1].sequence : null }
}
