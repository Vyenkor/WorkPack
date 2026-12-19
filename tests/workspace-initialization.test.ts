import { afterEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { currentSchemaVersion, libraryDatabaseFile, WorkPackService } from '../src/main/service'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }) })

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-init-'))
  roots.push(root)
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const service = new WorkPackService(root, undefined, { projectRoot: projects })
  try {
    service.saveLibraryFile({ name: '交付清单', purpose: '' })
    const templateId = service.snapshot().templates[0].id
    const projectId = service.saveProject({ name: '项目', customer: '客户', owner: '负责人', contact: '', note: '' })
    service.createLibraryEvent({ projectId, name: '验收', templateIds: [templateId], date: '2026-12-20' })
    const itemId = service.snapshot().projects[0].events[0].items[0].id
    return { root, projects, projectId, itemId }
  } finally { service.close() }
}

describe('workspace initialization', () => {
  it('rolls back schema changes and closes the connection so an interrupted migration can be retried', () => {
    const { root, projects, projectId, itemId } = fixture()
    const database = path.join(root, libraryDatabaseFile)
    const old = new Database(database)
    try {
      old.exec(`
        ALTER TABLE projects DROP COLUMN urgency;
        ALTER TABLE events DROP COLUMN urgency;
        ALTER TABLE items DROP COLUMN template_id;
        CREATE TABLE record_removals_v8 (sentinel TEXT);
        PRAGMA user_version=4;
      `)
    } finally { old.close() }

    expect(() => new WorkPackService(root, undefined, { projectRoot: projects })).toThrow()
    const check = new Database(database, { fileMustExist: true })
    try {
      expect(check.pragma('user_version', { simple: true })).toBe(4)
      for (const [table, column] of [['projects', 'urgency'], ['events', 'urgency'], ['items', 'template_id']]) {
        expect(check.prepare(`SELECT name FROM pragma_table_info(?) WHERE name=?`).get(table, column)).toBeUndefined()
      }
      check.exec('DROP TABLE record_removals_v8')
    } finally { check.close() }

    const reopened = new WorkPackService(root, undefined, { projectRoot: projects })
    try {
      expect(reopened.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
      expect(reopened.db.pragma('journal_mode', { simple: true })).toBe('wal')
      expect(reopened.snapshot().projects[0]).toMatchObject({ id: projectId })
      expect(reopened.snapshot().projects[0].events[0].items[0]).toMatchObject({ id: itemId })
    } finally { reopened.close() }
  })

  it('reopens a v8 journal with its removal history intact', () => {
    const { root, projects, projectId, itemId } = fixture()
    const removalId = randomUUID()
    const old = new Database(path.join(root, libraryDatabaseFile))
    try {
      const event = old.prepare('SELECT event_id FROM items WHERE id=?').get(itemId) as { event_id: string }
      old.exec(`
        DROP TABLE record_removals;
        CREATE TABLE record_removals (
          id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('project','event','item')),
          target_id TEXT NOT NULL, project_id TEXT NOT NULL, event_id TEXT,
          removed_at TEXT NOT NULL, restored_at TEXT
        );
        CREATE UNIQUE INDEX active_removal ON record_removals(kind, target_id) WHERE restored_at IS NULL;
        PRAGMA user_version=8;
      `)
      old.prepare('INSERT INTO record_removals VALUES (?, ?, ?, ?, ?, ?, NULL)')
        .run(removalId, 'item', itemId, projectId, event.event_id, '2026-12-20T00:00:00.000Z')
    } finally { old.close() }
    const reopened = new WorkPackService(root, undefined, { projectRoot: projects })
    try {
      expect(reopened.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
      expect(reopened.snapshot().removed?.[0]).toMatchObject({ id: removalId, targetId: itemId })
      expect(reopened.snapshot().projects[0].events[0].items).toHaveLength(0)
      reopened.restoreRecord(removalId)
      expect(reopened.snapshot().projects[0].events[0].items[0].id).toBe(itemId)
    } finally { reopened.close() }
  })
})
