import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import type { BackupReconcileResult } from '../shared/model'
import type { ListedOutput, OutputRow, VersionRow, WorkspaceTables } from './workspace-rows'

type Attachment = WorkspaceTables['attachments']
type BackupAttachment = { id: string; created_at?: string }
type BackupOutput = Pick<OutputRow, 'id' | 'attachment_id' | 'current_version' | 'file_name' | 'path' | 'sha256' | 'created_at' | 'updated_at'>
type BackupVersion = Pick<VersionRow, 'output_id' | 'version' | 'attachment_id' | 'file_name' | 'path' | 'sha256' | 'created_at'> & { source?: string }
type Fact = Pick<BackupVersion, 'attachment_id' | 'file_name' | 'path' | 'sha256' | 'created_at'>
type Candidate = Pick<Fact, 'attachment_id' | 'file_name' | 'path'> & { digest: string | null }

interface LiveRecords {
  outputs: ListedOutput[]
  attachments: ReadonlyMap<string, Attachment>
  byItem: ReadonlyMap<string, readonly Attachment[]>
}

interface Workspace {
  projectFolders(): ReadonlyMap<string, string>
  liveRecords(): LiveRecords
  digest(folder: string | undefined, relativePath: string): string | null
  remainingPending(): number
}

export function isManualHistoricalSource(source: unknown): boolean {
  return source === 'unverified_legacy' || source === 'user_confirmed' || source === 'missing_confirmed'
}

function readBackup(db: Database.Database) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
  if (!hasTable.get('outputs')) throw new Error('备份缺少产出记录。请选择包含产出记录的 WorkPack 备份。')
  const outputs = new Map<string, BackupOutput>()
  const owners = new Map<string, BackupOutput>()
  const facts = new Map<string, Map<number, Fact>>()
  const add = (id: string, version: number, fact: Fact, created = fact.created_at) => {
    let versions = facts.get(id)
    if (!versions) { versions = new Map(); facts.set(id, versions) }
    versions.set(Number(version) || 1, {
      attachment_id: fact.attachment_id ?? null, file_name: fact.file_name, path: fact.path, sha256: fact.sha256, created_at: created
    })
  }
  for (const row of db.prepare<[], BackupOutput>('SELECT * FROM outputs').all()) {
    outputs.set(row.id, row)
    if (row.attachment_id) owners.set(row.attachment_id, row)
    add(row.id, row.current_version, row, row.updated_at || row.created_at)
  }
  if (hasTable.get('output_versions')) {
    const columns = db.prepare<[], { name: string }>('PRAGMA table_info(output_versions)').all()
    const hasSource = columns.some(column => column.name === 'source')
    for (const row of db.prepare<[], BackupVersion>('SELECT * FROM output_versions').all()) {
      const output = outputs.get(row.output_id)
      // Before the source column was introduced, only the then-current version was authoritative.
      const reliable = hasSource
        ? row.source === 'recorded' || row.source === 'migrated_current'
        : output && Number(row.version) === Number(output.current_version)
      if (reliable) add(row.output_id, row.version, row)
    }
  }
  const attachments = new Map<string, BackupAttachment>()
  if (hasTable.get('attachments')) {
    for (const row of db.prepare<[], BackupAttachment>('SELECT * FROM attachments').all()) {
      attachments.set(row.id, row)
    }
  }
  return { outputs, owners, facts, attachments }
}

type Backup = ReturnType<typeof readBackup>

function refutedByBackup(backup: Backup, row: VersionRow) {
  if (!row.attachment_id) return false
  const owner = backup.owners.get(row.attachment_id)
  if (owner && owner.id !== row.output_id) return true
  const output = backup.outputs.get(row.output_id)
  if (!output) return false
  const current = Number(output.current_version) || 1
  const version = Number(row.version) || 1
  const attachment = backup.attachments.get(row.attachment_id)
  if (current === version && output.attachment_id && output.attachment_id !== row.attachment_id) return true
  if (!attachment) return false
  return current < version || (attachment.created_at !== undefined && attachment.created_at < output.created_at)
}

function sameLocation(row: VersionRow, file: Candidate) {
  return row.attachment_id === file.attachment_id && row.path === file.path
}

// One instance per transaction. Every decision sees the preceding writes, including released attachments.
class Reconciliation {
  private readonly finals: Set<string | null>
  private readonly protectedFinals = new Set<string>()
  private confirmed = 0
  private revoked = 0
  private mismatched = 0

  constructor(
    private readonly db: Database.Database,
    private readonly records: LiveRecords,
    private readonly digest: Workspace['digest']
  ) {
    this.finals = new Set(records.outputs.map(output => output.final_version_id).filter(Boolean))
  }

  private protectedFinal(id: string) {
    if (!this.finals.has(id)) return false
    this.protectedFinals.add(id)
    return true
  }

  private candidate(output: ListedOutput, version: number, folder: string | undefined, fact: Fact, expected: string): Candidate | undefined {
    const attachment = fact.attachment_id ? this.records.attachments.get(fact.attachment_id) : undefined
    // Never cross an item or removal boundary, even if another file has the right digest.
    if (attachment && attachment.item_id !== output.item_id) return
    if (!attachment && fact.attachment_id && this.db.prepare('SELECT 1 FROM attachments WHERE id=?').get(fact.attachment_id)) return
    const path = attachment ? String(attachment.path) : String(fact.path || '')
    const original = {
      attachment_id: attachment?.id ?? null, path, file_name: attachment ? String(attachment.name) : String(fact.file_name || ''),
      digest: this.digest(folder, path)
    }
    if (!expected || original.digest === expected || !folder) return original

    const alternative = this.unclaimedCopy(output, version, folder, expected)
    if (alternative) return alternative
    if (fact.path && fact.path !== path && this.digest(folder, fact.path) === expected) {
      return { attachment_id: null, path: fact.path, file_name: fact.file_name, digest: expected }
    }
    return original
  }

  // A legacy relocation can leave the original bytes in a different, unclaimed copy.
  private unclaimedCopy(output: ListedOutput, version: number, folder: string, expected: string): Candidate | undefined {
    for (const other of this.records.byItem.get(output.item_id) ?? []) {
      const claimed = this.db.prepare('SELECT id FROM output_versions WHERE attachment_id=? AND NOT (output_id=? AND version=?) LIMIT 1')
        .get(other.id, output.id, version) ?? this.db.prepare('SELECT id FROM outputs WHERE attachment_id=? LIMIT 1').get(other.id)
      if (!claimed && this.digest(folder, other.path) === expected) {
        return { attachment_id: other.id, path: other.path, file_name: other.name, digest: expected }
      }
    }
  }

  private revoke(id: string) {
    this.db.prepare('DELETE FROM output_versions WHERE id=?').run(id)
    this.revoked++
  }

  private insert(outputId: string, version: number, file: Candidate, created: string, source: 'recorded' | 'unverified_legacy') {
    this.db.prepare(`INSERT INTO output_versions
      (id, output_id, version, attachment_id, file_name, path, sha256, created_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), outputId, version, file.attachment_id, file.file_name, file.path, file.digest, created, source)
  }

  private mismatch(outputId: string, version: number, file: Candidate, created: string, existing?: VersionRow) {
    this.mismatched++
    if (existing && sameLocation(existing, file)) {
      if (existing.source !== 'unverified_legacy' || (file.digest && existing.sha256 !== file.digest)) {
        this.db.prepare("UPDATE output_versions SET sha256=?, source='unverified_legacy' WHERE id=?")
          .run(file.digest || existing.sha256, existing.id)
        if (existing.source !== 'unverified_legacy') this.revoked++
      }
      return
    }
    if (existing) this.revoke(existing.id)
    if (file.attachment_id && file.digest &&
      !this.db.prepare('SELECT id FROM output_versions WHERE attachment_id=? LIMIT 1').get(file.attachment_id)) {
      this.insert(outputId, version, file, created, 'unverified_legacy')
    }
  }

  private releaseManualClaims(attachmentId: string, outputId: string, version: number) {
    const conflicts = this.db.prepare<[string, string, number], Pick<VersionRow, 'id' | 'source'>>(
      'SELECT id, source FROM active_output_versions WHERE attachment_id=? AND NOT (output_id=? AND version=?)'
    ).all(attachmentId, outputId, version)
    for (const conflict of conflicts) {
      if (!this.protectedFinal(conflict.id) && isManualHistoricalSource(conflict.source)) this.revoke(conflict.id)
    }
    // Only visible manual links may be removed. Any remaining claim, including a hidden one, blocks reuse.
    return !this.db.prepare('SELECT id FROM output_versions WHERE attachment_id=? AND NOT (output_id=? AND version=?) LIMIT 1')
      .get(attachmentId, outputId, version)
  }

  private apply(output: ListedOutput, version: number, folder: string | undefined, fact: Fact) {
    const existing = this.db.prepare<[string, number], VersionRow>('SELECT * FROM output_versions WHERE output_id=? AND version=?')
      .get(output.id, version)
    if (existing && (!isManualHistoricalSource(existing.source) || this.protectedFinal(existing.id))) return
    const expected = String(fact.sha256 || '').trim()
    const file = this.candidate(output, version, folder, fact, expected)
    if (!file) return
    if (!expected || file.digest !== expected) return this.mismatch(output.id, version, file, fact.created_at, existing)
    if (file.attachment_id && !this.releaseManualClaims(file.attachment_id, output.id, version)) return
    if (existing && sameLocation(existing, file)) {
      this.db.prepare("UPDATE output_versions SET file_name=?, path=?, sha256=?, source='recorded' WHERE id=?")
        .run(file.file_name, file.path, expected, existing.id)
      if (existing.source === 'unverified_legacy') this.confirmed++
      return
    }
    if (existing) this.revoke(existing.id)
    this.insert(output.id, version, file, fact.created_at, 'recorded')
    this.confirmed++
  }

  run(backup: Backup, folders: ReadonlyMap<string, string>) {
    for (const output of this.records.outputs) {
      const current = Number(output.current_version) || 1
      const folder = folders.get(output.project_id)
      for (const [version, fact] of backup.facts.get(output.id) ?? []) {
        if (version >= 1 && version < current) this.apply(output, version, folder, fact)
      }
      const remaining = this.db.prepare<[string, number], VersionRow>(
        "SELECT * FROM output_versions WHERE output_id=? AND version < ? AND source IN ('unverified_legacy', 'user_confirmed')"
      ).all(output.id, current)
      for (const row of remaining) {
        if (refutedByBackup(backup, row) && !this.protectedFinal(row.id)) this.revoke(row.id)
      }
    }
    return {
      confirmed: this.confirmed, revoked: this.revoked, mismatched: this.mismatched,
      ...(this.protectedFinals.size ? { protectedFinals: this.protectedFinals.size } : {})
    }
  }
}

export function reconcileOutputBackup(db: Database.Database, file: string, workspace: Workspace): BackupReconcileResult {
  let backup: Database.Database
  try {
    backup = new Database(file, { readonly: true, fileMustExist: true })
  } catch (cause) {
    throw new Error('无法读取备份。请选择 WorkPack 的 SQLite 备份。', { cause })
  }
  try {
    const facts = readBackup(backup)
    const folders = workspace.projectFolders()
    const changes = db.transaction(() => new Reconciliation(db, workspace.liveRecords(), workspace.digest).run(facts, folders))()
    return { ...changes, remainingPending: workspace.remainingPending() }
  } finally {
    backup.close()
  }
}
