import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { ProjectFolder, WorkspaceTables } from './workspace-rows'

export type DeletionProof = { sha256: string; files: ReadonlyMap<string, string> }
type Phase = 'restore-deleted-file' | 'cleanup-deleted-file'
type Payload = Record<string, string>
type Move = { operation: string; payload: Payload }
type Batch = {
  projectId: string; root: string; paths: unknown[]; reserved: Set<string>; changedMessage: string
  proof?: DeletionProof; replacementSha256?: string
}

interface DeletionWorkspace {
  root(project: ProjectFolder): string
  inside(root: string, relative: string): string
  pathKey(file: string): string
  fingerprintOf(stat: fs.BigIntStats): string | null
  fileFingerprint(file: string): string | null
  digest(root: string, relative: string): string | null
  unlinkProjectFile(file: string): void
  unlinkUnchangedCopy(file: string, expected: string): boolean
  isBusyFileError(error: unknown): boolean
  beginOperation(kind: Phase, payload: Payload): string
  endOperation(operation: string): void
}

const id = z.string().uuid()
function identity(stat: fs.BigIntStats) {
  return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`
}
function withoutChangeTime(fingerprint: string) {
  return fingerprint.slice(0, fingerprint.lastIndexOf(':'))
}

/** A file is recoverable until its attachment and the cleanup instruction commit together. */
export class AttachmentDeletion {
  constructor(private readonly db: Database.Database, private readonly workspace: DeletionWorkspace) {}

  private paths(root: string, relative: string, token: string) {
    const file = this.workspace.inside(root, relative)
    const staged = this.workspace.inside(root, path.join(path.dirname(relative), `.workpack-delete-${id.parse(token)}`))
    return { file, staged }
  }

  // Startup runs before visibility views exist. A removed project still owns its files.
  private owner(p: Payload): ProjectFolder | undefined {
    if (p.projectId !== undefined) {
      return this.db.prepare<[string], ProjectFolder>('SELECT id, folder FROM projects WHERE id=?').get(id.parse(p.projectId))
    }
    // Older journals recorded only the absolute root. The item and event in a managed
    // relative path still identify the project even after a rename or a drive change.
    const [area, event, item] = p.relative.split(path.sep)
    if (area === '事项') {
      return this.db.prepare<[string, string], ProjectFolder>(`
        SELECT p.id, p.folder FROM events e JOIN items i ON i.event_id=e.id JOIN projects p ON p.id=e.project_id
        WHERE i.id=? AND e.date || '_' || e.id=?
      `).get(item, event)
    }
    return this.db.prepare<[string], ProjectFolder>('SELECT id, folder FROM projects WHERE folder=?').get(p.root)
  }

  pendingFor(projectId: string) {
    const rows = this.db.prepare<[], WorkspaceTables['pending_operations']>(
      "SELECT * FROM pending_operations WHERE kind IN ('restore-deleted-file', 'cleanup-deleted-file')"
    ).all()
    return rows.filter(row => {
      try { return this.owner(JSON.parse(row.payload))?.id === projectId }
      catch { return false }
    })
  }

  recover(kind: Phase, p: Payload): boolean {
    const project = this.owner(p)
    // A permanently deleted project cannot be recovered. Leave its files alone.
    if (!project) return true
    // Verify the marker at the current folder before checking even for absence.
    const root = this.workspace.root(project)
    const { file, staged } = this.paths(root, p.relative, p.token)
    const stat = fs.lstatSync(staged, { bigint: true, throwIfNoEntry: false })
    if (!stat) return true
    if (!stat.isFile()) return false
    if (p.identity && !p.deletedSha256 && p.identity !== identity(stat)) return false
    if (kind === 'cleanup-deleted-file') {
      if (!this.canRemove(root, staged, p)) return false
      this.workspace.unlinkProjectFile(staged)
    } else {
      if (!this.clearPredecessor(root, file, p)) return false
      fs.renameSync(staged, file)
    }
    return true
  }

  private canRemove(root: string, staged: string, p: Payload) {
    if (!p.stagedFingerprint && !p.deletedSha256) return true // Legacy cleanup.
    const before = this.workspace.fileFingerprint(staged)
    if (!before) return false
    if (before === p.stagedFingerprint) return true
    if (!p.deletedSha256) {
      // A failed Windows unlink may already have removed the read-only attribute.
      return withoutChangeTime(before) === withoutChangeTime(p.stagedFingerprint)
    }
    return this.workspace.digest(root, path.relative(root, staged)) === p.deletedSha256 &&
      this.workspace.fileFingerprint(staged) === before
  }

  private clearPredecessor(root: string, file: string, p: Payload) {
    const replacement = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!replacement) return true
    // An interrupted output promotion can leave the verified predecessor here.
    if (!replacement.isFile() || !p.replacementSha256) return false
    const before = this.workspace.fileFingerprint(file)
    return Boolean(before && this.workspace.digest(root, p.relative) === p.replacementSha256 &&
      this.workspace.unlinkUnchangedCopy(file, before))
  }

  private stage(batch: Batch, relative: string, moves: Move[]) {
    const { root, projectId, proof, reserved } = batch
    const token = randomUUID()
    const { file, staged } = this.paths(root, relative, token)
    const key = this.workspace.pathKey(file)
    if (reserved.has(key)) return
    reserved.add(key)
    const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
    if (!stat) return
    if (!stat.isFile()) throw new Error('只能删除普通文件。')
    const expected = proof?.files.get(key)
    if (proof && (!expected || expected !== this.workspace.fileFingerprint(file))) throw new Error(batch.changedMessage)
    const payload: Payload = { projectId, root, relative, token, identity: identity(stat) }
    if (batch.replacementSha256) payload.replacementSha256 = batch.replacementSha256
    const operation = this.workspace.beginOperation('restore-deleted-file', payload)
    moves.push({ operation, payload })
    try { fs.renameSync(file, staged) }
    catch (error) {
      if (this.workspace.isBusyFileError(error)) throw new Error('文件正在使用中，请关闭相关程序后重试', { cause: error })
      throw error
    }
    // A rename may change ctime. Device, inode, size and modification time must still match.
    const after = this.workspace.fileFingerprint(staged)
    const before = expected ?? this.workspace.fingerprintOf(stat)
    if (!before || !after || withoutChangeTime(after) !== withoutChangeTime(before)) {
      throw new Error(batch.changedMessage)
    }
    payload.stagedFingerprint = after
    if (proof) payload.deletedSha256 = proof.sha256
  }

  private commit(moves: Move[], changedMessage: string) {
    const commit = this.db.prepare("UPDATE pending_operations SET kind='cleanup-deleted-file', payload=? WHERE id=?")
    for (const { operation, payload } of moves) {
      const staged = this.paths(payload.root, payload.relative, payload.token).staged
      if (this.workspace.fileFingerprint(staged) !== payload.stagedFingerprint) {
        throw new Error(changedMessage)
      }
      commit.run(JSON.stringify(payload), operation)
    }
  }

  private settle(kind: Phase, moves: Move[]) {
    for (const { operation, payload } of moves) {
      try {
        if (this.recover(kind, payload)) this.workspace.endOperation(operation)
      } catch { /* Retry on the next launch. */ }
    }
  }

  run(batch: Batch, transact: (commit: () => void) => void) {
    const moves: Move[] = []
    try {
      for (const relative of batch.paths) {
        if (typeof relative === 'string' && relative) this.stage(batch, relative, moves)
      }
      transact(() => this.commit(moves, batch.changedMessage))
    } catch (error) {
      this.settle('restore-deleted-file', moves)
      throw error
    }
    this.settle('cleanup-deleted-file', moves)
  }
}
