import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkPackService } from '../src/main/service'

let root: string, service: WorkPackService, backup: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-reconcile-'))
  backup = path.join(root, '旧库.sqlite')
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  const projectId = service.saveProject({ name: '签收', customer: '甲', owner: '乙', contact: '', note: '' })
  const eventId = service.createLibraryEvent({ projectId, name: '交付' })
  service.saveItem({ eventId, name: '签收单', note: '' })
  const itemId = service.snapshot().projects[0].events[0].items[0].id
  const outputId = randomUUID()
  for (const version of [1, 2, 3]) {
    const source = path.join(root, `签收单${version}.pdf`)
    const content = `签收单原件 ${version}`
    fs.writeFileSync(source, content)
    service.recordOutput(source, {
      projectId, itemId, outputId, version, imported: true, sha256: createHash('sha256').update(content).digest('hex')
    })
    if (version === 2) service.backupDatabase(backup)
  }
  service.db.exec("UPDATE output_versions SET source='unverified_legacy' WHERE version<3")
})

afterEach(() => {
  vi.restoreAllMocks()
  service.close()
  fs.rmSync(root, { recursive: true, force: true })
})

it('rolls back earlier confirmations on a later failure and closes the read-only backup on both paths', () => {
  const image = fs.readFileSync(backup)
  const close = vi.spyOn(Database.prototype, 'close')
  const versions = () => service.db.prepare('SELECT * FROM output_versions ORDER BY version').all()
  const original = versions()
  service.db.exec(`CREATE TEMP TRIGGER fail_second BEFORE UPDATE ON output_versions
    WHEN EXISTS (SELECT 1 FROM output_versions WHERE version<3 AND source='recorded')
    BEGIN SELECT RAISE(ABORT, 'second confirmation failed'); END`)
  expect(() => service.reconcileOutputHistoryFromBackup(backup)).toThrow('second confirmation failed')
  expect(versions()).toEqual(original)
  expect(service.db.inTransaction).toBe(false)
  service.db.exec('DROP TRIGGER fail_second')
  expect(service.reconcileOutputHistoryFromBackup(backup)).toEqual({
    confirmed: 2, revoked: 0, mismatched: 0, remainingPending: 0
  })
  expect(close.mock.contexts).toHaveLength(2)
  for (const db of close.mock.contexts) expect(db).toMatchObject({ readonly: true, open: false })
  expect(fs.readFileSync(backup).equals(image)).toBe(true)
})

it.each(['manual', 'pre-source'])('trusts the backup current version but not an unproven historical link (%s)', format => {
  const old = new Database(backup)
  try {
    if (format === 'manual') old.exec("UPDATE output_versions SET source='user_confirmed' WHERE version=1")
    else old.exec('ALTER TABLE output_versions DROP COLUMN source')
  } finally { old.close() }
  expect(service.reconcileOutputHistoryFromBackup(backup)).toEqual({
    confirmed: 1, revoked: 0, mismatched: 0, remainingPending: 1
  })
  expect(service.db.prepare('SELECT source FROM output_versions ORDER BY version').pluck().all())
    .toEqual(['unverified_legacy', 'recorded', 'recorded'])
})

it('does not require attachment timestamps to verify the backed-up versions against disk', () => {
  const old = new Database(backup)
  try { old.exec('ALTER TABLE attachments DROP COLUMN created_at') } finally { old.close() }
  expect(service.reconcileOutputHistoryFromBackup(backup)).toEqual({
    confirmed: 2, revoked: 0, mismatched: 0, remainingPending: 0
  })
})
