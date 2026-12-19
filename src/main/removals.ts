import type Database from 'better-sqlite3'
import type { RemovedRecord } from '../shared/model'

// One journal entry represents the selected root. Its children keep their original IDs,
// paths and version history. An earlier removal under the same root stays independent.
export function installRemovalJournal(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS record_removals (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('project','event','item')),
      target_id TEXT NOT NULL, project_id TEXT NOT NULL, event_id TEXT,
      removed_at TEXT NOT NULL, restored_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active_removal ON record_removals(kind, target_id) WHERE restored_at IS NULL;
  `)
}

// Apply the same visibility rule to lists and individual lookups from an older window.
// Storage reservations and folder moves still read the underlying tables, including hidden rows.
export function installVisibilityViews(db: Database.Database) {
  db.exec(`
    CREATE TEMP VIEW active_projects AS
      SELECT p.rowid AS rowid, p.* FROM projects p
      WHERE NOT EXISTS (SELECT 1 FROM record_removals r WHERE r.kind='project' AND r.target_id=p.id AND r.restored_at IS NULL);
    CREATE TEMP VIEW active_events AS
      SELECT e.rowid AS rowid, e.* FROM events e JOIN active_projects p ON e.project_id=p.id
      WHERE NOT EXISTS (SELECT 1 FROM record_removals r WHERE r.kind='event' AND r.target_id=e.id AND r.restored_at IS NULL);
    CREATE TEMP VIEW active_items AS
      SELECT i.rowid AS rowid, i.* FROM items i JOIN active_events e ON i.event_id=e.id
      WHERE NOT EXISTS (SELECT 1 FROM record_removals r WHERE r.kind='item' AND r.target_id=i.id AND r.restored_at IS NULL);
    CREATE TEMP VIEW active_document_tasks AS
      SELECT t.rowid AS rowid, t.* FROM document_tasks t JOIN active_items i ON i.id=t.item_id;
    CREATE TEMP VIEW active_attachments AS
      SELECT a.rowid AS rowid, a.* FROM attachments a JOIN active_items i ON i.id=a.item_id;
    CREATE TEMP VIEW active_outputs AS
      SELECT o.rowid AS rowid, o.* FROM outputs o JOIN active_items i ON i.id=o.item_id;
    CREATE TEMP VIEW active_output_versions AS
      SELECT v.rowid AS rowid, v.* FROM output_versions v JOIN active_outputs o ON o.id=v.output_id;
  `)
}

const scopedTables = new Set(['projects', 'events', 'items', 'document_tasks', 'attachments', 'outputs', 'output_versions'])
export function activeSource(table: string) {
  return scopedTables.has(table) ? `active_${table}` : table
}

export function listRemovedRecords(db: Database.Database) {
  return db.prepare<[], RemovedRecord>(`
    SELECT r.id, r.kind, r.target_id AS targetId, coalesce(i.name, e.name, p.name) AS name,
      p.id AS projectId, p.name AS projectName, p.folder AS projectFolder, p.customer AS customer,
      e.id AS eventId, e.name AS eventName, e.date AS eventDate, i.template_id AS templateId, r.removed_at AS removedAt,
      CASE WHEN r.kind!='project' AND ap.id IS NULL THEN 'project'
           WHEN r.kind='item' AND ae.id IS NULL THEN 'event' END AS blockedBy
    FROM record_removals r JOIN projects p ON p.id=r.project_id
      LEFT JOIN events e ON e.id=r.event_id
      LEFT JOIN items i ON r.kind='item' AND i.id=r.target_id
      LEFT JOIN active_projects ap ON ap.id=p.id
      LEFT JOIN active_events ae ON ae.id=e.id
    WHERE r.restored_at IS NULL ORDER BY r.rowid DESC
  `).all()
}
