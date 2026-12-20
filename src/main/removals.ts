import type Database from 'better-sqlite3'
import type { RemovedRecord } from '../shared/model'

// One entry records the selected root. Its descendants keep their own identities and history.
export function installRemovalJournal(db: Database.Database) {
  // SQLite requires rebuilding the v8 table to extend the kind CHECK constraint.
  const previous = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='record_removals'").get()
  if (previous) db.exec('ALTER TABLE record_removals RENAME TO record_removals_v8')
  db.exec(`
    CREATE TABLE record_removals (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('project','event','item','output')),
      target_id TEXT NOT NULL, project_id TEXT NOT NULL, event_id TEXT,
      removed_at TEXT NOT NULL, restored_at TEXT
    );
  `)
  if (previous) db.exec(`
    INSERT INTO record_removals SELECT id, kind, target_id, project_id, event_id, removed_at, restored_at
      FROM record_removals_v8 ORDER BY rowid;
    DROP TABLE record_removals_v8;
  `)
  db.exec("CREATE UNIQUE INDEX active_removal ON record_removals(kind, target_id) WHERE restored_at IS NULL")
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
    CREATE TEMP VIEW active_outputs AS
      SELECT o.rowid AS rowid, o.* FROM outputs o JOIN active_items i ON i.id=o.item_id
      WHERE NOT EXISTS (SELECT 1 FROM record_removals r WHERE r.kind='output' AND r.target_id=o.id AND r.restored_at IS NULL);
    CREATE TEMP VIEW active_output_versions AS
      SELECT v.rowid AS rowid, v.* FROM output_versions v JOIN active_outputs o ON o.id=v.output_id;
    CREATE TEMP VIEW removed_output_files AS
      SELECT o.attachment_id FROM record_removals r JOIN outputs o ON o.id=r.target_id
      WHERE r.kind='output' AND r.restored_at IS NULL AND o.attachment_id IS NOT NULL
      UNION
      SELECT v.attachment_id FROM record_removals r JOIN output_versions v ON v.output_id=r.target_id
      WHERE r.kind='output' AND r.restored_at IS NULL AND v.attachment_id IS NOT NULL;
    CREATE TEMP VIEW active_attachments AS
      SELECT a.rowid AS rowid, a.* FROM attachments a JOIN active_items i ON i.id=a.item_id
      WHERE a.id NOT IN (SELECT attachment_id FROM removed_output_files)
        OR EXISTS (SELECT 1 FROM active_outputs o WHERE o.item_id=a.item_id AND o.attachment_id=a.id)
        OR EXISTS (SELECT 1 FROM active_output_versions v WHERE v.attachment_id=a.id);
  `)
}

const scopedTables = new Set(['projects', 'events', 'items', 'document_tasks', 'attachments', 'outputs', 'output_versions'])
export function activeSource(table: string) {
  return scopedTables.has(table) ? `active_${table}` : table
}

export function listRemovedRecords(db: Database.Database) {
  return db.prepare<[], RemovedRecord>(`
    SELECT r.id, r.kind, r.target_id AS targetId, coalesce(o.name, i.name, e.name, p.name) AS name,
      p.id AS projectId, p.name AS projectName, p.folder AS projectFolder, p.customer AS customer,
      e.id AS eventId, e.name AS eventName, e.date AS eventDate, i.template_id AS templateId, r.removed_at AS removedAt,
      i.id AS itemId, i.name AS itemName, o.current_version AS currentVersion, o.file_name AS fileName,
      CASE WHEN r.kind!='project' AND ap.id IS NULL THEN 'project'
           WHEN r.kind IN ('item','output') AND ae.id IS NULL THEN 'event'
           WHEN r.kind='output' AND ai.id IS NULL THEN 'item' END AS blockedBy
    FROM record_removals r JOIN projects p ON p.id=r.project_id
      LEFT JOIN events e ON e.id=r.event_id
      LEFT JOIN outputs o ON r.kind='output' AND o.id=r.target_id
      LEFT JOIN items i ON i.id=CASE WHEN r.kind='item' THEN r.target_id ELSE o.item_id END
      LEFT JOIN active_projects ap ON ap.id=p.id
      LEFT JOIN active_events ae ON ae.id=e.id
      LEFT JOIN active_items ai ON ai.id=i.id
    WHERE r.restored_at IS NULL ORDER BY r.rowid DESC
  `).all()
}
