import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { z } from 'zod'
import { directoryIdentity, folderPresent, inside, isSameOrInside, matchesProjectMarker, sameEntry } from './project-paths'
import type { ProjectFolder, WorkspaceTables } from './workspace-rows'

const id = z.string().uuid()
type MoveKind = 'rename-project' | 'move-event'
type DirectoryMove = { kind: MoveKind; owner: string; root: string; from: string; to: string; rename: boolean }
type PendingEventMove = { id: string; kind: string; payload: string; date: string }
type EventFolder = Pick<WorkspaceTables['events'], 'id' | 'project_id' | 'date'>
type FileRow = { id: string; path: string }

interface MoveWorkspace {
  validDate(value: string): boolean
  assertAvailable(folder: string, projectId: string): void
  inspectEvent(eventId: string, root: string, directory: string, recorded: string, destination?: string): void
  beginOperation(kind: MoveKind, payload: Record<string, string>): string
  endOperation(operation: string): void
  atomic(write: () => void): void
}

/** Coordinate directory renames with the records and journal entries that describe their paths. */
export class ProjectMoves {
  constructor(private readonly db: Database.Database, private readonly workspace: MoveWorkspace) {}

  /** Ends every record of a move to `to`, including one left by an earlier attempt whose folder could not be put back. */
  private endMoves(kind: MoveKind, id: string, to: string) {
    const key = kind === 'rename-project' ? '$.projectId' : '$.eventId'
    this.db.prepare(`DELETE FROM pending_operations WHERE kind=? AND json_extract(payload, ?)=? AND json_extract(payload, '$.to')=?`).run(kind, key, id, to)
  }

  recoverRename(p: Record<string, string>) {
    const row = this.db.prepare<[string], { folder: string }>('SELECT folder FROM projects WHERE id=?').get(p.projectId)
    if (!row || row.folder === p.to) return true
    if (!fs.existsSync(p.to)) return true
    if (!matchesProjectMarker(p.to, p.projectId)) return false
    if (p.folderIdentity && directoryIdentity(p.to) !== p.folderIdentity) return false
    if (fs.existsSync(p.from) && !sameEntry(p.from, p.to)) return false
    fs.renameSync(p.to, p.from)
    return true
  }

  private validEventMove(p: Record<string, string>, folder: string, date: string) {
    if (p.root !== folder || p.from === p.to || !id.safeParse(p.eventId).success) return false
    const suffix = `_${p.eventId}`
    const committed = path.join(folder, '事项', date + suffix)
    return [p.from, p.to].includes(committed) && [p.from, p.to].every(dir => {
      if (typeof dir !== 'string' || !dir.endsWith(suffix)) return false
      const value = path.basename(dir).slice(0, -suffix.length)
      return (value === '' || this.workspace.validDate(value)) && dir === path.join(folder, '事项', value + suffix)
    })
  }

  recoverEventMove(p: Record<string, string>) {
    if (!id.safeParse(p.eventId).success) return false
    const event = this.db.prepare<[string], { folder: string; projectId: string; date: string }>(`
      SELECT p.folder, p.id AS projectId, e.date FROM events e JOIN projects p ON p.id=e.project_id WHERE e.id=?
    `).get(p.eventId)
    if (!event) return true
    if (!this.validEventMove(p, event.folder, event.date) || !matchesProjectMarker(p.root, event.projectId)) return false
    if (p.to === path.join(p.root, '事项', `${event.date}_${p.eventId}`)) return true
    const from = inside(p.root, path.relative(p.root, p.from))
    const to = inside(p.root, path.relative(p.root, p.to))
    const moved = fs.lstatSync(to, { throwIfNoEntry: false })
    if (!moved) return folderPresent(from)
    if (!moved.isDirectory() || fs.lstatSync(from, { throwIfNoEntry: false })) return false
    this.workspace.inspectEvent(p.eventId, p.root, to, from)
    fs.renameSync(to, from)
    return true
  }

  private pendingEventMoves(projectId: string, eventId?: string) {
    return this.db.prepare<[string, string | null], PendingEventMove>(`
      SELECT op.*, e.date FROM pending_operations op JOIN events e ON e.id=json_extract(op.payload, '$.eventId')
      WHERE op.kind='move-event' AND json_valid(op.payload) AND e.project_id=? AND e.id=coalesce(?, e.id)
    `).all(projectId, eventId ?? null)
  }
  /** Resolve the old paths while the current project folder and event date can still identify them. */
  private settleEventMoves(projectId: string, folder: string, retry?: { eventId: string; to: string }) {
    for (const move of this.pendingEventMoves(projectId, retry?.eventId)) {
      const p: Record<string, string> = JSON.parse(move.payload)
      // Retrying the same date can commit the existing folder without moving a locked directory twice.
      if (retry && p.to === retry.to && this.validEventMove(p, folder, move.date) &&
        !fs.lstatSync(p.from, { throwIfNoEntry: false }) && folderPresent(p.to)) continue
      if (!this.recoverEventMove(p)) throw new Error('事项改期尚未恢复，请先核对原日期和新日期的文件夹。')
      this.workspace.endOperation(move.id)
    }
  }

  private relocateEventMoves(projectId: string, previous: string, folder: string) {
    const moves = this.pendingEventMoves(projectId)
    const update = this.db.prepare('UPDATE pending_operations SET payload=? WHERE id=?')
    const relocated = []
    for (const move of moves) {
      const p: Record<string, string> = JSON.parse(move.payload)
      if (!this.validEventMove(p, previous, move.date)) continue
      const payload = JSON.stringify({ ...p, root: folder, from: path.join(folder, '事项', path.basename(p.from)),
        to: path.join(folder, '事项', path.basename(p.to)) })
      update.run(payload, move.id)
      relocated.push({ ...move, payload })
    }
    return relocated
  }

  relocateProject(project: ProjectFolder, folder: string) {
    return this.db.transaction(() => {
      this.workspace.assertAvailable(folder, project.id)
      this.db.prepare('UPDATE projects SET folder=? WHERE id=?').run(folder, project.id)
      // The user has identified the project. A stale rename must not move another folder on recovery.
      this.db.prepare("DELETE FROM pending_operations WHERE kind='rename-project' AND json_extract(payload, '$.projectId')=?").run(project.id)
      return this.relocateEventMoves(project.id, project.folder, folder)
    })()
  }

  renameProject(projectId: string, from: string, to: string, save: () => void) {
    if (to !== from) {
      this.workspace.assertAvailable(to, projectId)
      // A case-only change on a case-insensitive disk resolves to the project's own folder.
      if (fs.existsSync(to) && !sameEntry(to, from)) throw new Error('目标目录已存在，请使用其他项目名称')
      this.settleEventMoves(projectId, from)
    }
    this.commitMove({ kind: 'rename-project', owner: projectId, root: path.dirname(from), from, to, rename: to !== from }, save)
  }

  reschedule(root: string, event: EventFolder, date: string, save: () => void) {
    const from = inside(root, path.join('事项', `${event.date}_${event.id}`))
    const to = inside(root, path.join('事项', `${date}_${event.id}`))
    if (from !== to) this.settleEventMoves(event.project_id, root, { eventId: event.id, to })
    // A previous save may have moved the directory but not committed its paths.
    const movedEarlier = from !== to && !fs.existsSync(from) && folderPresent(to)
    const rename = from !== to && fs.existsSync(from)
    if (rename) {
      if (fs.existsSync(to)) throw new Error('新的事项日期目录已存在，请使用其他日期')
      this.workspace.inspectEvent(event.id, root, from, from, to)
    }
    if (movedEarlier) this.workspace.inspectEvent(event.id, root, to, from)
    this.commitMove({ kind: 'move-event', owner: event.id, root, from, to, rename }, () => {
      if (rename || movedEarlier) this.updatePaths(event.id, root, from, to)
      save()
    })
  }

  // Include removed records. Their original files still belong to this event when restored.
  private updatePaths(eventId: string, root: string, from: string, to: string) {
    const move = (table: 'attachments' | 'outputs' | 'output_versions', rows: FileRow[]) => {
      const update = this.db.prepare(`UPDATE ${table} SET path=? WHERE id=?`)
      for (const row of rows) {
        const current = path.resolve(root, row.path)
        if (!isSameOrInside(current, from)) continue
        const destination = inside(to, path.relative(from, current))
        update.run(path.relative(root, destination), row.id)
      }
    }
    move('attachments', this.db.prepare<[string], FileRow>(
      'SELECT a.id, a.path FROM attachments a JOIN items i ON i.id=a.item_id WHERE i.event_id=?'
    ).all(eventId))
    move('outputs', this.db.prepare<[string], FileRow>('SELECT id, path FROM outputs WHERE event_id=?').all(eventId))
    move('output_versions', this.db.prepare<[string], FileRow>(
      'SELECT v.id, v.path FROM output_versions v JOIN outputs o ON o.id=v.output_id WHERE o.event_id=?'
    ).all(eventId))
  }

  // Only a rename performed here can be undone here. A retry still commits records and clears older moves.
  private commitMove(move: DirectoryMove, save: () => void) {
    const { kind, owner, root, from, to } = move
    let renamed = false
    let operation: string | undefined
    try {
      if (move.rename) {
        const key = kind === 'rename-project' ? 'projectId' : 'eventId'
        const folderIdentity = kind === 'rename-project' ? directoryIdentity(from) : null
        operation = this.workspace.beginOperation(kind, { [key]: owner, root, from, to, ...(folderIdentity ? { folderIdentity } : {}) })
        fs.renameSync(from, to)
        renamed = true
      }
      this.workspace.atomic(() => {
        save()
        this.endMoves(kind, owner, to)
      })
    } catch (error) {
      if (renamed) {
        try { fs.renameSync(to, from) }
        catch (cause) {
          // Leave the operation for startup recovery if the original path could not be restored.
          const message = kind === 'rename-project' ? '保存失败且目录名称未能还原' : '事项保存失败且附件目录未能还原'
          throw new Error(`${message}，下次启动时会自动还原：${to}`, { cause })
        }
      }
      if (operation) this.workspace.endOperation(operation)
      throw error
    }
  }
}
