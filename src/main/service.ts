import type {
  ListedOutput, ListedVersion, OutputRow, ProjectFolder, TableWithId, VersionRow, WorkspaceSources, WorkspaceTables
} from './workspace-rows'
import { activeSource, installRemovalJournal, installVisibilityViews, listRemovedRecords } from './removals'
import {
  existingLinearProject, installLinearProjectLinks, installProjectOverrides, linearProjectDetails,
  linearProjectLinks, linkLinearProject, markEditedProjectFields
} from './linear-project-links'
import { normalizeSearchText } from '../shared/search-text'
import type { LinearProjectImport, LinearProjectSource } from '../shared/linear'
import type { LinearIssue, LinearIssueFields } from '../shared/linear-issues'
import { importHistory, installImportHistory } from './linear-import-history'
import { importLinearIssues, installLinearIssueLinks, linearIssueDetails, linearIssueLinks, markEditedIssueFields } from './linear-issue-links'
import type { PreparedOutput } from './git-output-store'
import type { ExportReservations } from './export-reservations'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { hasInvalidWindowsCharacter } from './windows-characters'
import {
  formatOutputVersion,
  type LibraryContentScope,
  urgencyLevels,
  isSupportedDocumentName,
  EDITOR_PREFERENCE_KEY,
  normalizePendingViewState,
  parseEditorPreference,
  parsePendingViewState,
  PENDING_VIEW_PREFERENCE_KEY,
  serializeEditorPreference,
  serializePendingViewState,
  type BackupReconcileResult,
  type EditSession,
  type EditorPreference,
  type OutputVersion,
  type OutputVersionStatus,
  type PendingViewState,
  type Project,
  type ProjectOutput,
  type ResolveOutputVersionInput,
  type SetOutputFinalInput,
  type Snapshot,
  type Template
} from '../shared/model'
import { fileDigest, fileDigestSync } from './file-digest'
import { outputVersionDetails } from './output-version-details'
import { extraDraftFiles } from './draft-files'

const name = z.string().trim().min(1, '名称不能为空').max(100)
export const outputDisplayName = name.refine(value => !/[\r\n\0]/.test(value), '名称不能包含换行或无效字符')
const text = z.string().max(4000)
const id = z.string().uuid()
export const templateEditInput = z.object({
  itemId: id.optional(),
  eventId: id.optional(),
  templateId: id.optional(),
  assetId: id.optional(),
  editorId: z.string().trim().max(64).optional(),
  fileName: z.string().trim().max(255).optional()
})
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const [year, month, day] = value.split('-').map(Number)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]
}, '日期无效')
const urgencySchema = z.enum(urgencyLevels)
const eventUrgencySchema = z.union([urgencySchema, z.literal('inherit')])
const optionalDate = dateSchema.or(z.literal('')).optional()
const projectSchema = z.object({ id: id.optional(), name, customer: name, contact: text, owner: name, note: text, plannedStart: optionalDate, targetDate: optionalDate, urgency: urgencySchema.optional() })
  .refine(value => !value.plannedStart || !value.targetDate || value.plannedStart <= value.targetDate, '目标完成日期不能早于计划开始日期')
const distinctTemplateIds = z.array(id).max(100).refine(ids => new Set(ids).size === ids.length)
const eventFields = z.object({ projectId: id, name, date: dateSchema.or(z.literal('')), deadline: optionalDate, urgency: eventUrgencySchema.optional(), owner: z.string().trim().max(100) })
const eventCreateSchema = eventFields.partial({ date: true, owner: true }).extend({ templateIds: distinctTemplateIds.default([]) })
const eventUpdateSchema = eventFields.extend({ id, addTemplateIds: distinctTemplateIds.optional() })
const itemSchema = z.object({ id: id.optional(), eventId: id, name, note: text })
type Row = { id: string } & Record<string, unknown>
type BackupOutput = Pick<OutputRow, 'id' | 'attachment_id' | 'current_version' | 'file_name' | 'path' | 'sha256' | 'created_at' | 'updated_at'>
type BackupVersion = Pick<VersionRow, 'output_id' | 'version' | 'attachment_id' | 'file_name' | 'path' | 'sha256' | 'created_at'> & { source?: string }
type DeletionProof = { sha256: string; files: ReadonlyMap<string, string> }
const changedOutput = '本地文件与产出版本内容不一致。请先另存修改，再重新定位原件。'
type PendingEventMove = { id: string; kind: string; payload: string; date: string }
type PathExclusions = {
  versionId?: string
  entireOutputId?: string
  outputCurrentId?: string
  attachmentId?: string
  attachmentIds?: ReadonlySet<string>
}

/** Windows limits one path component to 255 UTF-16 code units. */
export const maxFileName = 255
const legacyDeviceName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const additionalDeviceName = /^(?:conin\$|conout\$|com[¹²³]|lpt[¹²³])(?:\.|$)/i

export function reservedBackupName(value: string) {
  return /^\.git$/i.test(value) || additionalDeviceName.test(value)
}

// Keep legacy names readable. Apply the stricter checks only to new paths.
function checkNewWindowsName(value: string) {
  const stem = value.split('.', 1)[0].replace(/ +$/, '')
  if (legacyDeviceName.test(stem) || additionalDeviceName.test(stem)) {
    throw new Error(`「${value}」使用了 Windows 保留名称，请更换名称后重试。`)
  }
}
export function managedFileName(value: string) {
  checkNewWindowsName(value)
  if (reservedBackupName(value)) throw new Error(`「${value}」是备份保留名称，请更换文件名后重试。`)
  return safeFileName(value)
}
function windowsSafe(result: string) {
  if (hasInvalidWindowsCharacter(result) || /[. ]$/.test(result) || legacyDeviceName.test(result)) {
    throw new Error('名称不能包含 Windows 保留名称、特殊字符或末尾句点')
  }
  return result
}
export function safeName(value: string): string { return windowsSafe(name.parse(value)) }
export function safeFileName(value: string): string {
  if (!value.trim()) throw new Error('文件名不能为空')
  if (value.length > maxFileName) throw new Error(`文件名不能超过 ${maxFileName} 个字符`)
  return windowsSafe(value)
}
/** `name (n).ext`, shortening the name rather than the extension so the result stays a valid file name. */
export function numberedFileName(original: string, n: number): string {
  return suffixedFileName(original, ` (${n})`)
}
export function suffixedFileName(original: string, suffix: string): string {
  const { name: stem, ext } = path.parse(original)
  const room = maxFileName - suffix.length - ext.length
  if (room < 1) throw new Error('文件扩展名过长，无法生成不重名的文件名')
  const chars = Array.from(stem)
  while (chars.join('').length > room) chars.pop()
  const shortened = chars.join('').replace(/[. ]+$/, '')
  return `${shortened || '_'}${suffix}${ext}`
}
function directory(value: string) {
  if (!path.isAbsolute(value) || !fs.statSync(value).isDirectory()) throw new Error('目录不存在，请重新选择')
  return fs.realpathSync(value)
}
function leavesRoot(rel: string) {
  return rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)
}
function descendant(root: string, relative: string, area: string) {
  const target = path.resolve(root, relative)
  const rel = path.relative(root, target)
  if (path.isAbsolute(relative) || !rel || leavesRoot(rel)) throw new Error(`文件路径超出${area}目录`)
  return target
}
export function inside(root: string, relative: string, area = '项目'): string {
  const target = descendant(root, relative, area)
  // Walk down from the root so trailing separators cannot send us past it.
  let check = root
  for (const part of path.relative(root, target).split(path.sep)) {
    check = path.join(check, part)
    const stat = fs.lstatSync(check, { throwIfNoEntry: false })
    if (!stat) break
    if (stat.isSymbolicLink()) throw new Error(`${area}内包含符号链接，请使用普通文件夹`)
  }
  return target
}
export function isSameOrInside(child: string, parent: string) {
  return !leavesRoot(path.relative(parent, child))
}
function real(value: string) { try { return fs.realpathSync(value) } catch { return path.resolve(value) } }
function sameEntry(a: string, b: string) {
  try {
    const left = fs.statSync(a, { bigint: true }), right = fs.statSync(b, { bigint: true })
    return left.dev === right.dev && left.ino === right.ino
  } catch { return false }
}
/** Keep the active output cursor open while reading one page of its history. */
function* outputPages<T extends Row>(rows: Iterable<T>) {
  let page: T[] = []
  for (const row of rows) {
    page.push(row)
    if (page.length === 128) {
      yield page
      page = []
    }
  }
  if (page.length) yield page
}
function versionDetails({ note, operator_name }: ListedVersion) {
  return note || operator_name ? { note: note ?? '', operator: operator_name ?? '' } : undefined
}
/** Rows keep their query order within each group. */
function groupBy<K extends string, T extends Record<K, string>>(rows: Iterable<T>, key: K) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const list = groups.get(row[key])
    if (list) list.push(row)
    else groups.set(row[key], [row])
  }
  return groups
}
// Deleted versions and explicitly acknowledged missing originals still have a row.
function* unresolvedVersions(current: number, rows: readonly Pick<VersionRow, 'version'>[]) {
  if (current <= 1) return
  const recorded = new Set(rows.map(row => Number(row.version)))
  for (let version = 1; version < current; version++) {
    if (!recorded.has(version)) yield version
  }
}
function present(file: string) { try { return fs.statSync(file).isFile() } catch { return false } }
function folderPresent(file: string) { try { return fs.statSync(file).isDirectory() } catch { return false } }
function projectMarkerId(marker: string, maxSize = Infinity): unknown {
  try {
    const stat = fs.lstatSync(marker)
    if (stat.isFile() && stat.size <= maxSize) return JSON.parse(fs.readFileSync(marker, 'utf8'))?.id
  } catch { /* Missing, unreadable or invalid marker. */ }
}
export function matchesProjectMarker(folder: string, projectId: string) {
  return projectMarkerId(inside(folder, '.workpack-project.json')) === projectId
}
function pathKey(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}
function fingerprintOf(stat: fs.BigIntStats) {
  return stat.isFile() ? `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}` : null
}
export function fileFingerprint(file: string): string | null {
  try { return fingerprintOf(fs.statSync(file, { bigint: true })) }
  catch { return null }
}
// Inspect each ancestor before the file, without following links or repeating existence checks.
function listedFileStat(root: string, file: string) {
  let parent = root
  const parts = path.relative(root, file).split(path.sep)
  for (const part of parts.slice(0, -1)) {
    parent = path.join(parent, part)
    if (!fs.lstatSync(parent, { throwIfNoEntry: false })?.isDirectory()) return null
  }
  return fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
}
function listedFileFingerprint(root: string, file: string) {
  const stat = listedFileStat(root, file)
  return stat ? fingerprintOf(stat) : null
}
type ListedFileState = { exists: boolean; sha256?: string }
function listedFileKey(folder: string, relative: string) { return `${folder}\0${relative}` }
function unlinkUnchangedCopy(file: string, expected: string | null): boolean {
  if (!expected || fileFingerprint(file) !== expected) {
    // A failed fingerprint can also mean an inaccessible or replaced file.
    return !fs.lstatSync(file, { throwIfNoEntry: false })
  }
  try { fs.unlinkSync(file) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  return true
}
type RollbackEntry = { path: string; created?: fs.BigIntStats }

function trackCreated(entries: RollbackEntry[], file: string) {
  const entry: RollbackEntry = { path: file }
  entries.push(entry)
  entry.created = fs.lstatSync(file, { bigint: true })
}

function removeCreatedEntry({ path: file, created }: RollbackEntry, directory: boolean) {
  const current = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
  if (!current) return true
  if (!created || !created.ino || created.dev !== current.dev || created.ino !== current.ino ||
    created.birthtimeNs !== current.birthtimeNs) return false
  // A directory moved and replaced by a junction still leads to the very same inode.
  if (pathKey(fs.realpathSync(file)) !== pathKey(file)) return false
  if (directory) {
    if (!created.isDirectory() || !current.isDirectory()) return false
    fs.rmdirSync(file)
  } else {
    if (!current.isFile() || current.nlink !== 1n || fingerprintOf(created) !== fingerprintOf(current)) return false
    if (process.platform === 'win32' && !(current.mode & 0o200n)) fs.chmodSync(file, 0o600)
    fs.unlinkSync(file)
  }
  return true
}

function makeWritableSync(filePath: string) {
  try {
    const stat = fs.statSync(filePath)
    if ((stat.mode & 0o200) === 0) fs.chmodSync(filePath, (stat.mode & 0o777) | 0o200)
  } catch { /* Best-effort writable adjustment before deletion. */ }
}
function isBusyFileError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES'
}
function unlinkProjectFile(filePath: string) {
  if (!fs.lstatSync(filePath, { throwIfNoEntry: false })) return
  makeWritableSync(filePath)
  try { fs.unlinkSync(filePath) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    if (isBusyFileError(error)) throw new Error('文件正在使用中，请关闭相关程序后重试', { cause: error })
    throw error
  }
}
export const libraryDatabaseFile = 'workpack-v3.sqlite'
export const currentSchemaVersion = 15
export type ArchiveLocator = { projectId: string; outputId: string; version: number; commit: string; sha256: string }
export type OutputFileTarget = { archive?: ArchiveLocator; sourceFile: string; expectedSha256: string; version: number }
export type OutputCopy = { attachmentId: string; path: string; fingerprint: string | null }

/** All disk access is in the main process. Rollbacks only remove paths created by this operation. */
export class WorkPackService {
  db: Database.Database
  templateRoot: string
  projectRoot?: string
  templateMoveInProgress = false
  private readonly outputDigests = new Map<string, { fingerprint: string; sha256: string }>()
  private outputCheck: AbortController | null = null
  constructor(readonly dataDirectory: string, readonly copyFile = fs.copyFileSync, locations: { templateRoot?: string; projectRoot?: string; databaseMustExist?: boolean } = {}) {
    if (!locations.databaseMustExist) fs.mkdirSync(dataDirectory, { recursive: true })
    this.templateRoot = locations.templateRoot ?? path.join(dataDirectory, 'templates')
    this.projectRoot = locations.projectRoot
    if (!locations.templateRoot) fs.mkdirSync(this.templateRoot, { recursive: true })
    this.db = new Database(path.join(dataDirectory, libraryDatabaseFile), { fileMustExist: Boolean(locations.databaseMustExist) })
    try {
      const version = this.db.pragma('user_version', { simple: true }) as number
      if (version > currentSchemaVersion) throw new Error('数据来自更新版本，请使用新版 WorkPack 打开')
      this.db.pragma('foreign_keys = ON')
      // WAL keeps recent commits in workpack-v3.sqlite-wal. Copying only the main file while this connection is open can miss them.
      this.db.pragma('journal_mode = WAL')
      // Existing migration transactions become savepoints inside one schema transaction.
      this.db.transaction(() => this.initializeSchema(version))()
      // Recovery can move files, so run it only after the schema has committed.
      this.recoverOperations()
      installVisibilityViews(this.db)
    } catch (error) {
      this.db.close()
      throw error
    }
  }
  private initializeSchema(version: number) {
    if (version < 1) this.db.transaction(() => {
      // Keep the v3 schema compatible with databases created by earlier builds.
      // The former workflow/status columns are inert placeholders for existing rows.
      this.db.exec(`
        CREATE TABLE templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, rules TEXT NOT NULL);
        CREATE TABLE assets (id TEXT PRIMARY KEY, template_id TEXT NOT NULL REFERENCES templates(id) ON DELETE CASCADE, name TEXT NOT NULL, path TEXT NOT NULL);
        CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, customer TEXT NOT NULL, contact TEXT NOT NULL, owner TEXT NOT NULL, note TEXT NOT NULL, folder TEXT NOT NULL UNIQUE, template_ids TEXT NOT NULL);
        CREATE TABLE events (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), template_id TEXT NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL, date TEXT NOT NULL, owner TEXT NOT NULL);
        CREATE TABLE items (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), name TEXT NOT NULL, note TEXT NOT NULL, required TEXT NOT NULL, states TEXT NOT NULL);
        CREATE TABLE attachments (id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, name TEXT NOT NULL, path TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE INDEX events_project ON events(project_id);
        CREATE INDEX items_event ON items(event_id);
        CREATE INDEX attachments_item ON attachments(item_id);
        PRAGMA user_version = 1;
      `)
    })()
    if ((this.db.pragma('user_version', { simple: true }) as number) < 2) this.db.transaction(() => {
      this.db.exec(`CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL); PRAGMA user_version = 2;`)
    })()
    this.db.exec(`CREATE TABLE IF NOT EXISTS library_categories (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS library_meta (template_id TEXT PRIMARY KEY REFERENCES templates(id) ON DELETE CASCADE, category_id TEXT REFERENCES library_categories(id) ON DELETE SET NULL, purpose TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS event_templates (event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE, template_id TEXT NOT NULL, PRIMARY KEY(event_id, template_id));
      CREATE TABLE IF NOT EXISTS document_tasks (id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, name TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS document_tasks_item ON document_tasks(item_id, position);
      CREATE TABLE IF NOT EXISTS activity_times (
        project_id TEXT UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
        event_id TEXT UNIQUE REFERENCES events(id) ON DELETE CASCADE,
        task_id TEXT UNIQUE REFERENCES document_tasks(id) ON DELETE CASCADE,
        recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE TRIGGER IF NOT EXISTS project_created AFTER INSERT ON projects BEGIN
        INSERT INTO activity_times(project_id) VALUES (NEW.id);
      END;
      CREATE TRIGGER IF NOT EXISTS event_created AFTER INSERT ON events BEGIN
        INSERT INTO activity_times(event_id) VALUES (NEW.id);
      END;
      CREATE TRIGGER IF NOT EXISTS task_completion AFTER UPDATE OF done ON document_tasks WHEN OLD.done <> NEW.done BEGIN
        DELETE FROM activity_times WHERE task_id = NEW.id;
        INSERT INTO activity_times(task_id) SELECT NEW.id WHERE NEW.done = 1;
      END;
      CREATE INDEX IF NOT EXISTS assets_template ON assets(template_id);
      CREATE INDEX IF NOT EXISTS event_templates_template ON event_templates(template_id);
      CREATE TABLE IF NOT EXISTS pending_operations (id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS edit_sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        source_kind TEXT NOT NULL,
        source_id TEXT NOT NULL,
        output_id TEXT,
        file_name TEXT NOT NULL,
        draft_path TEXT NOT NULL,
        editor_id TEXT NOT NULL,
        initial_sha256 TEXT NOT NULL,
        current_sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS edit_sessions_item ON edit_sessions(item_id);
      CREATE INDEX IF NOT EXISTS edit_sessions_project ON edit_sessions(project_id);
      CREATE TABLE IF NOT EXISTS outputs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        file_name TEXT NOT NULL,
        path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        current_version INTEGER NOT NULL DEFAULT 1,
        source_kind TEXT NOT NULL,
        source_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS outputs_project ON outputs(project_id);
      CREATE INDEX IF NOT EXISTS outputs_event ON outputs(event_id);
      CREATE INDEX IF NOT EXISTS outputs_item ON outputs(item_id);
      CREATE TABLE IF NOT EXISTS output_git_heads (
        project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        head TEXT,
        pending TEXT
      );
      CREATE TABLE IF NOT EXISTS output_versions (
        id TEXT PRIMARY KEY,
        output_id TEXT NOT NULL REFERENCES outputs(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL,
        file_name TEXT NOT NULL,
        path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'recorded',
        label TEXT,
        UNIQUE(output_id, version)
      );
      CREATE INDEX IF NOT EXISTS output_versions_output ON output_versions(output_id);
      CREATE INDEX IF NOT EXISTS output_versions_attachment ON output_versions(attachment_id);`)
    this.ensureItemTemplateLink()
    this.ensureEditSessionOutputColumns()
    this.ensureOutputVersions()
    this.db.transaction(() => {
      for (const event of this.all('events')) this.reconcileEventTemplates(event.id)
    })()
    if ((this.db.pragma('user_version', { simple: true }) as number) < 4) this.db.transaction(() => {
      const pc = this.db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>
      const ec = this.db.prepare('PRAGMA table_info(events)').all() as Array<{ name: string }>
      if (!pc.some(c => c.name === 'planned_start')) this.db.exec("ALTER TABLE projects ADD COLUMN planned_start TEXT NOT NULL DEFAULT ''")
      if (!pc.some(c => c.name === 'target_date')) this.db.exec("ALTER TABLE projects ADD COLUMN target_date TEXT NOT NULL DEFAULT ''")
      if (!ec.some(c => c.name === 'deadline')) this.db.exec("ALTER TABLE events ADD COLUMN deadline TEXT NOT NULL DEFAULT ''")
      this.db.pragma('user_version = 4')
    })()
    if ((this.db.pragma('user_version', { simple: true }) as number) < 5) this.db.transaction(() => {
      this.db.exec("ALTER TABLE projects ADD COLUMN urgency TEXT NOT NULL DEFAULT 'none' CHECK (urgency IN ('none','low','normal','high','urgent'))")
      this.db.exec("ALTER TABLE events ADD COLUMN urgency TEXT NOT NULL DEFAULT 'inherit' CHECK (urgency IN ('inherit','none','low','normal','high','urgent'))")
      this.db.pragma('user_version = 5')
    })()
    if (version < 6) this.db.transaction(() => {
      this.db.exec(`CREATE TABLE IF NOT EXISTS output_final_changes (
        sequence INTEGER PRIMARY KEY,
        output_id TEXT NOT NULL REFERENCES outputs(id) ON DELETE CASCADE,
        version_id TEXT,
        version INTEGER,
        sha256 TEXT,
        changed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS output_final_latest ON output_final_changes(output_id, sequence DESC);`)
      this.db.pragma('user_version = 6')
    })()
    if (version < 7) this.db.transaction(() => {
      this.db.exec(`CREATE TABLE IF NOT EXISTS output_stage_changes (
        revision INTEGER PRIMARY KEY,
        output_id TEXT NOT NULL REFERENCES outputs(id) ON DELETE CASCADE,
        version_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        stages TEXT NOT NULL,
        changed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS output_stage_latest ON output_stage_changes(version_id, revision DESC);`)
      this.db.pragma('user_version = 7')
    })()
    if (version < 9) this.db.transaction(() => {
      installRemovalJournal(this.db)
      this.db.pragma('user_version = 9')
    })()
    if (version < 10) this.db.transaction(() => {
      installLinearProjectLinks(this.db)
      this.db.pragma('user_version = 10')
    })()
    if (version < 11) this.db.transaction(() => {
      installProjectOverrides(this.db)
      this.db.pragma('user_version = 11')
    })()
    if (version < 12) this.db.transaction(() => {
      installLinearIssueLinks(this.db)
      this.db.pragma('user_version = 12')
    })()
    if (version < 13) this.db.transaction(() => {
      installImportHistory(this.db)
      this.db.pragma('user_version = 13')
    })()
    if (version < 14) this.db.transaction(() => {
      // The display number survives revocation of a previously confirmed legacy link.
      this.db.exec(`CREATE TABLE IF NOT EXISTS output_restore_sources (
        version_id TEXT PRIMARY KEY NOT NULL REFERENCES output_versions(id) ON DELETE CASCADE,
        source_id TEXT REFERENCES output_versions(id) ON DELETE SET NULL,
        source_number INTEGER NOT NULL CHECK(source_number > 0)
      );
      CREATE INDEX IF NOT EXISTS output_restore_source ON output_restore_sources(source_id)`)
      this.db.pragma('user_version = 14')
    })()
    if (version < 15) this.db.transaction(() => {
      this.db.exec(`CREATE TABLE IF NOT EXISTS output_version_details (
        version_id TEXT PRIMARY KEY NOT NULL REFERENCES output_versions(id) ON DELETE CASCADE,
        note TEXT NOT NULL CHECK(length(note) <= 500),
        operator_name TEXT NOT NULL CHECK(length(operator_name) <= 100),
        CHECK(note <> '' OR operator_name <> '')
      )`)
      this.db.pragma('user_version = 15')
    })()
    // A reconciled legacy row can keep its ID while its bytes change.
    this.db.exec(`CREATE TRIGGER IF NOT EXISTS detach_changed_restore_source
      AFTER UPDATE OF sha256 ON output_versions WHEN OLD.sha256 IS NOT NEW.sha256 BEGIN
        UPDATE output_restore_sources SET source_id=NULL WHERE source_id=OLD.id;
      END`)
  }
  private ensureEditSessionOutputColumns() {
    const columns = this.db.prepare('PRAGMA table_info(edit_sessions)').all() as Array<{ name: string }>
    if (!columns.some(column => column.name === 'output_id')) this.db.exec('ALTER TABLE edit_sessions ADD COLUMN output_id TEXT')
    if (!columns.some(column => column.name === 'base_current_version_id')) {
      this.db.exec('ALTER TABLE edit_sessions ADD COLUMN base_current_version_id TEXT')
    }
  }
  editSessionBase(sessionId: string) {
    const row = this.get('edit_sessions', sessionId)
    return { outputId: row.output_id, currentVersionId: row.base_current_version_id }
  }
  currentOutputVersion(outputId: string): { id: string; version: number } {
    const row = this.db.prepare(`SELECT v.id, v.version FROM active_outputs o JOIN output_versions v
      ON v.output_id=o.id AND v.version=o.current_version WHERE o.id=?`).get(outputId) as { id: string; version: number } | undefined
    if (!row) throw new Error('找不到当前产出版本，请刷新后重试。')
    return row
  }
  private ensureOutputVersions() {
    const outputColumns = this.db.prepare('PRAGMA table_info(outputs)').all() as Array<{ name: string }>
    const columns = this.db.prepare('PRAGMA table_info(output_versions)').all() as Array<{ name: string }>
    const addingSourceColumn = !columns.some(column => column.name === 'source')
    this.db.transaction(() => {
      if (!outputColumns.some(column => column.name === 'import_count')) {
        this.db.exec('ALTER TABLE outputs ADD COLUMN import_count INTEGER NOT NULL DEFAULT 0')
      }
      if (!columns.some(column => column.name === 'git_commit')) {
        this.db.exec('ALTER TABLE output_versions ADD COLUMN git_commit TEXT')
        this.db.exec('ALTER TABLE output_versions ADD COLUMN git_name TEXT')
      }
      if (!columns.some(column => column.name === 'label')) {
        this.db.exec('ALTER TABLE output_versions ADD COLUMN label TEXT')
      }
      if (addingSourceColumn) {
        this.db.exec(`ALTER TABLE output_versions ADD COLUMN source TEXT NOT NULL DEFAULT 'recorded'`)
        // Workspaces upgraded by an earlier heuristic build may contain inferred historical rows
        // (version < current_version). Mark them unverified so users can verify or revoke them
        // instead of blindly trusting or re-guessing.
        this.db.exec(`UPDATE output_versions
          SET source = 'unverified_legacy'
          WHERE version < COALESCE((SELECT current_version FROM outputs WHERE outputs.id = output_versions.output_id), 1)`)
      }
      const outputs = this.all('outputs')
      if (!outputs.length) return
      // Only migrate the current version explicitly recorded on `outputs` (exact attachment_id, path, sha256).
      // Missing older versions (1 .. current_version - 1) stay pending until confirmed by user or backup.
      const insert = this.db.prepare(`INSERT OR IGNORE INTO output_versions
        (id, output_id, version, attachment_id, file_name, path, sha256, created_at, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'migrated_current')`)
      for (const output of outputs) {
        insert.run(randomUUID(), output.id, Number(output.current_version) || 1, output.attachment_id ?? null, output.file_name, output.path, output.sha256, output.updated_at || output.created_at)
      }
    })()
  }
  /** Recorded before a folder is moved; removed in the same transaction that commits the records. */
  private beginOperation(kind: string, payload: Record<string, string>) {
    const operation = randomUUID()
    this.db.prepare('INSERT INTO pending_operations VALUES (?, ?, ?)').run(operation, kind, JSON.stringify(payload))
    return operation
  }
  private endOperation(operation: string) { this.db.prepare('DELETE FROM pending_operations WHERE id=?').run(operation) }
  /** Ends every record of a move to `to`, including one left by an earlier attempt whose folder could not be put back. */
  private endMoves(kind: 'rename-project' | 'move-event', id: string, to: string) {
    const key = kind === 'rename-project' ? '$.projectId' : '$.eventId'
    this.db.prepare(`DELETE FROM pending_operations WHERE kind=? AND json_extract(payload, ?)=? AND json_extract(payload, '$.to')=?`).run(kind, key, id, to)
  }
  /** Settles folder moves interrupted by a crash. Each step can be repeated; an unreachable folder keeps its record for the next launch. */
  private recoverOperations(operations = this.all('pending_operations')) {
    for (const operation of operations) {
      let settled = false
      try { settled = this.recover(operation.kind, JSON.parse(operation.payload)) } catch { /* The folder may be offline or in use. */ }
      if (settled) this.endOperation(operation.id)
    }
  }
  private pruneEmptyDraftDirs(startDir: string, stopDir: string) {
    let current = path.resolve(startDir)
    const boundary = path.resolve(stopDir)
    while (isSameOrInside(current, boundary)) {
      if (!fs.existsSync(current)) break
      try { fs.rmdirSync(current) }
      catch { break }
      if (current === boundary) break
      current = path.dirname(current)
    }
  }
  private recoverDraftCleanup(p: Record<string, string>) {
    const editingRoot = inside(p.root, path.join('.workpack', 'editing'))
    const targetDir = path.resolve(p.draftDir)
    if (!isSameOrInside(targetDir, editingRoot) || targetDir === editingRoot) return true
    if (p.draftFile) {
      const targetFile = path.resolve(p.draftFile)
      // An editor may have saved again after cleanup failed. Legacy jobs only knew the path.
      if (!p.fingerprint || !isSameOrInside(targetFile, targetDir) ||
        listedFileFingerprint(p.root, targetFile) !== p.fingerprint) return true
      makeWritableSync(targetFile)
      fs.unlinkSync(targetFile)
      this.pruneEmptyDraftDirs(path.dirname(targetFile), targetDir)
      return true
    }
    // Never recursively delete unknown files or subdirectories; only remove if already empty.
    this.pruneEmptyDraftDirs(targetDir, targetDir)
    return true
  }
  private recover(kind: string, p: Record<string, string>): boolean {
    if (kind === 'retire-output-copy') return this.recoverRetiredCopy(p)
    if (kind === 'staged-edit-draft') return this.recoverStagedDraft(p)
    if (kind === 'move-event') return this.recoverEventMove(p)
    if (!folderPresent(p.root)) return false
    if (kind === 'restore-deleted-file' || kind === 'cleanup-deleted-file') {
      const { file, staged } = this.deletionPaths(p.root, p.relative, p.token)
      const stat = fs.lstatSync(staged, { throwIfNoEntry: false })
      if (!stat) return true
      if (!stat.isFile()) return false
      if (kind === 'cleanup-deleted-file') {
        // Cleanup can resume after a restart. A staged file may have been edited or replaced in the meantime.
        if (p.deletedSha256 && fileFingerprint(staged) !== p.stagedFingerprint) {
          const before = fileFingerprint(staged)
          if (!before || this.diskDigestForRelativePath(p.root, path.relative(p.root, staged)) !== p.deletedSha256 ||
            fileFingerprint(staged) !== before) return false
        }
        unlinkProjectFile(staged)
      } else {
        const replacement = fs.lstatSync(file, { throwIfNoEntry: false })
        if (replacement) {
          // A crash can leave the verified predecessor at the original path before SQLite commits.
          // Keep foreign files and older journal entries without proof of the replacement.
          if (!replacement.isFile() || !p.replacementSha256) return false
          const before = fileFingerprint(file)
          if (!before || this.diskDigestForRelativePath(p.root, p.relative) !== p.replacementSha256 ||
            !unlinkUnchangedCopy(file, before)) return false
        }
        fs.renameSync(staged, file)
      }
      return true
    }
    if (kind === 'cleanup-edit-draft') return this.recoverDraftCleanup(p)
    if (kind === 'delete-event') {
      const kept = this.db.prepare('SELECT 1 FROM events WHERE id=?').get(p.eventId)
      if (!p.eventId || pathKey(path.dirname(p.eventDir)) !== pathKey(path.join(p.root, '事项')) ||
        !path.basename(p.eventDir).endsWith(`_${p.eventId}`) ||
        pathKey(p.trash) !== pathKey(path.join(p.root, '事项', `.deleting_${p.eventId}`))) return false
      inside(p.root, path.relative(p.root, p.eventDir))
      inside(p.root, path.relative(p.root, p.trash))
      if (!fs.existsSync(p.trash)) return true
      // Older journals have no file ownership manifest. Restore their folder for review.
      if (!kept && p.manifest && this.cleanEventDirectory(p.trash, p.manifest)) return true
      if (fs.existsSync(p.eventDir)) return false
      fs.renameSync(p.trash, p.eventDir)
      return true
    }
    if (kind === 'rename-project') {
      const row = this.db.prepare<[string], { folder: string }>('SELECT folder FROM projects WHERE id=?').get(p.projectId)
      if (!row || row.folder === p.to) return true
      if (!fs.existsSync(p.to)) return true
      if (fs.existsSync(p.from) && !sameEntry(p.from, p.to)) return false
      fs.renameSync(p.to, p.from)
      return true
    }
    return false
  }

  private stagedDraftPaths(projectId: string, token: string, name: string) {
    id.parse(projectId)
    id.parse(token)
    safeFileName(name)
    // Recovery runs before the visibility views are installed.
    const project = this.db.prepare('SELECT id, folder FROM projects WHERE id=?').get(projectId) as ProjectFolder | undefined
    if (!project) throw new Error('项目记录不存在。')
    const root = this.root(project)
    const marker = fs.lstatSync(path.join(root, '.workpack-project.json'))
    if (!marker.isFile() || marker.nlink !== 1) throw new Error('项目标记无效。')
    const directory = path.join(root, '.workpack', 'editing', `.commit-${token}`)
    let current = root
    for (const part of ['.workpack', 'editing', `.commit-${token}`]) {
      current = path.join(current, part)
      const stat = fs.lstatSync(current, { throwIfNoEntry: false })
      if (stat && !stat.isDirectory()) throw new Error('暂存目录包含链接或异常路径。')
    }
    return { root, directory, file: path.join(directory, name) }
  }

  private stagedDirectoryIdentity(directory: string) {
    const stat = fs.lstatSync(directory, { bigint: true, throwIfNoEntry: false })
    return stat?.isDirectory() && stat.ino !== 0n ? `${stat.dev}:${stat.ino}` : null
  }

  beginStagedDraft(projectId: string, name: string) {
    managedFileName(name)
    const token = randomUUID()
    const paths = this.stagedDraftPaths(projectId, token, name)
    const payload: Record<string, string> = { projectId, token, name }
    const operation = this.beginOperation('staged-edit-draft', payload)
    try {
      fs.mkdirSync(paths.directory)
      const directoryIdentity = this.stagedDirectoryIdentity(paths.directory)
      if (directoryIdentity) {
        payload.directoryIdentity = directoryIdentity
        this.db.prepare('UPDATE pending_operations SET payload=? WHERE id=?').run(JSON.stringify(payload), operation)
      }
      return { operation, file: paths.file, directory: paths.directory }
    } catch (error) {
      this.finishStagedDraft(operation)
      throw error
    }
  }

  markStagedDraft(operation: string, fingerprint: string, sha256: string) {
    const row = this.db.prepare("SELECT payload FROM pending_operations WHERE id=? AND kind='staged-edit-draft'").get(operation) as { payload: string } | undefined
    if (!row) throw new Error('暂存记录已变化。')
    const payload = JSON.parse(row.payload) as Record<string, string>
    const { file, directory } = this.stagedDraftPaths(payload.projectId, payload.token, payload.name)
    const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
    // Filesystems without stable file identities retain the staging copy for review.
    if (!payload.directoryIdentity || stat?.ino === 0n) return
    if (!stat?.isFile() || stat.nlink !== 1n || !fingerprint || fileFingerprint(file) !== fingerprint ||
      this.stagedDirectoryIdentity(directory) !== payload.directoryIdentity || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error('暂存文件已变化，请重新保存。')
    }
    this.db.prepare('UPDATE pending_operations SET payload=? WHERE id=?')
      .run(JSON.stringify({ ...payload, fingerprint, sha256 }), operation)
  }

  private publishStagedDraft(source: string, target: string, operation: string, projectId: string, sha256: string) {
    const row = this.db.prepare("SELECT payload FROM pending_operations WHERE id=? AND kind='staged-edit-draft'").get(operation) as { payload: string } | undefined
    if (!row) throw new Error('暂存记录已变化。')
    const payload = JSON.parse(row.payload) as Record<string, string>
    const { file, directory } = this.stagedDraftPaths(projectId, payload.token, payload.name)
    const changed = '暂存文件已变化，请重新保存。'
    if (payload.projectId !== projectId || file !== source) throw new Error(changed)
    const before = fs.lstatSync(file, { bigint: true })
    if (!payload.directoryIdentity || !before.ino) return
    if (payload.directoryIdentity !== this.stagedDirectoryIdentity(directory) || payload.sha256 !== sha256 ||
      before.nlink !== 1n || !before.isFile() || fingerprintOf(before) !== payload.fingerprint) throw new Error(changed)
    try { fs.linkSync(file, target) }
    catch (error) {
      // FAT, exFAT and some network shares require an exclusive copy.
      if (['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EINVAL', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) return
      throw error
    }
    // Linking changes ctime. Check both names before dropping the temporary
    // one, so normal rollback sees a single owned file at the final path.
    const linked = fs.lstatSync(target, { bigint: true })
    const staged = fs.lstatSync(file, { bigint: true })
    const unchanged = (stat: fs.BigIntStats) => stat.isFile() && stat.dev === before.dev && stat.ino === before.ino &&
      stat.size === before.size && stat.mtimeNs === before.mtimeNs
    if (!unchanged(linked) || linked.nlink !== 2n || staged.nlink !== 2n ||
      fingerprintOf(staged) !== fingerprintOf(linked) || this.stagedDirectoryIdentity(directory) !== payload.directoryIdentity) {
      throw new Error(changed)
    }
    fs.unlinkSync(file)
    const current = fs.lstatSync(target, { bigint: true })
    if (!unchanged(current) || current.nlink !== 1n) throw new Error('产出文件已变化，请检查项目目录。')
    return current
  }

  private recoverStagedDraft(payload: Record<string, string>) {
    const { projectId, token, name, directoryIdentity, fingerprint, sha256 } = payload
    if (!id.safeParse(projectId).success || !id.safeParse(token).success) return false
    const project = this.db.prepare('SELECT folder FROM projects WHERE id=?').get(projectId)
    if (!project) return true
    const { root, directory, file } = this.stagedDraftPaths(projectId, token, name)
    if (!directoryIdentity || this.stagedDirectoryIdentity(directory) !== directoryIdentity) return true
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (stat) {
      // An incomplete copy or a replaced file remains available for review.
      const before = fileFingerprint(file)
      if (!stat.isFile() || stat.nlink !== 1 || !fingerprint || !sha256 || before !== fingerprint ||
        this.diskDigestForRelativePath(root, path.relative(root, file)) !== sha256 || fileFingerprint(file) !== before) {
        console.warn(`保留无法核对的产出暂存文件：${file}`)
        return true
      }
      this.stagedDraftPaths(projectId, token, name)
      const final = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
      if (this.stagedDirectoryIdentity(directory) !== directoryIdentity || !final?.isFile() ||
        final.nlink !== 1n || fingerprintOf(final) !== fingerprint) return true
      fs.unlinkSync(file)
    }
    // Only an empty directory owned by this operation can be removed.
    if (this.stagedDirectoryIdentity(directory) === directoryIdentity) {
      try { fs.rmdirSync(directory) }
      catch (error) { if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error }
    }
    return true
  }

  finishStagedDraft(operation: string) {
    try {
      const row = this.db.prepare("SELECT payload FROM pending_operations WHERE id=? AND kind='staged-edit-draft'").get(operation) as { payload: string } | undefined
      if (row && this.recoverStagedDraft(JSON.parse(row.payload))) this.endOperation(operation)
    } catch (error) { console.warn('产出暂存清理将在下次启动重试。', error) }
  }
  /** Items created before the file link existed are matched once by name within the matter. */
  private ensureItemTemplateLink() {
    const columns = this.db.prepare('PRAGMA table_info(items)').all() as Array<{ name: string }>
    if (columns.some(column => column.name === 'template_id')) return
    this.db.transaction(() => {
      this.db.exec('ALTER TABLE items ADD COLUMN template_id TEXT')
      const templates = new Map((this.db.prepare('SELECT id, name FROM templates').all() as Array<{ id: string; name: string }>).map(row => [row.id, row.name]))
      const links = this.db.prepare('SELECT event_id, template_id FROM event_templates ORDER BY rowid').all() as Array<{ event_id: string; template_id: string }>
      const items = this.db.prepare('SELECT id, event_id, name FROM items').all() as Array<{ id: string; event_id: string; name: string }>
      const claimed = new Set<string>()
      const update = this.db.prepare('UPDATE items SET template_id=? WHERE id=?')
      for (const item of items) {
        const matches = links.filter(link => link.event_id === item.event_id && templates.get(link.template_id) === item.name && !claimed.has(`${link.event_id}\0${link.template_id}`))
        if (matches.length !== 1) continue
        claimed.add(`${item.event_id}\0${matches[0].template_id}`)
        update.run(matches[0].template_id, item.id)
      }
    })()
  }
  close() { this.outputCheck?.abort(); this.db.close() }
  projectFolders(): string[] { return (this.db.prepare('SELECT folder FROM projects').all() as Array<{ folder: string }>).map(row => real(row.folder)) }
  /** A recursive delete under `directory` must not reach a storage root or another project. */
  private assertNothingManagedInside(directory: string, ownProject: string) {
    const roots = [this.dataDirectory, this.templateRoot, ...(this.projectRoot ? [this.projectRoot] : []), ...this.projectFolders()]
    const target = real(directory)
    if (roots.map(real).some(root => root !== real(ownProject) && isSameOrInside(root, target))) throw new Error('事项文件夹中包含存储位置或其他项目。请先在设置中把相关位置移出该事项文件夹')
  }
  /** Inspect the whole tree before moving it; only registered files can be removed. */
  private eventDirectoryManifest(eventId: string, root: string, directory: string, recordedDirectory = directory, destination = directory) {
    const owned = new Set<string>(), directories = new Set<string>()
    const rows = this.db.prepare(`
      SELECT a.path, e.id AS event_id, p.folder FROM attachments a
        JOIN items i ON i.id=a.item_id JOIN events e ON e.id=i.event_id JOIN projects p ON p.id=e.project_id
      UNION ALL SELECT o.path, o.event_id, p.folder FROM outputs o JOIN projects p ON p.id=o.project_id
      UNION ALL SELECT v.path, o.event_id, p.folder FROM output_versions v
        JOIN outputs o ON o.id=v.output_id JOIN projects p ON p.id=o.project_id
    `).all() as Array<{ path: string; event_id: string; folder: string }>
    for (const row of rows) {
      if (!row.path) continue
      const full = path.resolve(row.folder, row.path)
      if (recordedDirectory !== destination && isSameOrInside(full, destination)) {
        throw new Error('新日期目录中已有记录使用的文件，已停止改期。请先核对文件归属。')
      }
      if (!isSameOrInside(full, recordedDirectory) || full === recordedDirectory) continue
      if (path.isAbsolute(row.path) || row.event_id !== eventId || pathKey(row.folder) !== pathKey(root)) {
        throw new Error('事项文件夹中包含其他记录使用的文件。请先核对文件归属。')
      }
      const actual = path.join(directory, path.relative(recordedDirectory, full))
      owned.add(pathKey(actual))
      let parent = path.dirname(actual)
      while (parent !== directory && isSameOrInside(parent, directory)) {
        directories.add(pathKey(parent))
        parent = path.dirname(parent)
      }
    }
    const items = this.db.prepare('SELECT id FROM items WHERE event_id=?').all(eventId) as Array<{ id: string }>
    for (const item of items) directories.add(pathKey(path.join(directory, item.id)))
    const files: Record<string, string> = {}, dirs: string[] = []
    const visit = (dir: string) => {
      for (const name of fs.readdirSync(dir)) {
        const entry = path.join(dir, name), stat = fs.lstatSync(entry)
        const relative = path.relative(directory, entry)
        if (stat.isDirectory() && directories.has(pathKey(entry))) {
          dirs.push(relative)
          visit(entry)
        } else if (stat.isFile() && owned.has(pathKey(entry))) {
          if (stat.nlink > 1) throw new Error('事项文件与其他位置共享，已停止操作。请先核对文件归属。')
          const fingerprint = fileFingerprint(entry)
          if (!fingerprint) throw new Error('事项文件无法核对。请确认文件可读后重试。')
          files[relative] = fingerprint
        } else throw new Error('事项文件夹中有未登记的文件或文件夹。请先将其移出，再重试。')
      }
    }
    visit(directory)
    return JSON.stringify({ files, dirs })
  }
  /** Remove only unchanged files named in the journal. Unknown entries remain on disk. */
  private cleanEventDirectory(directory: string, manifest: string): boolean {
    const parsed = z.object({ files: z.record(z.string(), z.string()), dirs: z.array(z.string()) }).parse(JSON.parse(manifest))
    const allowedDirs = new Set(parsed.dirs.map(dir => pathKey(inside(directory, dir))))
    const allowedFiles = new Map(Object.entries(parsed.files).map(([file, fingerprint]) => [pathKey(inside(directory, file)), fingerprint]))
    const visit = (dir: string): boolean => {
      for (const name of fs.readdirSync(dir)) {
        const entry = path.join(dir, name), stat = fs.lstatSync(entry)
        if (stat.isDirectory() && allowedDirs.has(pathKey(entry))) {
          if (!visit(entry)) return false
        } else if (!stat.isFile() || stat.nlink > 1 || !allowedFiles.has(pathKey(entry)) ||
          fileFingerprint(entry) !== allowedFiles.get(pathKey(entry))) return false
      }
      return true
    }
    if (!visit(directory)) return false
    for (const [file, fingerprint] of Object.entries(parsed.files)) {
      const target = inside(directory, file)
      const stat = fs.lstatSync(target, { throwIfNoEntry: false })
      if (stat && (!stat.isFile() || stat.nlink > 1 || fileFingerprint(target) !== fingerprint)) return false
      unlinkProjectFile(target)
    }
    for (const dir of [...parsed.dirs].sort((a, b) => b.length - a.length)) {
      try { fs.rmdirSync(inside(directory, dir)) } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false
      }
    }
    try { fs.rmdirSync(directory); return true } catch { return false }
  }
  private get<K extends TableWithId>(table: K, value: string): WorkspaceTables[K] {
    id.parse(value)
    const result = this.db.prepare<[string], WorkspaceTables[K]>(`SELECT * FROM ${activeSource(table)} WHERE id = ?`).get(value)
    if (!result) throw new Error('记录不存在，请刷新后重试')
    return result
  }
  private all<K extends keyof WorkspaceSources>(table: K) {
    return this.db.prepare<[], WorkspaceSources[K]>(`SELECT * FROM ${table} ORDER BY rowid`).all()
  }
  private projectForItem(value: string) {
    const item = this.get('items', value)
    const event = this.get('events', item.event_id)
    return { item, event, project: this.get('projects', event.project_id) }
  }
  private root(project: ProjectFolder): string {
    if (!folderPresent(project.folder)) throw new Error('项目文件夹已失效，请先重新定位项目目录')
    const root = directory(project.folder)
    if (!matchesProjectMarker(root, project.id)) throw new Error('目录与项目不匹配，请重新定位原项目文件夹')
    return root
  }
  private atomic<T>(action: (files: RollbackEntry[], dirs: RollbackEntry[]) => T): T {
    const files: RollbackEntry[] = [], dirs: RollbackEntry[] = []
    try { return this.db.transaction(() => action(files, dirs))() }
    catch (error) {
      const retained: string[] = []
      const rollback = (entry: RollbackEntry, directory: boolean) => {
        try {
          if (!removeCreatedEntry(entry, directory)) retained.push(entry.path)
        } catch (failure) {
          if ((failure as NodeJS.ErrnoException).code !== 'ENOENT') retained.push(entry.path)
        }
      }
      for (const file of files.reverse()) rollback(file, false)
      for (const dir of dirs.reverse()) {
        if (!retained.some(file => isSameOrInside(file, dir.path))) rollback(dir, true)
      }
      if (retained.length) throw new Error(`${error instanceof Error ? error.message : error}；已保留无法安全清理的文件或目录，请检查：${retained.join('、')}`, { cause: error })
      throw error
    }
  }
  private mkdir(root: string, relative: string, dirs: RollbackEntry[]) {
    let current = root
    for (const part of relative.split(path.sep)) {
      current = inside(root, path.relative(root, path.join(current, part)))
      if (!fs.existsSync(current)) { fs.mkdirSync(current); trackCreated(dirs, current) }
      else if (!fs.statSync(current).isDirectory()) throw new Error('目标路径被同名文件占用')
    }
    return current
  }
  private reservedProjectPaths(
    projectId: string,
    root: string,
    exclude: PathExclusions = {}
  ): Set<string> {
    const reserved = new Set<string>()
    const add = (relPath: unknown) => {
      if (typeof relPath !== 'string' || !relPath) return
      try { reserved.add(pathKey(inside(root, relPath))) } catch { /* Ignore invalid or legacy paths. */ }
    }
    const excludedAttachment = (id: string | null) =>
      id !== null && (id === exclude.attachmentId || exclude.attachmentIds?.has(id))
    const versionRows = this.db.prepare(
      `SELECT v.id, v.output_id, v.attachment_id, v.path FROM output_versions v JOIN outputs o ON o.id = v.output_id WHERE o.project_id=? AND v.path != '' AND v.source != 'deleted'`
    ).all(projectId) as Pick<VersionRow, 'id' | 'output_id' | 'attachment_id' | 'path'>[]
    for (const row of versionRows) {
      if (exclude.entireOutputId && row.output_id === exclude.entireOutputId) continue
      if (exclude.versionId && row.id === exclude.versionId) continue
      if (excludedAttachment(row.attachment_id)) continue
      add(row.path)
    }
    const outputRows = this.db.prepare(
      `SELECT id, attachment_id, path FROM outputs WHERE project_id=? AND path != ''`
    ).all(projectId) as Pick<OutputRow, 'id' | 'attachment_id' | 'path'>[]
    for (const row of outputRows) {
      if (exclude.entireOutputId && row.id === exclude.entireOutputId) continue
      if (exclude.outputCurrentId && row.id === exclude.outputCurrentId) continue
      if (excludedAttachment(row.attachment_id)) continue
      add(row.path)
    }
    const attachmentRows = this.db.prepare(
      `SELECT a.id, a.path FROM attachments a JOIN items i ON i.id = a.item_id JOIN events e ON e.id = i.event_id WHERE e.project_id=? AND a.path != ''`
    ).all(projectId) as Pick<WorkspaceTables['attachments'], 'id' | 'path'>[]
    for (const row of attachmentRows) {
      if (excludedAttachment(row.id)) continue
      add(row.path)
    }
    return reserved
  }
  private copy(
    source: string,
    targetDir: string,
    files: RollbackEntry[],
    targetName = path.basename(source),
    reservedPaths?: ReadonlySet<string>,
    publish?: (target: string) => fs.BigIntStats | undefined
  ): string {
    if (!present(source)) throw new Error(`来源文件不存在：${path.basename(source)}`)
    const original = safeFileName(targetName)
    for (let n = 0; n < 10000; n++) {
      const target = path.join(targetDir, n ? numberedFileName(original, n) : original)
      if (reservedPaths?.has(pathKey(target)) || fs.existsSync(target)) continue
      try {
        const created = publish?.(target)
        if (created) {
          files.push({ path: target, created })
          return target
        }
        this.copyFile(source, target, fs.constants.COPYFILE_EXCL)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
        // A failed copy does not prove ownership of anything now at the target.
        files.push({ path: target })
        throw error
      }
      trackCreated(files, target)
      return target
    }
    throw new Error('重名文件过多，请整理目标目录')
  }
  listTemplates(): Template[] {
    const assets = groupBy(this.all('assets'), 'template_id')
    const metadata = new Map(this.all('library_meta').map(m => [m.template_id, m]))
    return this.all('templates').map(t => ({ id: t.id, name: t.name, purpose: metadata.get(t.id)?.purpose ?? '', categoryId: metadata.get(t.id)?.category_id ?? null, assets: (assets.get(t.id) ?? []).map(a => {
      let exists = false
      try { exists = present(inside(this.templateRoot, a.path)) } catch { /* Keep unavailable assets visible. */ }
      return { id: a.id, name: a.name, path: a.path, exists }
    }) })) as Template[]
  }
  snapshot(): Snapshot {
    const allEvents = groupBy(this.all('active_events'), 'project_id'), allItems = groupBy(this.all('active_items'), 'event_id'), attachments = groupBy(this.all('active_attachments'), 'item_id')
    const tasks = groupBy(this.all('active_document_tasks'), 'item_id')
    // Keep recorded times for visible records, including those restored from the removal journal.
    // Older workspaces have no reliable creation dates. Only expose recorded actions.
    const activity = new Map(this.db.prepare<[], { id: string; recorded_at: string }>(`
      SELECT p.id, a.recorded_at FROM active_projects p JOIN activity_times a ON a.project_id=p.id
      UNION ALL
      SELECT e.id, a.recorded_at FROM active_events e JOIN activity_times a ON a.event_id=e.id
      UNION ALL
      SELECT t.id, a.recorded_at FROM active_document_tasks t JOIN activity_times a ON a.task_id=t.id
    `).all().map(row => [row.id, row.recorded_at] as const))
    const links = linearProjectLinks(this.db)
    const issueLinks = linearIssueLinks(this.db)
    const eventTemplates = groupBy(this.all('event_templates'), 'event_id')
    // Outputs and their versions also appear as attachments. Share their checks only for this snapshot.
    const fileStates = new Map<string, ListedFileState>()
    const outputs = this.loadOutputs(undefined, undefined, fileStates)
    const projects: Project[] = this.all('active_projects').map(p => {
      let folderExists = false
      try { this.root(p); folderExists = true } catch { /* A replaced directory is not the original project. */ }
      return {
      linear: links.get(p.id), urgency: p.urgency, plannedStart: p.planned_start, targetDate: p.target_date, id: p.id, createdAt: activity.get(p.id), name: p.name, customer: p.customer, contact: p.contact, owner: p.owner, note: p.note, folder: p.folder, folderExists,
      events: (allEvents.get(p.id) ?? []).map(e => ({
        linear: issueLinks.get(e.id), urgency: e.urgency, deadline: e.deadline, id: e.id, createdAt: activity.get(e.id), projectId: p.id, templateId: e.template_id, templateIds: (eventTemplates.get(e.id) ?? []).map(link => link.template_id), name: e.name, date: e.date, owner: e.owner,
        items: (allItems.get(e.id) ?? []).map(i => ({
          id: i.id, eventId: e.id, name: i.name, note: i.note, templateId: i.template_id ?? null, tasks: (tasks.get(i.id) ?? []).sort((a,b) => a.position - b.position).map(task => ({ id: task.id, completedAt: activity.get(task.id), itemId: i.id, name: task.name, done: Boolean(task.done), position: task.position })),
          attachments: (attachments.get(i.id) ?? []).map(a => {
            let exists = false
            try {
              exists = folderExists && (fileStates.get(listedFileKey(p.folder, a.path))?.exists
                ?? Boolean(listedFileStat(p.folder, descendant(p.folder, a.path, '项目'))?.isFile()))
            } catch { /* Invalid or inaccessible attachments are shown as missing. */ }
            return { id: a.id, itemId: i.id, name: a.name, path: a.path, createdAt: a.created_at, exists }
          })
        }))
      }))
    }})
    for (const project of projects) for (const event of project.events) for (const item of event.items) {
      if (!item.attachments.some(a => a.exists)) for (const task of item.tasks ?? []) if (task.position === 0) task.done = false
    }
    const removed = listRemovedRecords(this.db).map(record => {
      const project = links.get(record.projectId)
      const source = record.kind === 'project' ? project : record.kind === 'event' ? issueLinks.get(record.targetId) : undefined
      if (project && source) record.linear = { workspaceId: project.workspaceId, externalId: source.externalId }
      return record
    })
    return { projects, removed, templates: this.listTemplates(), categories: this.all('library_categories'), pendingView: this.reconcilePendingView(), editSessions: this.listEditSessions(), outputs }
  }
  savePendingView(input: unknown): PendingViewState {
    const normalized = this.normalizePendingView(input)
    this.writePreference(PENDING_VIEW_PREFERENCE_KEY, serializePendingViewState(normalized))
    return normalized
  }
  private preference(key: string) {
    const row = this.db.prepare('SELECT value FROM preferences WHERE key=?').get(key) as { value: string } | undefined
    return row?.value ?? null
  }
  private writePreference(key: string, value: string) {
    this.db.prepare('INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)').run(key, value)
  }
  /** Single-file snapshot of this open connection, including commits that are still only in the WAL. */
  backupDatabase(destination: string) {
    if (!destination.trim()) throw new Error('请指定备份文件')
    const target = path.resolve(destination)
    const live = path.resolve(this.db.name)
    if (target === live || target === `${live}-wal` || target === `${live}-shm`) throw new Error('不能覆盖正在使用的数据库文件')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const image = this.db.serialize()
    if (!image?.byteLength) throw new Error('无法生成数据库备份')
    const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`)
    fs.writeFileSync(temporary, image)
    try { fs.renameSync(temporary, target) }
    catch (error) {
      fs.rmSync(temporary, { force: true })
      throw error
    }
  }
  private normalizePendingView(raw: unknown) {
    const state = parsePendingViewState(raw)
    const projectIds = (this.db.prepare('SELECT id FROM active_projects').all() as Array<{ id: string }>).map(row => row.id)
    const event = state.filter.eventId
      ? this.db.prepare('SELECT project_id FROM active_events WHERE id=?').get(state.filter.eventId) as { project_id: string } | undefined
      : undefined
    return normalizePendingViewState(state, { projectIds, eventProjectId: event?.project_id })
  }
  private reconcilePendingView(): PendingViewState {
    const raw = this.preference(PENDING_VIEW_PREFERENCE_KEY)
    const normalized = this.normalizePendingView(raw)
    const serialized = serializePendingViewState(normalized)
    if (raw !== null && raw !== serialized) this.writePreference(PENDING_VIEW_PREFERENCE_KEY, serialized)
    return normalized
  }
  deleteLibraryFile(value: string) {
    this.get('templates', value)
    if (this.db.prepare('SELECT 1 FROM event_templates WHERE template_id=? LIMIT 1').get(value)) throw new Error('文件已被事项使用，不能删除')
    this.db.prepare('DELETE FROM templates WHERE id=?').run(value)
  }
  importLibraryFile(value: string, sources: string[]) {
    this.get('templates', value)
    if (sources.length !== 1) throw new Error('每个文件模板只能导入一份文件')
    if (this.db.prepare('SELECT 1 FROM assets WHERE template_id=? LIMIT 1').get(value)) throw new Error('请先移除原模板文件记录，再导入新文件')
    if (!folderPresent(this.templateRoot)) throw new Error('模板存储位置当前不可用，请连接所在磁盘或在设置中重新选择')
    if (this.templateMoveInProgress) throw new Error('模板正在迁移到新位置，请等待完成后再导入')
    this.atomic((files, dirs) => {
      const target = this.mkdir(this.templateRoot, value, dirs)
      for (const source of sources) {
        const copied = this.copy(source, target, files, managedFileName(path.basename(source)))
        this.db.prepare('INSERT INTO assets VALUES (?, ?, ?, ?)').run(randomUUID(), value, path.basename(source), path.relative(this.templateRoot, copied))
      }
    })
  }
  removeTemplateAsset(value: string) { this.get('assets', value); this.db.prepare('DELETE FROM assets WHERE id=?').run(value) }
  private reservedTemplateExportPaths(destination: string) {
    if (destination.split(path.sep).some(part => part.toLowerCase() === '.workpack')) {
      throw new Error('请选择项目内部数据目录以外的文件夹。')
    }
    const reserved = new Set<string>()
    // Exporting into another template's folder must not replace a missing
    // source with a different template that happens to share its file name.
    const library = fs.realpathSync.native(this.templateRoot)
    if (isSameOrInside(destination, library)) {
      const assets = this.db.prepare<[], { path: string }>('SELECT path FROM assets')
      for (const asset of assets.iterate()) {
        try { reserved.add(pathKey(descendant(library, asset.path, '模板'))) } catch { /* Invalid legacy path. */ }
      }
    }
    // A stored root can be an alias (e.g. a Windows short path). Look for
    // markers along this path instead of probing every potentially offline disk.
    const ancestors = new Map<string, string>()
    for (let folder = destination; ; folder = path.dirname(folder)) {
      const id = projectMarkerId(path.join(folder, '.workpack-project.json'), 4096)
      if (typeof id === 'string') ancestors.set(id, folder)
      if (path.dirname(folder) === folder) break
    }
    const projects = this.db.prepare<[], { id: string; folder: string }>('SELECT id, folder FROM projects')
    for (const project of projects.iterate()) {
      const alias = ancestors.get(project.id)
      const root = isSameOrInside(destination, project.folder) ? project.folder
        : alias && sameEntry(alias, project.folder) ? alias : undefined
      if (!root) continue
      for (const file of this.reservedProjectPaths(project.id, root)) reserved.add(file)
    }
    return reserved
  }
  exportTemplates(values: string[], destination: string) {
    z.array(id).min(1).max(1000).parse(values)
    const root = fs.realpathSync.native(directory(destination))
    const reserved = this.reservedTemplateExportPaths(root)
    return this.atomic((files) => {
      for (const value of [...new Set(values)]) {
        const asset = this.get('assets', value)
        const source = inside(this.templateRoot, asset.path)
        const copied = this.copy(source, root, files, path.basename(source), reserved)
        reserved.add(pathKey(copied))
      }
      return files.length
    })
  }
  linearImportHistory(projectId: string, before: number | null) {
    return importHistory(this.db, projectId, before)
  }
  linearIssueSource(eventId: string) {
    return linearIssueDetails(this.db, eventId)
  }
  importLinearIssues(projectId: string, source: { workspaceId: string; retry?: boolean; rows: { issue: LinearIssue; values: LinearIssueFields }[] }) {
    return importLinearIssues(this.db, projectId, source, values => this.createLibraryEvent({
      ...values, projectId, date: '', templateIds: []
    }))
  }
  linearProjectSource(projectId: string) {
    return linearProjectDetails(this.db, projectId)
  }

  // SQLite NOCASE only folds ASCII. Match the Linear preview without changing stored names.
  hasLinearProjectNameConflict(name: string, exceptId?: string) {
    return this.linearProjectNameConflict(name, exceptId) !== undefined
  }

  private linearProjectNameConflict(name: string, exceptId?: string) {
    const key = normalizeSearchText(name.trim())
    const projects = this.db.prepare<[], { id: string; name: string }>(`
      SELECT p.id, p.name FROM projects p LEFT JOIN active_projects a ON a.id = p.id
      ORDER BY a.id IS NULL, p.id
    `)
    for (const row of projects.iterate()) {
      if (row.id !== exceptId && normalizeSearchText(row.name) === key) return row.id
    }
  }

  private checkRemovedProject(id: string) {
    if (!this.db.prepare('SELECT 1 FROM active_projects WHERE id=?').get(id)) {
      throw new Error('同名项目在「已移除」中。请恢复该项目，或更换项目名称。')
    }
  }

  // Offline and recoverable projects still own their folders, including case variants on Windows.
  private assertProjectFolderAvailable(folder: string, exceptId?: string) {
    const key = pathKey(folder)
    const projects = this.db.prepare<[], { id: string; folder: string }>('SELECT id, folder FROM projects')
    for (const row of projects.iterate()) {
      if (row.id === exceptId || pathKey(row.folder) !== key) continue
      this.checkRemovedProject(row.id)
      if (exceptId) throw new Error('该目录已由其他项目使用。请先重新定位原项目，或更换项目名称。')
      throw new Error('本地已有同名项目，请更换项目名称。')
    }
  }

  importLinearProject(request: LinearProjectImport, source: LinearProjectSource) {
    const previous = existingLinearProject(this.db, source.workspaceId, source.project.id)
    if (previous) {
      if (request.action === 'link' && previous !== request.localId) throw new Error('该来源已关联其他本地项目。')
      return previous
    }
    if (request.action === 'link') {
      this.get('projects', request.localId)
      linkLinearProject(this.db, request.localId, source)
      return request.localId
    }
    const projectName = safeName(request.values.name)
    const conflict = this.linearProjectNameConflict(projectName)
    if (conflict) {
      this.checkRemovedProject(conflict)
      throw new Error('本地已有同名项目，请选择关联已有项目，或填写其他名称。')
    }
    return this.saveProject({ ...request.values, contact: '', note: '' }, source)
  }

  saveProject(input: unknown, source?: LinearProjectSource): string {
    const data = projectSchema.parse(input), projectName = safeName(data.name)
    if (!data.id) {
      checkNewWindowsName(projectName)
      const projectParent = this.projectRoot
      if (!projectParent) throw new Error('请先选择项目上级文件夹')
      if (!folderPresent(projectParent)) throw new Error('项目存储位置当前不可用，请连接所在磁盘或在设置中重新选择')
      const root = path.join(directory(projectParent), projectName), projectId = randomUUID()
      this.atomic((files, dirs) => {
        this.assertProjectFolderAvailable(root)
        try { fs.mkdirSync(root) }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          throw new Error('项目目录下已有同名文件或文件夹，请更换项目名称。', { cause: error })
        }
        trackCreated(dirs, root)
        const marker = path.join(root, '.workpack-project.json')
        fs.writeFileSync(marker, JSON.stringify({ id: projectId, version: 1 }), { flag: 'wx' }); trackCreated(files, marker)
        this.db.prepare('INSERT INTO projects (id,name,customer,contact,owner,note,folder,template_ids,planned_start,target_date,urgency) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(projectId, projectName, data.customer, data.contact, data.owner, data.note, root, '[]', data.plannedStart ?? '', data.targetDate ?? '', data.urgency ?? 'none')
        if (source) linkLinearProject(this.db, projectId, source)
      })
      return projectId
    } else {
      const previous = this.get('projects', data.id), oldRoot = this.root(previous)
      if (projectName !== previous.name) checkNewWindowsName(projectName)
      const start = data.plannedStart ?? previous.planned_start, target = data.targetDate ?? previous.target_date
      if (start && target && start > target) throw new Error('目标完成日期不能早于计划开始日期')
      // A relocated folder can carry an external name. Only an explicit project rename should move it.
      const newRoot = projectName === previous.name ? oldRoot : path.join(path.dirname(oldRoot), projectName)
      let renamed = false, operation: string | null = null
      try {
        if (newRoot !== oldRoot) {
          this.assertProjectFolderAvailable(newRoot, previous.id)
          // A case-only change on a case-insensitive disk resolves to the project's own folder.
          if (fs.existsSync(newRoot) && !sameEntry(newRoot, oldRoot)) throw new Error('目标目录已存在，请使用其他项目名称')
          this.settleEventMoves(previous.id, oldRoot)
          operation = this.beginOperation('rename-project', { projectId: data.id, root: path.dirname(oldRoot), from: oldRoot, to: newRoot })
          fs.renameSync(oldRoot, newRoot); renamed = true
        }
        this.atomic(() => {
          this.db.prepare('UPDATE projects SET name=?, customer=?, contact=?, owner=?, note=?, folder=?, planned_start=COALESCE(?,planned_start), target_date=COALESCE(?,target_date), urgency=COALESCE(?,urgency) WHERE id=?').run(projectName, data.customer, data.contact, data.owner, data.note, newRoot, data.plannedStart ?? null, data.targetDate ?? null, data.urgency ?? null, data.id)
          markEditedProjectFields(this.db, previous.id, {
            name: previous.name, customer: previous.customer, owner: previous.owner,
            plannedStart: previous.planned_start, targetDate: previous.target_date, urgency: previous.urgency
          })
          this.endMoves('rename-project', previous.id, newRoot)
        })
      } catch (error) {
        if (renamed) {
          try { fs.renameSync(newRoot, oldRoot) }
          catch { throw new Error(`保存失败且目录名称未能还原，下次启动时会自动还原：${newRoot}`) }
        }
        if (operation) this.endOperation(operation)
        throw error
      }
      return data.id
    }
  }
  removalContext(value: unknown) {
    const { kind, targetId, expectedVersionId } = z.object({
      kind: z.enum(['project', 'event', 'item', 'output']), targetId: id, expectedVersionId: id.nullable().optional()
    }).strict().parse(value)
    if (kind === 'output') {
      const output = this.get('outputs', targetId)
      const current = this.db.prepare('SELECT id FROM output_versions WHERE output_id=? AND version=?')
        .get(targetId, output.current_version) as { id: string } | undefined
      if (expectedVersionId !== (current?.id ?? null)) throw new Error('当前产出版本已变化，请刷新后再移除。')
      return { kind, targetId, projectId: output.project_id, eventId: output.event_id, column: null }
    }
    const column = { project: 'project_id', event: 'event_id', item: 'item_id' } as const
    const eventId = kind === 'project' ? null : kind === 'event' ? targetId : this.get('items', targetId).event_id
    const projectId: string = eventId ? this.get('events', eventId).project_id : this.get('projects', targetId).id
    return { kind, targetId, column: column[kind], projectId, eventId }
  }
  private hasOutputs(column: 'project_id' | 'event_id' | 'item_id', value: string) {
    // Include independently removed descendants so an ancestor cannot be deleted underneath them.
    return Boolean(this.db.prepare(`SELECT 1 FROM outputs WHERE ${column}=? LIMIT 1`).get(value))
  }
  removeRecord(value: unknown) {
    this.db.transaction(() => {
      const { kind, targetId, column, projectId, eventId } = this.removalContext(value)
      if ((kind === 'output' || kind === 'project') &&
          this.db.prepare('SELECT 1 FROM output_git_heads WHERE project_id=? AND pending IS NOT NULL').get(projectId)) {
        throw new Error('项目还有待完成的版本保存操作，请在工作台重试恢复。')
      }
      if (kind === 'output') {
        const files = this.db.prepare<[string, string], { file: string }>(`
          SELECT attachment_id AS file FROM outputs WHERE id=? AND attachment_id IS NOT NULL
          UNION SELECT attachment_id FROM output_versions WHERE output_id=? AND attachment_id IS NOT NULL
        `).all(targetId, targetId)
        this.assertNoDrafts(files.map(row => row.file), targetId)
      } else {
        this.assertNoOwnedDrafts(column, targetId)
        if (!this.hasOutputs(column, targetId)) throw new Error('产出已变化，请刷新后重试。')
      }
      this.db.prepare(`INSERT INTO record_removals(id, kind, target_id, project_id, event_id, removed_at)
        VALUES(?, ?, ?, ?, ?, ?)`).run(randomUUID(), kind, targetId, projectId, eventId, new Date().toISOString())
      this.reconcilePendingView()
    })()
  }
  restoreRecord(removalId: string) {
    this.db.transaction(() => {
      id.parse(removalId)
      const entry = listRemovedRecords(this.db).find(row => row.id === removalId)
      if (!entry) throw new Error('移除记录已变化，请刷新后重试。')
      if (entry.blockedBy) {
        const parent = { project: '项目', event: '事项', item: '文件项' }[entry.blockedBy]
        throw new Error(`请先恢复所属${parent}。`)
      }
      this.db.prepare('UPDATE record_removals SET restored_at=? WHERE id=? AND restored_at IS NULL')
        .run(new Date().toISOString(), removalId)
    })()
  }
  private assertDeletable(column: 'project_id' | 'event_id' | 'item_id', value: string) {
    this.assertNoOwnedDrafts(column, value)
    this.assertNoFinals(column, value)
    if (this.hasOutputs(column, value)) throw new Error('已有产出，请刷新后使用移除功能保留历史。')
  }
  private assertNoFinals(column: 'project_id' | 'event_id' | 'item_id', id: string) {
    const selected = this.db.prepare(`SELECT o.name FROM outputs o WHERE o.${column}=? AND
      (SELECT version_id FROM output_final_changes WHERE output_id=o.id ORDER BY sequence DESC LIMIT 1) IS NOT NULL LIMIT 1`)
      .get(id) as { name: string } | undefined
    if (selected) throw new Error(`“${selected.name}”已有最终版。请先在版本列表取消指定，再删除。`)
  }
  private assertNoOwnedDrafts(column: 'project_id' | 'event_id' | 'item_id', id: string) {
    const owner = column === 'project_id' ? 'e.project_id' : column === 'event_id' ? 'i.event_id' : 'i.id'
    const draft = this.db.prepare(`SELECT 1 FROM edit_sessions s
      JOIN items i ON i.id=s.item_id JOIN events e ON e.id=i.event_id
      WHERE ${owner}=? OR s.${column}=? LIMIT 1`).get(id, id)
    if (draft) throw new Error('还有未处理的草稿。请先保存到项目或放弃草稿。')
  }
  deleteProject(value: string) {
    this.assertDeletable('project_id', value)
    const project = this.get('projects', value)
    if (this.db.prepare('SELECT 1 FROM output_git_heads WHERE project_id=? AND pending IS NOT NULL').get(project.id)) {
      throw new Error('项目仍有版本正在保存或等待恢复，请稍后重试。')
    }
    this.db.transaction(() => {
      const events = this.db.prepare('SELECT id FROM events WHERE project_id=?').all(project.id) as Array<{ id: string }>
      for (const event of events) {
        const items = this.db.prepare('SELECT id FROM items WHERE event_id=?').all(event.id) as Array<{ id: string }>
        for (const item of items) this.db.prepare('DELETE FROM attachments WHERE item_id=?').run(item.id)
        this.db.prepare('DELETE FROM items WHERE event_id=?').run(event.id)
      }
      this.db.prepare('DELETE FROM events WHERE project_id=?').run(project.id)
      this.db.prepare('DELETE FROM projects WHERE id=?').run(project.id)
    })()
    this.reconcilePendingView()
  }
  private validEventMove(p: Record<string, string>, folder: string, date: string) {
    if (p.root !== folder || p.from === p.to || !id.safeParse(p.eventId).success) return false
    const suffix = `_${p.eventId}`
    const committed = path.join(folder, '事项', date + suffix)
    return [p.from, p.to].includes(committed) && [p.from, p.to].every(dir => {
      if (typeof dir !== 'string' || !dir.endsWith(suffix)) return false
      const value = path.basename(dir).slice(0, -suffix.length)
      return (value === '' || dateSchema.safeParse(value).success) && dir === path.join(folder, '事项', value + suffix)
    })
  }
  private recoverEventMove(p: Record<string, string>) {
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
    this.assertNothingManagedInside(to, p.root)
    this.eventDirectoryManifest(p.eventId, p.root, to, from)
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
      const p = JSON.parse(move.payload)
      // Retrying the same date can commit the existing folder without moving a locked directory twice.
      if (retry && p.to === retry.to && this.validEventMove(p, folder, move.date) &&
        !fs.lstatSync(p.from, { throwIfNoEntry: false }) && folderPresent(p.to)) continue
      if (!this.recoverEventMove(p)) throw new Error('事项改期尚未恢复，请先核对原日期和新日期的文件夹。')
      this.endOperation(move.id)
    }
  }
  private relocateEventMoves(projectId: string, previous: string, folder: string) {
    const moves = this.pendingEventMoves(projectId)
    const update = this.db.prepare('UPDATE pending_operations SET payload=? WHERE id=?')
    const relocated = []
    for (const move of moves) {
      const p = JSON.parse(move.payload)
      if (!this.validEventMove(p, previous, move.date)) continue
      const payload = JSON.stringify({ ...p, root: folder, from: path.join(folder, '事项', path.basename(p.from)),
        to: path.join(folder, '事项', path.basename(p.to)) })
      update.run(payload, move.id)
      relocated.push({ ...move, payload })
    }
    return relocated
  }
  relocateProject(value: string, destination: string) {
    const project = this.get('projects', value), folder = directory(destination)
    if (folder === path.parse(folder).root || !matchesProjectMarker(folder, project.id)) throw new Error('请选择原项目文件夹，所选目录的项目标记不匹配')
    let moves: PendingEventMove[] = []
    this.db.transaction(() => {
      this.assertProjectFolderAvailable(folder, project.id)
      this.db.prepare('UPDATE projects SET folder=? WHERE id=?').run(folder, project.id)
      // The user has identified the project. A stale rename must not move another folder on recovery.
      this.db.prepare("DELETE FROM pending_operations WHERE kind='rename-project' AND json_extract(payload, '$.projectId')=?").run(project.id)
      moves = this.relocateEventMoves(project.id, project.folder, folder)
    })()
    // A crash before the folder repair leaves the new paths ready for startup recovery.
    this.recoverOperations(moves)
  }
  activeEditSessionIds(projectId: string): Set<string> {
    this.get('projects', projectId)
    const rows = this.db.prepare('SELECT id FROM edit_sessions WHERE project_id=?').all(projectId) as { id: string }[]
    return new Set(rows.map(row => row.id.toLowerCase()))
  }
  projectPath(value: string) { return this.root(this.get('projects', value)) }
  updateEvent(input: unknown) {
    const data = eventUpdateSchema.parse(input), event = this.get('events', data.id)
    if (event.project_id !== data.projectId) throw new Error('事项所属项目不能修改')
    const project = this.get('projects', data.projectId), root = this.root(project)
    const linked = this.db.prepare('SELECT 1 FROM event_templates WHERE event_id=? AND template_id=?')
    const templates = (data.addTemplateIds ?? [])
      .filter(templateId => !linked.get(event.id, templateId))
      .map(templateId => this.get('templates', templateId))
    const oldDir = inside(root, path.join('事项', `${event.date}_${event.id}`))
    const newDir = inside(root, path.join('事项', `${data.date}_${event.id}`))
    if (oldDir !== newDir) this.settleEventMoves(project.id, root, { eventId: event.id, to: newDir })
    // The folder can already carry the new date when an earlier save stopped before its records were written.
    const movedEarlier = oldDir !== newDir && !fs.existsSync(oldDir) && folderPresent(newDir)
    let renamed = false, operation: string | null = null
    try {
      if (oldDir !== newDir && fs.existsSync(oldDir)) {
        if (fs.existsSync(newDir)) throw new Error('新的事项日期目录已存在，请使用其他日期')
        this.assertNothingManagedInside(oldDir, root)
        this.eventDirectoryManifest(event.id, root, oldDir, oldDir, newDir)
        operation = this.beginOperation('move-event', { eventId: event.id, root, from: oldDir, to: newDir })
        fs.renameSync(oldDir, newDir)
        renamed = true
      }
      if (movedEarlier) {
        this.assertNothingManagedInside(newDir, root)
        this.eventDirectoryManifest(event.id, root, newDir, oldDir)
      }
      this.atomic(() => {
        if (renamed || movedEarlier) {
          const attachments = this.db.prepare('SELECT a.* FROM attachments a JOIN items i ON i.id=a.item_id WHERE i.event_id=?').all(data.id) as WorkspaceTables['attachments'][]
          for (const attachment of attachments) {
            const current = path.resolve(root, attachment.path)
            if (!isSameOrInside(current, oldDir)) continue
            this.db.prepare('UPDATE attachments SET path=? WHERE id=?').run(path.relative(root, inside(newDir, path.relative(oldDir, current))), attachment.id)
          }
          const outputs = this.db.prepare('SELECT id, path FROM outputs WHERE event_id=?').all(data.id) as { id: string; path: string }[]
          for (const output of outputs) {
            const current = path.resolve(root, output.path)
            if (!isSameOrInside(current, oldDir)) continue
            this.db.prepare('UPDATE outputs SET path=? WHERE id=?').run(path.relative(root, inside(newDir, path.relative(oldDir, current))), output.id)
          }
          const versions = this.db.prepare('SELECT v.id, v.path FROM output_versions v JOIN outputs o ON o.id=v.output_id WHERE o.event_id=?').all(data.id) as { id: string; path: string }[]
          for (const version of versions) {
            const current = path.resolve(root, version.path)
            if (!isSameOrInside(current, oldDir)) continue
            this.db.prepare('UPDATE output_versions SET path=? WHERE id=?').run(path.relative(root, inside(newDir, path.relative(oldDir, current))), version.id)
          }
        }
        this.db.prepare('UPDATE events SET name=?, date=?, owner=?, deadline=COALESCE(?,deadline), urgency=COALESCE(?,urgency) WHERE id=?').run(data.name, data.date, data.owner, data.deadline ?? null, data.urgency ?? null, data.id)
        markEditedIssueFields(this.db, data.id, { name: event.name, owner: event.owner, deadline: event.deadline, urgency: event.urgency })
        if (templates.length) {
          this.addEventTemplateItems(data.id, templates)
          this.db.prepare("UPDATE events SET template_id=? WHERE id=? AND template_id=''").run(templates[0].id, data.id)
        }
        this.endMoves('move-event', data.id, newDir)
      })
    } catch (error) {
      if (renamed) {
        try { fs.renameSync(newDir, oldDir) }
        catch { throw new Error(`事项保存失败且附件目录未能还原，下次启动时会自动还原：${newDir}`) }
      }
      if (operation) this.endOperation(operation)
      throw error
    }
  }
  deleteEvent(value: string) {
    this.assertDeletable('event_id', value)
    const event = this.get('events', value), project = this.get('projects', event.project_id)
    let root: string | null = null
    try { root = this.root(project) } catch { /* Records can still be removed when the project folder is gone. */ }
    const draftDirs = root ? this.draftDirectoriesFor('event_id', event.id, root) : []
    const eventsDir = root ? inside(root, '事项') : null
    const eventDir = eventsDir ? inside(eventsDir, `${event.date}_${event.id}`) : null
    const trash = eventDir ? inside(eventsDir!, `.deleting_${event.id}`) : null
    let moved = false, operation: string | null = null
    let manifest: string | null = null
    if (eventDir && trash && fs.existsSync(eventDir)) {
      this.assertNothingManagedInside(eventDir, root!)
      manifest = this.eventDirectoryManifest(event.id, root!, eventDir)
      operation = this.beginOperation('delete-event', { eventId: event.id, root: root!, eventDir, trash, manifest })
      try { fs.renameSync(eventDir, trash); moved = true }
      catch { this.endOperation(operation); throw new Error('事项文件夹中有文件正在使用，请关闭相关文件后重试') }
    }
    try {
      this.db.transaction(() => {
        const items = this.db.prepare('SELECT id FROM items WHERE event_id=?').all(event.id) as { id: string }[]
        for (const item of items) this.db.prepare('DELETE FROM attachments WHERE item_id=?').run(item.id)
        this.db.prepare('DELETE FROM items WHERE event_id=?').run(event.id)
        this.db.prepare('DELETE FROM events WHERE id=?').run(event.id)
      })()
    } catch (error) {
      if (moved) fs.renameSync(trash!, eventDir!)
      if (operation) this.endOperation(operation)
      throw error
    }
    if (moved) {
      try {
        if (this.recover('delete-event', { eventId: event.id, root: root!, eventDir: eventDir!, trash: trash!, manifest: manifest! })) {
          this.endOperation(operation!)
        }
      } catch { /* The journal retains the staged folder for recovery. */ }
      if (fs.existsSync(eventDir!)) throw new Error(`事项记录已删除，文件夹中有变化的文件，已保留在：${eventDir}`)
    }
    if (root) this.removeDraftDirectories(root, draftDirs)
    if (eventsDir && fs.existsSync(eventsDir) && !fs.readdirSync(eventsDir).length) fs.rmdirSync(eventsDir)
  }
  private hasFile(itemId: string, root: string) {
    const attachments = this.db.prepare('SELECT path FROM active_attachments WHERE item_id=?').all(itemId) as { path: string }[]
    return attachments.some(attachment => {
      try { return present(inside(root, attachment.path)) } catch { return false }
    })
  }
  saveItem(input: unknown) {
    const data = itemSchema.parse(input)
    this.get('events', data.eventId)
    if (data.id) {
      const old = this.get('items', data.id)
      if (old.event_id !== data.eventId) throw new Error('清单项不属于此事项')
      this.db.prepare('UPDATE items SET name=?, note=? WHERE id=?').run(data.name, data.note, data.id)
    } else {
      const itemId = randomUUID()
      this.db.transaction(() => {
        this.db.prepare('INSERT INTO items (id, event_id, name, note, required, states) VALUES (?, ?, ?, ?, ?, ?)').run(itemId, data.eventId, data.name, data.note, '[]', '{}')
        this.db.prepare('INSERT INTO document_tasks VALUES (?, ?, ?, 0, 0)').run(randomUUID(), itemId, '准备文件')
      })()
    }
  }
  private reconcileEventTemplates(eventId: string) {
    // A renamed legacy item may have no recoverable template ID. Keep ambiguous
    // references until those items are removed; never guess a link from row order.
    this.db.prepare(`DELETE FROM event_templates WHERE event_id=?
      AND NOT EXISTS (SELECT 1 FROM items WHERE event_id=event_templates.event_id AND template_id IS NULL)
      AND NOT EXISTS (SELECT 1 FROM items WHERE event_id=event_templates.event_id AND template_id=event_templates.template_id)`).run(eventId)
    this.db.prepare(`UPDATE events SET template_id=COALESCE(
      (SELECT template_id FROM event_templates WHERE event_id=events.id ORDER BY rowid LIMIT 1), '')
      WHERE id=? AND NOT EXISTS (SELECT 1 FROM event_templates WHERE event_id=events.id AND template_id=events.template_id)`).run(eventId)
  }
  deleteItem(value: string) {
    this.assertDeletable('item_id', value)
    this.deleteItemRecords(this.get('items', value))
  }
  private deleteItemRecords(item: Pick<WorkspaceTables['items'], 'id' | 'template_id' | 'event_id'>) {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM items WHERE id=?').run(item.id)
      if (item.template_id) this.db.prepare(`DELETE FROM event_templates WHERE event_id=? AND template_id=?
        AND NOT EXISTS (SELECT 1 FROM items WHERE event_id=? AND template_id=?)`)
        .run(item.event_id, item.template_id, item.event_id, item.template_id)
      this.reconcileEventTemplates(item.event_id)
    })()
  }
  importAttachments(value: string, sources: string[]) {
    const { item, event, project } = this.projectForItem(value), root = this.root(project)
    if (sources.some(source => !present(source))) throw new Error('请添加可读取的文件，暂不支持文件夹。')
    this.atomic((files, dirs) => {
      if (sources.length) this.clearInactivePreparation(item.id, root)
      const reserved = this.reservedProjectPaths(project.id, root)
      const target = this.mkdir(root, path.join('事项', `${event.date}_${event.id}`, item.id), dirs)
      for (const source of sources) {
        const copied = this.copy(source, target, files, managedFileName(path.basename(source)), reserved)
        reserved.add(pathKey(copied))
        this.db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?, ?)').run(randomUUID(), value, path.basename(source), path.relative(root, copied), new Date().toISOString())
      }
    })
  }
  attachmentPath(value: string) {
    const a = this.get('attachments', value), { project } = this.projectForItem(a.item_id)
    const file = inside(this.root(project), a.path)
    if (!present(file)) throw new Error('附件已被移动或删除，请重新定位或移除记录')
    if (!isSupportedDocumentName(file)) throw new Error('此文件类型请在项目文件夹中确认后手动打开')
    return file
  }
  private verifyAndCopyOutputRecovery(
    projectId: string,
    root: string,
    event: WorkspaceTables['events'],
    item: WorkspaceTables['items'],
    versionNum: number,
    existingPath: string,
    expectedSha256: string,
    source: string,
    exclude: PathExclusions,
    onCopied: (baseName: string, relPath: string) => void
  ) {
    let currentVerified = false
    try {
      const existingFull = inside(root, existingPath)
      if (present(existingFull)) {
        if (!expectedSha256) {
          currentVerified = true
        } else {
          const existingDigest = fileDigestSync(existingFull)
          currentVerified = existingDigest === expectedSha256
        }
      }
    } catch {
      currentVerified = false
    }
    if (currentVerified) {
      throw new Error(`${formatOutputVersion(versionNum)} 文件仍在。请选择「编辑新版本」修改内容。`)
    }
    if (!present(source)) throw new Error(`找不到所选文件 ${path.basename(source)}。请重新选择。`)
    const originalRequired = `恢复 ${formatOutputVersion(versionNum)} 需要该版本的原件。要保存其他内容，请选择「编辑新版本」。`
    if (!expectedSha256) throw new Error(originalRequired)

    const sourceName = path.basename(source)
    const versionName = path.basename(existingPath)
    const targetName = path.extname(sourceName).toLowerCase() === path.extname(versionName).toLowerCase() ? sourceName : versionName
    this.atomic((files, dirs) => {
      const reserved = this.reservedProjectPaths(projectId, root, exclude)
      const target = this.mkdir(root, path.join('事项', `${event.date}_${event.id}`, item.id), dirs)
      const copied = this.copy(source, target, files, managedFileName(targetName), reserved)
      const copiedDigest = fileDigestSync(copied)
      if (copiedDigest !== expectedSha256) throw new Error(originalRequired)
      onCopied(path.basename(copied), path.relative(root, copied))
    })
  }
  relocateAttachment(value: string, source: string) {
    const a = this.get('attachments', value), { item, event, project } = this.projectForItem(a.item_id), root = this.root(project)
    const versionRow = this.db.prepare('SELECT id, output_id, version, path, sha256 FROM output_versions WHERE attachment_id=? ORDER BY version DESC, rowid DESC LIMIT 1').get(value) as Pick<VersionRow, 'id' | 'output_id' | 'version' | 'path' | 'sha256'> | undefined
    const outputRow = this.db.prepare('SELECT id, current_version, path, sha256 FROM outputs WHERE attachment_id=? ORDER BY rowid DESC LIMIT 1').get(value) as Pick<OutputRow, 'id' | 'current_version' | 'path' | 'sha256'> | undefined
    if (versionRow || outputRow) {
      const versionNum = Number(versionRow?.version ?? outputRow?.current_version) || 1
      const expectedSha256 = String(versionRow?.sha256 || outputRow?.sha256 || '')
      const existingPath = String(versionRow?.path || outputRow?.path || a.path)
      this.verifyAndCopyOutputRecovery(
        project.id,
        root,
        event,
        item,
        versionNum,
        existingPath,
        expectedSha256,
        source,
        { versionId: versionRow?.id, outputCurrentId: outputRow?.id, attachmentId: value },
        (baseName, relPath) => {
          this.db.prepare('UPDATE attachments SET name=?, path=? WHERE id=?').run(baseName, relPath, value)
          this.db.prepare('UPDATE output_versions SET file_name=?, path=? WHERE attachment_id=?').run(baseName, relPath, value)
          this.db.prepare('UPDATE outputs SET file_name=?, path=?, updated_at=? WHERE attachment_id=?').run(baseName, relPath, new Date().toISOString(), value)
        }
      )
      return
    }
    if (this.itemHasPendingOutputHistory(a.item_id)) {
      let currentExists: boolean
      try { currentExists = present(inside(root, a.path)) } catch { currentExists = false }
      if (currentExists) {
        throw new Error('请先确认此文件项的历史版本，再重新定位文件。')
      }
    }
    this.atomic((files, dirs) => {
      const reserved = this.reservedProjectPaths(project.id, root, { attachmentId: value })
      const target = this.mkdir(root, path.join('事项', `${event.date}_${event.id}`, item.id), dirs)
      const copied = this.copy(source, target, files, managedFileName(path.basename(source)), reserved)
      this.db.prepare('UPDATE attachments SET name=?, path=? WHERE id=?').run(path.basename(source), path.relative(root, copied), value)
    })
  }
  relocateOutputVersion(versionId: string, source: string) {
    const versionRow = this.get('output_versions', versionId)
    if (versionRow.git_commit && !versionRow.path) throw new Error('历史版本保存在项目版本库中，请恢复原版本库。')
    if (versionRow.source === 'deleted' || versionRow.source === 'missing_confirmed' || !versionRow.path) {
      throw new Error(versionRow.source === 'deleted' ? '该版本已删除。' : '该历史版本已标记为缺少原件。')
    }
    const output = this.get('outputs', versionRow.output_id)
    const { item, event, project } = this.projectForItem(output.item_id), root = this.root(project)
    const versionNum = Number(versionRow.version) || 1
    const expectedSha256 = String(versionRow.sha256 || '')
    const isCurrent = Number(versionRow.version) === Number(output.current_version)
      || Boolean(versionRow.attachment_id && output.attachment_id === versionRow.attachment_id)
    this.verifyAndCopyOutputRecovery(
      project.id,
      root,
      event,
      item,
      versionNum,
      String(versionRow.path),
      expectedSha256,
      source,
      { versionId, attachmentId: versionRow.attachment_id ?? undefined, outputCurrentId: isCurrent ? output.id : undefined },
      (baseName, relPath) => {
        this.db.prepare('UPDATE output_versions SET file_name=?, path=? WHERE id=?').run(baseName, relPath, versionId)
        if (versionRow.attachment_id) {
          this.db.prepare('UPDATE attachments SET name=?, path=? WHERE id=?').run(baseName, relPath, versionRow.attachment_id)
        }
        if (Number(versionRow.version) === Number(output.current_version) || (versionRow.attachment_id && output.attachment_id === versionRow.attachment_id)) {
          this.db.prepare('UPDATE outputs SET file_name=?, path=?, updated_at=? WHERE id=?').run(baseName, relPath, new Date().toISOString(), output.id)
        }
      }
    )
  }
  removeAttachment(value: string) {
    const attachment = this.get('attachments', value)
    const { item, event, project } = this.projectForItem(attachment.item_id)
    const projectFolder = this.resolveProjectFolderIfPresent(project)
    if (this.db.prepare('SELECT 1 FROM output_versions WHERE attachment_id=? UNION ALL SELECT 1 FROM outputs WHERE attachment_id=?').get(value, value)) {
      throw new Error('请从产出版本列表删除该文件。')
    }
    this.assertNoDrafts([value])
    const pending = this.itemHasPendingOutputHistory(attachment.item_id)
    if (pending && projectFolder && fs.lstatSync(inside(projectFolder, attachment.path), { throwIfNoEntry: false })) {
      throw new Error('请先确认此文件项的历史版本，再删除附件。')
    }
    // A missing attachment may reappear between checks. Only remove its record while history is pending.
    this.withStagedDeletion(project.id, projectFolder, pending ? [] : [attachment.path], { attachmentId: value }, () => {
      this.db.prepare('DELETE FROM attachments WHERE id=?').run(attachment.id)
      this.resetPrepTaskIfNoAttachments(attachment.item_id)
    })
    if (projectFolder) {
      this.pruneEmptyEventDirs(projectFolder, { id: String(event.id), date: String(event.date) }, String(item.id))
    }
  }
  prepareDeleteOutputVersion(input: { outputId: string; versionId?: string }) {
    const plan = this.resolveOutputDeletionPlan(input)
    return {
      projectId: String(plan.project.id),
      versionId: plan.targetVersion?.id,
      previous: plan.kind === 'promote' ? {
        id: String(plan.prev.id), file: plan.prevFile, sha256: String(plan.prev.sha256)
      } : undefined
    }
  }
  private async verifyDeletionTarget(plan: ReturnType<WorkPackService['resolveOutputDeletionPlan']>): Promise<DeletionProof> {
    const current = plan.kind !== 'historical'
    const sha256 = String(plan.targetVersion?.sha256 || (current && plan.output.sha256) || '')
    const files = new Map<string, string>()
    const root = this.resolveProjectFolderIfPresent(plan.project)
    if (!root) return { sha256, files }
    // A historical Git version may only exist in the archive. Never treat another
    // version's working file as its local copy.
    for (const relative of [plan.targetVersion?.path, current && plan.output.path]) {
      if (!relative) continue
      const file = inside(root, relative)
      const key = pathKey(file)
      if (files.has(key)) continue
      const stat = fs.lstatSync(file, { throwIfNoEntry: false })
      if (!stat) continue
      if (!stat.isFile()) throw new Error('只能删除普通文件。')
      const before = fileFingerprint(file)
      if (!before || !sha256 || (current && plan.output.sha256 && plan.output.sha256 !== sha256) ||
        await fileDigest(file) !== sha256 || fileFingerprint(file) !== before) throw new Error(changedOutput)
      files.set(key, before)
    }
    return { sha256, files }
  }
  async applyDeleteOutputVersion(input: {
    outputId: string; versionId?: string
    verified?: { id: string; file: string; sha256: string; fingerprint: string | null; fromArchive: boolean }
  }) {
    const initial = this.resolveOutputDeletionPlan(input)
    const proof = await this.verifyDeletionTarget(initial)
    const plan = this.resolveOutputDeletionPlan(input)
    if (initial.kind !== plan.kind || initial.targetVersion?.id !== plan.targetVersion?.id ||
      initial.targetVersion?.sha256 !== plan.targetVersion?.sha256 || initial.output.sha256 !== plan.output.sha256 ||
      (plan.kind === 'promote') !== Boolean(input.verified)) throw new Error('版本已变化，请刷新后重试。')
    if (plan.kind === 'complete') {
      this.deleteOutputCompletely(plan, proof)
      return
    }
    if (plan.kind === 'historical') {
      this.deleteHistoricalOutputVersion(plan, proof)
      return
    }
    const verified = input.verified
    if (!verified || verified.id !== plan.prev.id || verified.sha256 !== plan.prev.sha256 ||
      (verified.fromArchive ? !!plan.prevFile : verified.file !== plan.prevFile) ||
      !verified.fingerprint || fileFingerprint(verified.file) !== verified.fingerprint) {
      throw new Error('历史版本已变化，请刷新后重试。')
    }
    this.promoteVersionAfterDeletingCurrent(plan, proof, verified.fromArchive ? verified.file : undefined)
  }
  private resolveProjectFolderIfPresent(project: ProjectFolder): string | null {
    if (!folderPresent(project.folder)) return null
    return this.root(project)
  }
  private clearInactivePreparation(itemId: string, root: string) {
    // An immediate restore keeps the original confirmation. A new file should not inherit it.
    const task = this.db.prepare('SELECT id FROM document_tasks WHERE item_id=? AND position=0 AND done=1').get(itemId) as { id: string } | undefined
    if (task && !this.hasFile(itemId, root)) this.db.prepare('UPDATE document_tasks SET done=0 WHERE id=?').run(task.id)
  }
  private resetPrepTaskIfNoAttachments(itemId: string) {
    const remaining = this.db.prepare('SELECT 1 FROM active_attachments WHERE item_id=? LIMIT 1').get(itemId)
    if (!remaining) this.db.prepare('UPDATE document_tasks SET done=0 WHERE item_id=? AND position=0').run(itemId)
  }
  private assertNoDrafts(attachmentIds: Iterable<string>, outputId?: string) {
    const hasOutputDraft = outputId && this.db.prepare(
      "SELECT 1 FROM edit_sessions WHERE output_id=? OR (source_kind='output' AND source_id=?)"
    ).get(outputId, outputId)
    const attachmentDraft = this.db.prepare("SELECT 1 FROM edit_sessions WHERE source_kind='attachment' AND source_id=?")
    if (hasOutputDraft || [...attachmentIds].some(id => attachmentDraft.get(id))) {
      throw new Error('还有未提交的草稿，请先保存到项目或放弃草稿。')
    }
  }
  private deletionPaths(root: string, relative: string, token: string) {
    const file = inside(root, relative)
    const staged = inside(root, path.join(path.dirname(relative), `.workpack-delete-${id.parse(token)}`))
    return { file, staged }
  }
  // The transaction changes crash recovery from restoring the originals to removing the staged copies.
  private withStagedDeletion(
    projectId: string, root: string | null, paths: unknown[],
    exclude: PathExclusions,
    action: (files: RollbackEntry[], dirs: RollbackEntry[]) => void,
    proof?: DeletionProof, replacementSha256?: string
  ) {
    if (!root) return this.atomic(action)
    const reserved = this.reservedProjectPaths(projectId, root, exclude)
    const moves: Array<{ operation: string; payload: Record<string, string> }> = []
    const settle = (kind: string) => {
      for (const { operation, payload } of moves) {
        try {
          if (this.recover(kind, payload)) this.endOperation(operation)
        } catch { /* Retry on the next launch. */ }
      }
    }
    try {
      for (const relative of paths) {
        if (typeof relative !== 'string' || !relative) continue
        const payload: Record<string, string> = { root, relative, token: randomUUID() }
        if (replacementSha256) payload.replacementSha256 = replacementSha256
        const { file, staged } = this.deletionPaths(root, relative, payload.token)
        const key = pathKey(file)
        if (reserved.has(key)) continue
        reserved.add(key)
        const stat = fs.lstatSync(file, { throwIfNoEntry: false })
        if (!stat) continue
        if (!stat.isFile()) throw new Error('只能删除普通文件。')
        const expected = proof?.files.get(key)
        if (proof && (!expected || expected !== fileFingerprint(file))) throw new Error(changedOutput)
        const operation = this.beginOperation('restore-deleted-file', payload)
        moves.push({ operation, payload })
        try { fs.renameSync(file, staged) }
        catch (error) {
          if (isBusyFileError(error)) throw new Error('文件正在使用中，请关闭相关程序后重试', { cause: error })
          throw error
        }
        if (proof && expected) {
          // A rename may change ctime. The device, inode, length and modification time must still match.
          const after = fileFingerprint(staged)
          if (!after || after.slice(0, after.lastIndexOf(':')) !== expected.slice(0, expected.lastIndexOf(':'))) {
            throw new Error(changedOutput)
          }
          payload.stagedFingerprint = after
          payload.deletedSha256 = proof.sha256
        }
      }
      this.atomic((files, dirs) => {
        action(files, dirs)
        const commit = this.db.prepare("UPDATE pending_operations SET kind='cleanup-deleted-file', payload=? WHERE id=?")
        for (const { operation, payload } of moves) {
          if (payload.stagedFingerprint &&
            fileFingerprint(this.deletionPaths(root, payload.relative, payload.token).staged) !== payload.stagedFingerprint) {
            throw new Error(changedOutput)
          }
          commit.run(JSON.stringify(payload), operation)
        }
      })
    } catch (error) {
      settle('restore-deleted-file')
      throw error
    }
    settle('cleanup-deleted-file')
  }
  private resolveOutputDeletionPlan(input: { outputId: string; versionId?: string }) {
    const data = z.object({ outputId: id, versionId: id.optional() }).parse(input)
    const output = this.get('outputs', data.outputId)
    const { item, event, project } = this.projectForItem(output.item_id)
    const allVersions = this.db.prepare('SELECT * FROM output_versions WHERE output_id=? ORDER BY version DESC').all(output.id) as VersionRow[]
    const targetVersion = data.versionId
      ? allVersions.find(v => v.id === data.versionId)
      : allVersions.find(v => Number(v.version) === Number(output.current_version))
    if (targetVersion?.source === 'deleted') throw new Error('该版本已删除。')
    if (targetVersion && this.outputFinalState(output.id).versionId === targetVersion.id) {
      throw new Error('该版本已设为最终版，请先取消指定或改选其他版本。')
    }
    if (!targetVersion && (data.versionId || allVersions.length > 0)) {
      throw new Error('找不到指定的产出版本，请刷新后重试')
    }
    if (targetVersion && this.mapVersionStatus(targetVersion.source) !== 'confirmed') {
      throw new Error('请先核对该版本的原件。')
    }
    this.assertNoDrafts([], output.id)
    const currentVersion = Number(output.current_version)
    if (!targetVersion || Number(targetVersion.version) === currentVersion) {
      const [gap] = unresolvedVersions(currentVersion, allVersions)
      if (gap) throw new Error(`${formatOutputVersion(gap)} 待确认，请先关联原件或标记为缺少原件，再删除当前版本。`)
    }
    const remainingVisible = allVersions.filter(
      v => v.id !== targetVersion?.id && v.source !== 'deleted' && v.source !== 'missing_confirmed'
    )
    if (!remainingVisible.length) {
      return { kind: 'complete' as const, output, item, event, project, allVersions, targetVersion }
    }
    if (targetVersion && Number(targetVersion.version) !== Number(output.current_version)) {
      return { kind: 'historical' as const, output, item, event, project, targetVersion }
    }
    const prev = remainingVisible[0]
    if (this.mapVersionStatus(prev.source) !== 'confirmed' || !prev.sha256) throw new Error('请先核对上一版本的原件。')
    const file = prev.path && inside(this.root(project), prev.path)
    const prevFile = file && present(file) ? String(file) : undefined
    if (!prevFile && !prev.git_commit) throw new Error('找不到上一版本的原件，请先重新定位。')
    return { kind: 'promote' as const, output, item, event, project, targetVersion: targetVersion!, prev, prevFile }
  }
  private deleteOutputCompletely(plan: Extract<ReturnType<WorkPackService['resolveOutputDeletionPlan']>, { kind: 'complete' }>, proof: DeletionProof) {
    const projectFolder = this.resolveProjectFolderIfPresent(plan.project)
    const attachmentIds = new Set<string>()
    if (plan.output.attachment_id) attachmentIds.add(String(plan.output.attachment_id))
    for (const ver of plan.allVersions) {
      if (ver.attachment_id) attachmentIds.add(String(ver.attachment_id))
    }
    const candidatePaths: unknown[] = [plan.output.path, ...plan.allVersions.map(ver => ver.path)]
    for (const attId of attachmentIds) {
      const att = this.db.prepare('SELECT path FROM attachments WHERE id=?').get(attId) as { path: string } | undefined
      if (att) candidatePaths.push(att.path)
    }
    this.assertNoDrafts(attachmentIds)
    this.withStagedDeletion(plan.project.id, projectFolder, candidatePaths, { entireOutputId: plan.output.id, attachmentIds }, () => {
      this.db.prepare('DELETE FROM output_versions WHERE output_id=?').run(plan.output.id)
      this.db.prepare('DELETE FROM outputs WHERE id=?').run(plan.output.id)
      for (const attId of attachmentIds) {
        this.db.prepare('DELETE FROM attachments WHERE id=?').run(attId)
      }
      this.resetPrepTaskIfNoAttachments(plan.output.item_id)
    }, proof)
    if (projectFolder) {
      this.pruneEmptyEventDirs(projectFolder, { id: String(plan.event.id), date: String(plan.event.date) }, String(plan.item.id))
    }
  }
  private deleteHistoricalOutputVersion(plan: Extract<ReturnType<WorkPackService['resolveOutputDeletionPlan']>, { kind: 'historical' }>, proof: DeletionProof) {
    const projectFolder = this.resolveProjectFolderIfPresent(plan.project)
    const attId = plan.targetVersion.attachment_id ? String(plan.targetVersion.attachment_id) : null
    const attRow = attId ? this.db.prepare('SELECT id, path FROM attachments WHERE id=?').get(attId) as { id: string; path: string } | undefined : undefined
    if (attId) this.assertNoDrafts([attId])
    this.withStagedDeletion(plan.project.id, projectFolder, [plan.targetVersion.path, attRow?.path], {
      versionId: plan.targetVersion.id, attachmentId: attId ?? undefined
    }, () => {
      this.db.prepare(`UPDATE output_versions
        SET source='deleted', attachment_id=NULL, path='', git_commit=NULL, git_name=NULL
        WHERE id=?`).run(plan.targetVersion.id)
      if (attId) {
        this.db.prepare('DELETE FROM attachments WHERE id=?').run(attId)
      }
      this.resetPrepTaskIfNoAttachments(plan.output.item_id)
    }, proof)
    if (projectFolder) {
      this.pruneEmptyEventDirs(projectFolder, { id: String(plan.event.id), date: String(plan.event.date) }, String(plan.item.id))
    }
  }
  private promoteVersionAfterDeletingCurrent(
    plan: Extract<ReturnType<WorkPackService['resolveOutputDeletionPlan']>, { kind: 'promote' }>,
    proof: DeletionProof, stagedPrevFile?: string
  ) {
    const projectFolder = this.root(plan.project)
    const rawTargetAttId = plan.targetVersion.attachment_id ? String(plan.targetVersion.attachment_id) : null
    const deletableAttId = rawTargetAttId && rawTargetAttId !== plan.prev.attachment_id ? rawTargetAttId : null
    const attRow = deletableAttId ? this.db.prepare('SELECT id, path FROM attachments WHERE id=?').get(deletableAttId) as { id: string; path: string } | undefined : undefined
    const exclude = {
      outputCurrentId: String(plan.output.id),
      versionId: String(plan.targetVersion.id),
      ...(deletableAttId ? { attachmentId: deletableAttId } : {})
    }
    if (deletableAttId) this.assertNoDrafts([deletableAttId])
    const paths = [plan.output.path, plan.targetVersion.path, attRow?.path]
    this.withStagedDeletion(plan.project.id, projectFolder, paths, exclude, (files, dirs) => {
      const now = new Date().toISOString()
      let prevAttId = plan.prev.attachment_id ? String(plan.prev.attachment_id) : null
      let prevFileName = String(plan.prev.file_name || plan.prev.git_name || plan.output.file_name)
      let prevRelPath = String(plan.prev.path || '')
      if (stagedPrevFile) {
        const targetDir = this.mkdir(projectFolder, path.join('事项', `${plan.event.date}_${plan.event.id}`, plan.item.id), dirs)
        const preferredName = safeFileName(String(plan.prev.file_name || plan.prev.git_name))
        const copied = this.copy(
          stagedPrevFile,
          targetDir,
          files,
          preferredName,
          this.reservedProjectPaths(plan.project.id, projectFolder, exclude)
        )
        prevRelPath = path.relative(projectFolder, copied)
        prevFileName = path.basename(copied)
        prevAttId = randomUUID()
        this.db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?, ?)').run(prevAttId, plan.item.id, prevFileName, prevRelPath, now)
        this.db.prepare('UPDATE output_versions SET attachment_id=?, file_name=?, path=? WHERE id=?')
          .run(prevAttId, prevFileName, prevRelPath, plan.prev.id)
      } else if (!prevAttId) {
        prevAttId = randomUUID()
        this.db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?, ?)').run(prevAttId, plan.item.id, prevFileName, prevRelPath, now)
        this.db.prepare('UPDATE output_versions SET attachment_id=? WHERE id=?').run(prevAttId, plan.prev.id)
      }
      this.db.prepare(`UPDATE output_versions
        SET source='deleted', attachment_id=NULL, path='', git_commit=NULL, git_name=NULL
        WHERE id=?`).run(plan.targetVersion.id)
      const update = this.db.prepare(`UPDATE outputs
        SET attachment_id=?, file_name=?, path=?, sha256=?, current_version=?, updated_at=?
        WHERE id=? AND current_version=?`)
        .run(
          prevAttId,
          prevFileName,
          prevRelPath,
          String(plan.prev.sha256 || ''),
          Number(plan.prev.version),
          now,
          plan.output.id,
          Number(plan.output.current_version)
        )
      if (!update.changes) throw new Error('当前版本已变化，请刷新后重试。')
      if (deletableAttId) {
        this.db.prepare('DELETE FROM attachments WHERE id=?').run(deletableAttId)
      }
      this.resetPrepTaskIfNoAttachments(plan.output.item_id)
    }, proof, stagedPrevFile ? plan.prev.sha256 : undefined)
    this.pruneEmptyEventDirs(projectFolder, { id: String(plan.event.id), date: String(plan.event.date) }, String(plan.item.id))
  }
  saveLibraryCategory(input: unknown) {
    const data = z.object({ id: id.optional(), name }).parse(input)
    if (data.id) { this.get('library_categories', data.id); this.db.prepare('UPDATE library_categories SET name=? WHERE id=?').run(data.name, data.id) }
    else this.db.prepare('INSERT INTO library_categories VALUES (?, ?)').run(randomUUID(), data.name)
  }
  deleteLibraryCategory(value: string) {
    this.get('library_categories', value)
    this.db.prepare('DELETE FROM library_categories WHERE id=?').run(value)
  }
  saveLibraryFile(input: unknown) {
    const data = z.object({ id: id.optional(), name, purpose: text, categoryId: id.nullish() }).parse(input)
    if (data.categoryId) this.get('library_categories', data.categoryId)
    const fileName = safeName(data.name)
    if (data.id) {
      this.get('templates', data.id)
      this.db.transaction(() => {
        this.db.prepare('UPDATE templates SET name=?, type=? WHERE id=?').run(fileName, 'file', data.id)
        this.db.prepare('UPDATE library_meta SET purpose=?, category_id=? WHERE template_id=?').run(data.purpose, data.categoryId ?? null, data.id)
      })()
    } else {
      const fileId = randomUUID()
      this.db.transaction(() => {
        this.db.prepare('INSERT INTO templates VALUES (?, ?, ?, ?)').run(fileId, fileName, 'file', '[]')
        this.db.prepare('INSERT INTO library_meta VALUES (?, ?, ?)').run(fileId, data.categoryId ?? null, data.purpose)
      })()
    }
  }
  createLibraryEvent(input: unknown) {
    const data = eventCreateSchema.parse(input)
    const project = this.get('projects', data.projectId)
    this.root(project)
    const templates = data.templateIds.map(templateId => this.get('templates', templateId))
    const eventId = randomUUID()
    this.atomic(() => {
      this.db.prepare('INSERT INTO events (id,project_id,template_id,type,name,date,owner,deadline,urgency) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(eventId, data.projectId, data.templateIds[0] ?? '', '事项', data.name, data.date ?? '', data.owner ?? '', data.deadline ?? '', data.urgency ?? 'inherit')
      this.addEventTemplateItems(eventId, templates)
    })
    return eventId
  }
  private addEventTemplateItems(eventId: string, templates: WorkspaceTables['templates'][]) {
    for (const template of templates) {
      this.db.prepare('INSERT INTO event_templates VALUES (?, ?)').run(eventId, template.id)
      const itemId = randomUUID()
      const purpose = (this.db.prepare('SELECT purpose FROM library_meta WHERE template_id=?').get(template.id) as { purpose: string } | undefined)?.purpose ?? ''
      this.db.prepare('INSERT INTO items (id, event_id, name, note, required, states, template_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(itemId, eventId, template.name, purpose, '[]', '{}', template.id)
      this.db.prepare('INSERT INTO document_tasks VALUES (?, ?, ?, 0, 0)').run(randomUUID(), itemId, '准备文件')
      const asset = this.db.prepare('SELECT * FROM assets WHERE template_id=? ORDER BY rowid LIMIT 1').get(template.id) as WorkspaceTables['assets'] | undefined
      if (asset) {
        const source = inside(this.templateRoot, asset.path)
        if (!present(source)) throw new Error(`模板文件已失效：${template.name}`)
      }
    }
  }
  saveDocumentTask(input: unknown) {
    const data = z.object({ id: id.optional(), itemId: id, name }).parse(input)
    this.get('items', data.itemId)
    const task = data.id ? this.get('document_tasks', data.id) : undefined
    if (task && task.item_id !== data.itemId) throw new Error('待办不属于此文件')
    if (task?.name === '准备文件' && data.name !== '准备文件') throw new Error('准备文件是默认待办，不能修改')
    if (data.name === '准备文件' && task?.name !== '准备文件') throw new Error('准备文件已自动加入清单')
    if (task) {
      this.db.prepare('UPDATE document_tasks SET name=? WHERE id=?').run(data.name, data.id)
    } else {
      const next = (this.db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS position FROM document_tasks WHERE item_id=?').get(data.itemId) as {position:number}).position
      this.db.prepare('INSERT INTO document_tasks VALUES (?, ?, ?, 0, ?)').run(randomUUID(), data.itemId, data.name, next)
    }
  }
  setDocumentTaskDone(input: unknown) {
    const data = z.object({ id, done: z.boolean() }).parse(input)
    return this.db.transaction(() => {
      const task = this.get('document_tasks', data.id)
      const { item, event, project } = this.projectForItem(task.item_id)
      let root: string | undefined
      if (data.done && task.position === 0) {
        root = this.root(project)
        if (!this.hasFile(task.item_id, root)) throw new Error('请先添加文件，再勾选准备文件')
      } else {
        try { root = this.root(project) } catch { /* Offline or replaced roots are returned as unavailable. */ }
      }
      this.db.prepare('UPDATE document_tasks SET done=? WHERE id=?').run(data.done ? 1 : 0, data.id)
      const updated = this.get('document_tasks', data.id)
      const completedAt = this.db.prepare('SELECT recorded_at FROM activity_times WHERE task_id=?').get(data.id) as { recorded_at: string } | undefined
      const attachments = (this.db.prepare('SELECT id, path FROM active_attachments WHERE item_id=? ORDER BY rowid').all(item.id) as Array<{ id: string; path: string }>).map(attachment => {
        let exists = false
        if (root) try { exists = present(inside(root, attachment.path)) } catch { /* Invalid paths are unavailable. */ }
        return { ...attachment, exists }
      })
      return {
        id: updated.id, itemId: item.id, eventId: event.id, projectId: project.id,
        position: updated.position, done: Boolean(updated.done), completedAt: completedAt?.recorded_at,
        folder: project.folder, folderExists: Boolean(root), attachments
      }
    })()
  }
  deleteDocumentTask(value: string) {
    const task = this.get('document_tasks', value)
    if (task.position === 0) throw new Error('准备文件是默认待办')
    this.db.prepare('DELETE FROM document_tasks WHERE id=?').run(value)
  }
  editorPreference(): EditorPreference {
    return parseEditorPreference(this.preference(EDITOR_PREFERENCE_KEY))
  }
  saveEditorPreference(input: unknown): EditorPreference {
    const schema = z.object({
      preferredEditorId: z.string().trim().min(1).max(64),
      customEditorPath: z.string().trim().max(4096).refine(value => !value.includes('\0'), '编辑器路径无效')
    })
    const parsed = schema.parse(input)
    if (parsed.customEditorPath && !path.isAbsolute(parsed.customEditorPath)) {
      throw new Error('请选择编辑器程序的完整路径。')
    }
    const normalized = parseEditorPreference(parsed)
    this.writePreference(EDITOR_PREFERENCE_KEY, serializeEditorPreference(normalized))
    return normalized
  }
  private mapEditSession(row: WorkspaceTables['edit_sessions'], projectFolder?: string): EditSession {
    let fileExists = false
    let draftFullPath = row.draft_path
    let extraFiles: string[] = []
    if (projectFolder) {
      try {
        draftFullPath = inside(projectFolder, row.draft_path)
        fileExists = present(draftFullPath)
        const dir = path.dirname(draftFullPath)
        if (folderPresent(dir)) {
          extraFiles = extraDraftFiles(dir, row.file_name)
        }
      } catch { fileExists = false }
    }
    return {
      id: row.id,
      projectId: row.project_id,
      eventId: row.event_id,
      itemId: row.item_id,
      sourceKind: row.source_kind === 'attachment' ? 'attachment' : row.source_kind === 'output' ? 'output' : 'template',
      sourceId: row.source_id,
      outputId: row.output_id ?? null,
      fileName: row.file_name,
      draftPath: row.draft_path,
      draftFullPath,
      editorId: row.editor_id,
      initialSha256: row.initial_sha256,
      currentSha256: row.current_sha256,
      modified: row.current_sha256 !== row.initial_sha256,
      locked: false,
      fileExists,
      extraFiles,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }
  private draftDirectoriesFor(column: 'event_id' | 'item_id', value: string, root: string): Array<{ dir: string; file: string }> {
    const rows = this.db.prepare(`SELECT draft_path FROM edit_sessions WHERE ${column}=?`).all(value) as Array<{ draft_path: string }>
    const entries: Array<{ dir: string; file: string }> = []
    const editingRoot = inside(root, path.join('.workpack', 'editing'))
    for (const row of rows) {
      try {
        const draftFile = inside(root, row.draft_path)
        const draftDir = path.dirname(draftFile)
        if (isSameOrInside(draftDir, editingRoot) && draftDir !== editingRoot) entries.push({ dir: draftDir, file: draftFile })
      } catch { /* ignore invalid paths */ }
    }
    return entries
  }
  private removeDraftDirectories(root: string, drafts: Array<{ dir: string; file: string }>) {
    for (const entry of drafts) {
      if (!fs.existsSync(entry.dir)) continue
      const fingerprint = fileFingerprint(entry.file)
      try {
        if (fs.existsSync(entry.file)) { makeWritableSync(entry.file); fs.unlinkSync(entry.file) }
        this.pruneEmptyDraftDirs(entry.dir, entry.dir)
      } catch {
        this.queueDraftCleanup(root, entry.dir, entry.file, fingerprint)
      }
    }
  }
  private pruneEmptyEventDirs(projectFolder: string, event: { id: string; date: string }, itemId: string) {
    try {
      const eventDir = inside(projectFolder, path.join('事项', `${event.date}_${event.id}`))
      const itemDir = inside(eventDir, itemId)
      if (itemDir !== eventDir && folderPresent(itemDir)) fs.rmdirSync(itemDir)
    } catch { /* Keep non-empty or already removed directories. */ }
  }
  queueDraftCleanup(projectRoot: string, draftDir: string, draftFile?: string,
    fingerprint = draftFile ? fileFingerprint(draftFile) : null) {
    const payload: Record<string, string> = { root: projectRoot, draftDir }
    if (draftFile) payload.draftFile = draftFile
    if (fingerprint) payload.fingerprint = fingerprint
    this.beginOperation('cleanup-edit-draft', payload)
  }
  listEditSessions(): EditSession[] {
    type Session = Parameters<typeof this.mapEditSession>[0]
    const rows = this.db.prepare<[], Session & { project_folder: string | null }>(
      `SELECT s.*, p.folder AS project_folder FROM edit_sessions s
        LEFT JOIN projects p ON p.id=s.project_id ORDER BY s.rowid`
    ).all()
    // Resolve each draft owner's directory once per read, including unavailable folders.
    const projectFolders = new Map<string, string | undefined>()
    return rows.map(row => {
      if (!projectFolders.has(row.project_id)) {
        let folder: string | undefined
        try {
          if (row.project_folder) folder = this.root({ id: row.project_id, folder: row.project_folder })
        } catch { /* An offline project still has a draft record. */ }
        projectFolders.set(row.project_id, folder)
      }
      return this.mapEditSession(row, projectFolders.get(row.project_id))
    })
  }
  getEditSession(sessionId: string): EditSession {
    const row = this.get('edit_sessions', sessionId)
    let folder: string | undefined
    try { folder = this.root(this.get('projects', row.project_id)) } catch { /* Unavailable project. */ }
    return this.mapEditSession(row, folder)
  }
  editSessionFolder(sessionId: string): string {
    const session = this.get('edit_sessions', sessionId)
    const root = this.root(this.get('projects', session.project_id))
    const draftFile = inside(root, session.draft_path)
    const draftDir = path.dirname(draftFile)
    const editingRoot = inside(root, path.join('.workpack', 'editing'))
    if (!isSameOrInside(draftDir, editingRoot) || draftDir === editingRoot) {
      throw new Error('草稿目录无效。')
    }
    if (!folderPresent(draftDir)) {
      throw new Error('找不到草稿文件夹。请检查项目文件夹。')
    }
    return draftDir
  }
  private mapVersionStatus(source: unknown): OutputVersionStatus {
    if (source === 'deleted') return 'deleted'
    if (source === 'unverified_legacy') return 'unverified'
    if (source === 'missing_confirmed') return 'missing'
    return 'confirmed'
  }
  private isManualHistoricalSource(source: unknown): boolean {
    return source === 'unverified_legacy' || source === 'user_confirmed' || source === 'missing_confirmed'
  }
  async checkEventOutputContents(eventId: string | null): Promise<ProjectOutput[]> {
    if (!eventId) {
      this.outputCheck?.abort()
      return []
    }
    this.get('events', eventId)
    return this.checkOutputContents(eventId)
  }
  async checkLibraryOutputContents(scope: LibraryContentScope): Promise<ProjectOutput[]> {
    return this.checkOutputContents(scope)
  }
  private async checkOutputFile(folder: string, relative: string, signal: AbortSignal) {
    const file = descendant(folder, relative, '项目')
    const key = pathKey(file)
    let fingerprint = listedFileFingerprint(folder, file)
    // A save can finish while a large file is being read. Retry its new
    // contents once, but never pin the rest of the list behind a busy file.
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
      if (!fingerprint || this.outputDigests.get(key)?.fingerprint === fingerprint) return
      const sha256 = await fileDigest(file, signal)
      if (signal.aborted) return
      const after = listedFileFingerprint(folder, file)
      if (after === fingerprint) {
        this.outputDigests.set(key, { fingerprint, sha256 })
        return
      }
      fingerprint = after
    }
  }
  private async checkOutputContents(scope: string | LibraryContentScope): Promise<ProjectOutput[]> {
    this.outputCheck?.abort()
    // The drawer needs all versions of one matter. The library needs displayed files
    // and the local copies in its single expanded history.
    const library = typeof scope !== 'string'
    if (library && !scope.outputIds.length) return []
    const current = library ? 'o.id IN (SELECT value FROM json_each(?))' : 'o.event_id=?'
    const history = library ? 'o.id=?' : 'o.event_id=?'
    const records = this.db.prepare<[string, string | null], { project_id: string; path: string }>(`
      SELECT o.project_id, o.path FROM active_outputs o WHERE ${current} AND o.sha256 != ''
      UNION
      SELECT o.project_id, v.path FROM output_versions v JOIN active_outputs o ON o.id=v.output_id
        WHERE ${history} AND v.path != '' AND v.sha256 != '' AND v.source NOT IN ('unverified_legacy', 'missing_confirmed', 'deleted')
    `).all(library ? JSON.stringify(scope.outputIds) : scope, library ? scope.historyId : scope)
    const folders = new Map<string, string | null>()
    const controller = new AbortController()
    this.outputCheck = controller
    try {
      for (const record of records) {
        if (controller.signal.aborted) return []
        if (!folders.has(record.project_id)) {
          try { folders.set(record.project_id, this.root(this.get('projects', record.project_id))) }
          catch { folders.set(record.project_id, null) }
        }
        const folder = folders.get(record.project_id)
        if (!folder) continue
        try { await this.checkOutputFile(folder, record.path, controller.signal) }
        catch { /* An unavailable file can be checked on the next request. */ }
      }
      if (controller.signal.aborted) return []
      return library ? this.loadOutputs(undefined, scope.outputIds) : this.listOutputs(scope)
    } finally {
      if (this.outputCheck === controller) this.outputCheck = null
    }
  }
  private outputsWithFinals(eventId?: string, selection?: string | string[]) {
    const where = Array.isArray(selection) ? 'WHERE o.id IN (SELECT value FROM json_each(?))'
      : selection ? 'WHERE o.id=?' : eventId ? 'WHERE o.event_id=?' : ''
    const value = Array.isArray(selection) ? JSON.stringify(selection) : selection || eventId
    return this.db.prepare<string[], ListedOutput>(`SELECT o.*,
      (SELECT version_id FROM output_final_changes WHERE output_id=o.id ORDER BY sequence DESC LIMIT 1) AS final_version_id
      FROM active_outputs o ${where} ORDER BY o.rowid`)
      .iterate(...(value ? [value] : []))
  }
  listOutputs(eventId?: string): ProjectOutput[] {
    return this.loadOutputs(eventId)
  }
  // Keep file checks and project lookups within the requested output or event.
  private loadOutputs(eventId?: string, selection?: string | string[], fileStates = new Map<string, ListedFileState>()): ProjectOutput[] {
    // The outer cursor already applies visibility. Only read versions of those IDs.
    const readVersions = this.db.prepare<[string], ListedVersion>(`SELECT v.*, d.note, d.operator_name,
        (SELECT source_number FROM output_restore_sources WHERE version_id=v.id) AS restored_from
      FROM output_versions v
      LEFT JOIN output_version_details d ON d.version_id=v.id
      WHERE v.output_id IN (SELECT value FROM json_each(?)) ORDER BY v.output_id, v.version`)
    const projectFolders = new Map<string, string | undefined>()
    const projectById = this.db.prepare<[string], ProjectFolder>('SELECT id, folder FROM projects WHERE id=?')
    const projectFolder = (id: string) => {
      if (!projectFolders.has(id)) {
        const project = projectById.get(id)
        let folder: string | undefined
        try { if (project) folder = this.root(project) } catch { /* Offline project folder. */ }
        projectFolders.set(id, folder)
      }
      return projectFolders.get(id)
    }
    const repositories = new Map<string, boolean>()
    const fileState = (folder: string | undefined, relPath: string) => {
      if (!folder || !relPath) return { exists: false }
      const location = listedFileKey(folder, relPath)
      const prior = fileStates.get(location)
      if (prior) return prior
      let state: ListedFileState = { exists: false }
      try {
        const file = descendant(folder, relPath, '项目')
        const fingerprint = listedFileFingerprint(folder, file)
        const cached = this.outputDigests.get(pathKey(file))
        state = { exists: fingerprint !== null, sha256: cached?.fingerprint === fingerprint ? cached.sha256 : undefined }
      } catch { /* Invalid paths are shown as missing. */ }
      fileStates.set(location, state)
      return state
    }
    const toOutput = (row: ListedOutput, versionsForOutput: ListedVersion[]): ProjectOutput => {
      const folder = projectFolder(row.project_id)
      const currentVersion = Number(row.current_version) || 1
      const { exists, sha256: actualOutputSha } = fileState(folder, row.path)
      const expectedOutputSha = String(row.sha256 || '').trim()
      const contentMismatch = Boolean(actualOutputSha && expectedOutputSha && actualOutputSha !== expectedOutputSha)
      const versions: OutputVersion[] = versionsForOutput.map(ver => {
        const status = this.mapVersionStatus(ver.source)
        const versionNum = Number(ver.version) || 1
        const storedInGit = Boolean(ver.git_commit && versionNum < currentVersion)
        if (ver.git_commit && !repositories.has(row.project_id)) {
          repositories.set(row.project_id, Boolean(folder && folderPresent(path.join(folder, '.workpack', 'outputs-repo'))))
        }
        const { exists: verExists, sha256: actualVerSha } = fileState(folder, storedInGit ? '' : ver.path)
        const expectedVerSha = String(ver.sha256 || '').trim()
        const verContentMismatch = status === 'confirmed' && Boolean(actualVerSha && expectedVerSha && actualVerSha !== expectedVerSha)
        return {
          id: ver.id,
          outputId: ver.output_id,
          version: versionNum,
          restoredFrom: ver.restored_from ?? undefined,
          details: versionDetails(ver),
          label: typeof ver.label === 'string' ? ver.label : '',
          attachmentId: ver.attachment_id ?? null,
          fileName: ver.file_name,
          originalName: ver.git_name || ver.file_name,
          path: ver.path,
          sha256: ver.sha256,
          gitCommit: ver.git_commit || undefined,
          archived: Boolean(ver.git_commit),
          archiveMissing: Boolean(ver.git_commit && !repositories.get(row.project_id)),
          exists: storedInGit ? Boolean(repositories.get(row.project_id)) : verExists,
          contentMismatch: verContentMismatch,
          status,
          reversible: versionNum < currentVersion && this.isManualHistoricalSource(ver.source),
          createdAt: ver.created_at
        }
      })
      const pendingVersions = [...unresolvedVersions(currentVersion, versions)]
      return {
        id: row.id,
        projectId: row.project_id,
        eventId: row.event_id,
        itemId: row.item_id,
        attachmentId: row.attachment_id ?? null,
        name: row.name,
        fileName: row.file_name,
        path: row.path,
        sha256: row.sha256,
        currentVersion,
        finalVersionId: row.final_version_id,
        exists,
        contentMismatch,
        versions,
        pendingVersions,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }
    }
    const outputs: ProjectOutput[] = []
    for (const page of outputPages(this.outputsWithFinals(eventId, selection))) {
      const versionRows = readVersions.iterate(JSON.stringify(page.map(row => row.id)))
      const versions = groupBy(versionRows, 'output_id')
      for (const row of page) outputs.push(toOutput(row, versions.get(row.id) ?? []))
    }
    return outputs
  }
  itemHasPendingOutputHistory(itemId: string): boolean {
    const outputs = this.db.prepare('SELECT id, current_version FROM active_outputs WHERE item_id=?').all(itemId) as Array<{ id: string; current_version: number }>
    if (!outputs.length) return false
    const versionsByOutput = groupBy(
      this.db.prepare(`SELECT v.output_id, v.version, v.source
        FROM output_versions v JOIN active_outputs o ON o.id = v.output_id
        WHERE o.item_id=?`).all(itemId) as Pick<VersionRow, 'output_id' | 'version' | 'source'>[],
      'output_id'
    )
    for (const output of outputs) {
      const currentVersion = Number(output.current_version) || 1
      const rows = versionsByOutput.get(output.id) ?? []
      if (rows.some(row => row.source === 'unverified_legacy')) return true
      if (!unresolvedVersions(currentVersion, rows).next().done) return true
    }
    return false
  }
  attachmentNeedsReadOnlyPreview(attachmentId: string): boolean {
    const attachment = this.get('attachments', attachmentId)
    return this.itemHasPendingOutputHistory(attachment.item_id)
  }
  private diskDigestForRelativePath(projectFolder: string | undefined, relPath: string): string | null {
    if (!projectFolder || !relPath) return null
    try {
      const fullPath = inside(projectFolder, relPath)
      if (!present(fullPath)) return null
      return fileDigestSync(fullPath)
    } catch {
      return null
    }
  }
  renameOutput(input: unknown): void {
    const data = z.object({ outputId: id, name: outputDisplayName }).strict().parse(input)
    if (this.get('outputs', data.outputId).name === data.name) return
    this.db.prepare('UPDATE outputs SET name=?, updated_at=? WHERE id=?').run(data.name, new Date().toISOString(), data.outputId)
  }
  updateOutputVersionLabel(input: unknown): void {
    const data = z.object({
      versionId: id,
      label: z.string().trim().max(40).refine(value => !/[\r\n\0]/.test(value), '版本标签不能包含换行或无效字符')
    }).parse(input)
    const version = this.get('output_versions', data.versionId)
    if (version.source === 'deleted') throw new Error('该版本已删除。')
    this.db.prepare('UPDATE output_versions SET label=? WHERE id=?').run(data.label || null, data.versionId)
  }
  outputFinalState(outputId: string) {
    const output = this.get('outputs', outputId)
    const latest = this.db.prepare('SELECT version_id FROM output_final_changes WHERE output_id=? ORDER BY sequence DESC LIMIT 1')
      .get(outputId) as { version_id: string | null } | undefined
    return { projectId: output.project_id, versionId: latest?.version_id ?? null }
  }
  /** Keep the selection and its audit entry together. A null entry explicitly clears the final version. */
  recordOutputFinal(input: SetOutputFinalInput, verifiedSha256: string | null) {
    this.db.transaction(() => {
      const state = this.outputFinalState(input.outputId)
      if (state.versionId !== input.expectedFinalId) throw new Error('最终版已变更，请刷新后重新选择。')
      if (state.versionId === input.versionId) return
      const version = input.versionId ? this.get('output_versions', input.versionId) : null
      if (version && (version.output_id !== input.outputId || this.mapVersionStatus(version.source) !== 'confirmed' ||
        !verifiedSha256 || version.sha256 !== verifiedSha256)) throw new Error('版本记录已变更，请刷新后重新选择。')
      this.db.prepare(`INSERT INTO output_final_changes (output_id, version_id, version, sha256, changed_at)
        VALUES (?, ?, ?, ?, ?)`).run(input.outputId, input.versionId, version?.version ?? null, version?.sha256 ?? null, new Date().toISOString())
    })()
  }
  resolveOutputVersion(input: unknown): void {
    const parsed: ResolveOutputVersionInput = z.discriminatedUnion('action', [
      z.object({ action: z.literal('confirm'), versionId: id }),
      z.object({ action: z.literal('unlink'), versionId: id }),
      z.object({ action: z.literal('assign'), outputId: id, version: z.number().int().min(1).max(10000), attachmentId: id }),
      z.object({ action: z.literal('dismiss'), outputId: id, version: z.number().int().min(1).max(10000) })
    ]).parse(input)

    if (parsed.action === 'confirm') {
      const row = this.get('output_versions', parsed.versionId)
      if (row.source !== 'unverified_legacy') return
      const output = this.get('outputs', row.output_id)
      const project = this.get('projects', output.project_id)
      const fullPath = inside(this.root(project), row.path)
      if (!present(fullPath)) throw new Error('找不到该版本的文件。请恢复文件或撤回关联。')
      const actualDigest = fileDigestSync(fullPath)
      this.db.prepare(`UPDATE output_versions SET sha256=?, source='user_confirmed' WHERE id=?`).run(actualDigest, parsed.versionId)
      return
    }
    if (parsed.action === 'unlink') {
      const row = this.get('output_versions', parsed.versionId)
      const output = this.get('outputs', row.output_id)
      if (this.outputFinalState(output.id).versionId === row.id) throw new Error('请先取消最终版指定，再撤回历史版本关联。')
      const currentVersion = Number(output.current_version) || 1
      if (Number(row.version) >= currentVersion || !this.isManualHistoricalSource(row.source)) {
        throw new Error('手动关联的历史版本和待核对的版本可撤回关联。')
      }
      this.db.prepare('DELETE FROM output_versions WHERE id=?').run(parsed.versionId)
      return
    }
    if (parsed.action === 'dismiss') {
      const output = this.get('outputs', parsed.outputId)
      const currentVersion = Number(output.current_version) || 1
      if (parsed.version >= currentVersion) throw new Error('请选择缺少记录的历史版本。')
      const existing = this.db.prepare('SELECT id FROM output_versions WHERE output_id=? AND version=?').get(output.id, parsed.version)
      if (existing) throw new Error(`${formatOutputVersion(parsed.version)} 已有记录。`)
      this.db.prepare(`INSERT INTO output_versions
        (id, output_id, version, attachment_id, file_name, path, sha256, created_at, source)
        VALUES (?, ?, ?, NULL, '', '', '', ?, 'missing_confirmed')`)
        .run(randomUUID(), output.id, parsed.version, new Date().toISOString())
      return
    }
    // action === 'assign'
    const output = this.get('outputs', parsed.outputId)
    const currentVersion = Number(output.current_version) || 1
    if (parsed.version >= currentVersion) throw new Error('请选择早于当前版本的版本。')
    const existing = this.db.prepare('SELECT id FROM output_versions WHERE output_id=? AND version=?').get(output.id, parsed.version)
    if (existing) throw new Error(`${formatOutputVersion(parsed.version)} 已有记录。请先撤回版本关联，再选择附件。`)
    const attachment = this.get('attachments', parsed.attachmentId)
    if (attachment.item_id !== output.item_id) throw new Error('请选择此文件项的附件。')
    const claimed = this.db.prepare('SELECT id FROM output_versions WHERE attachment_id=? LIMIT 1').get(attachment.id)
      ?? this.db.prepare('SELECT id FROM outputs WHERE attachment_id=? LIMIT 1').get(attachment.id)
    if (claimed) throw new Error('该附件已有版本关联。请选择其他附件。')
    const project = this.get('projects', output.project_id)
    const fullPath = inside(this.root(project), attachment.path)
    if (!present(fullPath)) throw new Error('找不到所选附件。请恢复文件或选择其他附件。')
    const digest = fileDigestSync(fullPath)
    this.db.prepare(`INSERT INTO output_versions
      (id, output_id, version, attachment_id, file_name, path, sha256, created_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user_confirmed')`)
      .run(randomUUID(), output.id, parsed.version, attachment.id, attachment.name, attachment.path, digest, attachment.created_at)
  }
  reconcileOutputHistoryFromBackup(backupFilePath: string): BackupReconcileResult {
    if (!present(backupFilePath)) throw new Error('找不到备份文件。请重新选择。')
    let backupDb: Database.Database
    try {
      backupDb = new Database(backupFilePath, { readonly: true, fileMustExist: true })
    } catch {
      throw new Error('无法读取备份。请选择 WorkPack 的 SQLite 备份。')
    }
    try {
      const hasOutputs = backupDb.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='outputs'`).get()
      if (!hasOutputs) throw new Error('备份缺少产出记录。请选择包含产出记录的 WorkPack 备份。')

      const backupOutputs = backupDb.prepare('SELECT * FROM outputs').all() as BackupOutput[]
      const backupOutputById = new Map<string, BackupOutput>()
      const backupOutputByAttachment = new Map<string, BackupOutput>()
      const provenFacts = new Map<string, Map<number, { attachmentId: string | null; fileName: string; path: string; sha256: string; createdAt: string }>>()

      const addProven = (outputId: string, version: number, fact: { attachmentId: string | null; fileName: string; path: string; sha256: string; createdAt: string }) => {
        let map = provenFacts.get(outputId)
        if (!map) { map = new Map(); provenFacts.set(outputId, map) }
        map.set(version, fact)
      }

      for (const bo of backupOutputs) {
        backupOutputById.set(bo.id, bo)
        if (bo.attachment_id) backupOutputByAttachment.set(bo.attachment_id, bo)
        addProven(bo.id, Number(bo.current_version) || 1, {
          attachmentId: bo.attachment_id ?? null,
          fileName: bo.file_name,
          path: bo.path,
          sha256: bo.sha256,
          createdAt: bo.updated_at || bo.created_at
        })
      }

      const hasBackupVersions = backupDb.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='output_versions'`).get()
      if (hasBackupVersions) {
        const cols = backupDb.prepare('PRAGMA table_info(output_versions)').all() as Array<{ name: string }>
        const hasSource = cols.some(c => c.name === 'source')
        const rows = backupDb.prepare('SELECT * FROM output_versions').all() as BackupVersion[]
        for (const bv of rows) {
          const bo = backupOutputById.get(bv.output_id)
          // Only trust immutable recorded/migrated_current facts in backup (not manual/unverified links).
          const reliable = hasSource
            ? (bv.source === 'recorded' || bv.source === 'migrated_current')
            : Boolean(bo && Number(bv.version) === Number(bo.current_version))
          if (!reliable) continue
          addProven(bv.output_id, Number(bv.version) || 1, {
            attachmentId: bv.attachment_id ?? null,
            fileName: bv.file_name,
            path: bv.path,
            sha256: bv.sha256,
            createdAt: bv.created_at
          })
        }
      }

      const hasBackupAttachments = backupDb.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='attachments'`).get()
      const backupAttachmentsById = new Map<string, Pick<WorkspaceTables['attachments'], 'id' | 'created_at'>>()
      if (hasBackupAttachments) {
        for (const att of backupDb.prepare('SELECT * FROM attachments').all() as Pick<WorkspaceTables['attachments'], 'id' | 'created_at'>[]) {
          backupAttachmentsById.set(att.id, att)
        }
      }

      const projectFolders = new Map<string, string>()
      for (const project of this.all('projects')) {
        try { projectFolders.set(project.id, this.root(project)) } catch { /* Offline project folder. */ }
      }

      let confirmed = 0
      let revoked = 0
      let mismatched = 0
      const protectedFinals = new Set<string>()
      this.db.transaction(() => {
        const liveOutputs = Array.from(this.outputsWithFinals())
        const finals = new Set(liveOutputs.map(output => output.final_version_id).filter(Boolean))
        const attachments = this.all('active_attachments')
        const liveAttachments = new Map(attachments.map(att => [att.id, att]))
        const liveAttachmentsByItem = groupBy(attachments, 'item_id')

        for (const liveOutput of liveOutputs) {
          const currentVersion = Number(liveOutput.current_version) || 1
          const projectFolder = projectFolders.get(liveOutput.project_id)
          const facts = provenFacts.get(liveOutput.id)

          // 1. Apply explicitly proven version facts from backup, strictly verifying live disk SHA-256!
          if (facts) {
            for (const [version, fact] of facts.entries()) {
              if (version < 1 || version >= currentVersion) continue
              const existing = this.db.prepare('SELECT * FROM output_versions WHERE output_id=? AND version=?').get(liveOutput.id, version) as VersionRow | undefined
              if (existing && (existing.source === 'deleted' || !this.isManualHistoricalSource(existing.source))) continue
              if (existing && finals.has(existing.id)) { protectedFinals.add(existing.id); continue }

              const expectedSha = String(fact.sha256 || '').trim()
              const liveAtt = fact.attachmentId ? liveAttachments.get(fact.attachmentId) : undefined
              // Do not reuse another item's copy or let an old backup cross a removal boundary.
              if (liveAtt && liveAtt.item_id !== liveOutput.item_id) continue
              if (!liveAtt && fact.attachmentId && this.db.prepare('SELECT 1 FROM attachments WHERE id=?').get(fact.attachmentId)) continue
              let candidateAttId = liveAtt?.id ?? null
              let candidatePath = liveAtt ? String(liveAtt.path) : String(fact.path || '')
              let candidateFileName = liveAtt ? String(liveAtt.name) : String(fact.fileName || '')
              let diskSha = this.diskDigestForRelativePath(projectFolder, candidatePath)
              let hashVerified = Boolean(expectedSha && diskSha && diskSha === expectedSha)

              // If the attachment was relocated to another file in an older version, also check if another
              // unclaimed attachment on the same item or the original backup path still holds the exact SHA-256 bytes.
              if (!hashVerified && expectedSha && projectFolder) {
                for (const itemAtt of liveAttachmentsByItem.get(liveOutput.item_id) ?? []) {
                  const claimed = this.db.prepare('SELECT id FROM output_versions WHERE attachment_id=? AND NOT (output_id=? AND version=?) LIMIT 1')
                    .get(itemAtt.id, liveOutput.id, version)
                    ?? this.db.prepare('SELECT id FROM outputs WHERE attachment_id=? LIMIT 1').get(itemAtt.id)
                  if (claimed) continue
                  const attSha = this.diskDigestForRelativePath(projectFolder, itemAtt.path)
                  if (attSha === expectedSha) {
                    candidateAttId = itemAtt.id
                    candidatePath = itemAtt.path
                    candidateFileName = itemAtt.name
                    diskSha = attSha
                    hashVerified = true
                    break
                  }
                }
                if (!hashVerified && fact.path && fact.path !== candidatePath) {
                  const backupPathSha = this.diskDigestForRelativePath(projectFolder, fact.path)
                  if (backupPathSha === expectedSha) {
                    candidateAttId = null
                    candidatePath = fact.path
                    candidateFileName = fact.fileName
                    diskSha = backupPathSha
                    hashVerified = true
                  }
                }
              }

              if (!hashVerified) {
                // Disk file is missing or its actual SHA-256 does NOT match the backup's proven V_k hash!
                // Never mark a content-mismatched file as confirmed.
                mismatched++
                if (existing) {
                  if (existing.attachment_id === candidateAttId && existing.path === candidatePath) {
                    // Same attachment, but content on disk was replaced (e.g. legacy relocate) -> demote/keep unverified with actual disk hash.
                    if (existing.source !== 'unverified_legacy' || (diskSha && existing.sha256 !== diskSha)) {
                      this.db.prepare(`UPDATE output_versions SET sha256=?, source='unverified_legacy' WHERE id=?`)
                        .run(diskSha || existing.sha256, existing.id)
                      if (existing.source !== 'unverified_legacy') revoked++
                    }
                  } else {
                    // Existing row pointed to a completely wrong attachment (e.g. user mis-picked or heuristic mis-linked) -> revoke it!
                    this.db.prepare('DELETE FROM output_versions WHERE id=?').run(existing.id)
                    revoked++
                    if (candidateAttId && diskSha) {
                      const claimedElsewhere = this.db.prepare('SELECT id FROM output_versions WHERE attachment_id=? LIMIT 1').get(candidateAttId)
                      if (!claimedElsewhere) {
                        this.db.prepare(`INSERT INTO output_versions
                          (id, output_id, version, attachment_id, file_name, path, sha256, created_at, source)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unverified_legacy')`)
                          .run(randomUUID(), liveOutput.id, version, candidateAttId, candidateFileName, candidatePath, diskSha, fact.createdAt)
                      }
                    }
                  }
                } else if (candidateAttId && diskSha) {
                  const claimedElsewhere = this.db.prepare('SELECT id FROM output_versions WHERE attachment_id=? LIMIT 1').get(candidateAttId)
                  if (!claimedElsewhere) {
                    this.db.prepare(`INSERT INTO output_versions
                      (id, output_id, version, attachment_id, file_name, path, sha256, created_at, source)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unverified_legacy')`)
                      .run(randomUUID(), liveOutput.id, version, candidateAttId, candidateFileName, candidatePath, diskSha, fact.createdAt)
                  }
                }
                continue
              }

              // `hashVerified === true`: live disk file's actual SHA-256 equals `expectedSha`!
              // Free `candidateAttId` if a wrong manual/unverified row on another version slot was holding it.
              if (candidateAttId) {
                const conflicting = this.db.prepare(
                  `SELECT id, source, version FROM active_output_versions WHERE attachment_id=? AND NOT (output_id=? AND version=?)`
                ).all(candidateAttId, liveOutput.id, version) as Pick<VersionRow, 'id' | 'source' | 'version'>[]
                for (const conflict of conflicting) {
                  if (finals.has(conflict.id)) { protectedFinals.add(conflict.id); continue }
                  if (this.isManualHistoricalSource(conflict.source)) {
                    this.db.prepare('DELETE FROM output_versions WHERE id=?').run(conflict.id)
                    revoked++
                  }
                }
                const stillClaimed = this.db.prepare(
                  `SELECT id FROM output_versions WHERE attachment_id=? AND NOT (output_id=? AND version=?) LIMIT 1`
                ).get(candidateAttId, liveOutput.id, version)
                if (stillClaimed) continue
              }

              if (existing) {
                if (existing.attachment_id === candidateAttId && existing.path === candidatePath) {
                  if (existing.source !== 'recorded' || existing.sha256 !== expectedSha) {
                    this.db.prepare(`UPDATE output_versions SET file_name=?, path=?, sha256=?, source='recorded' WHERE id=?`)
                      .run(candidateFileName, candidatePath, expectedSha, existing.id)
                    if (existing.source === 'unverified_legacy') confirmed++
                  }
                } else {
                  this.db.prepare('DELETE FROM output_versions WHERE id=?').run(existing.id)
                  revoked++
                  this.db.prepare(`INSERT INTO output_versions
                    (id, output_id, version, attachment_id, file_name, path, sha256, created_at, source)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'recorded')`)
                    .run(randomUUID(), liveOutput.id, version, candidateAttId, candidateFileName, candidatePath, expectedSha, fact.createdAt)
                  confirmed++
                }
              } else {
                this.db.prepare(`INSERT INTO output_versions
                  (id, output_id, version, attachment_id, file_name, path, sha256, created_at, source)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'recorded')`)
                  .run(randomUUID(), liveOutput.id, version, candidateAttId, candidateFileName, candidatePath, expectedSha, fact.createdAt)
                confirmed++
              }
            }
          }

          // 2. Revoke any remaining manual/unverified historical rows definitively refuted by the backup.
          const candidateRows = this.db.prepare(
            `SELECT * FROM output_versions WHERE output_id=? AND version < ? AND source IN ('unverified_legacy', 'user_confirmed')`
          ).all(liveOutput.id, currentVersion) as VersionRow[]
          const backupOutput = backupOutputById.get(liveOutput.id)
          for (const row of candidateRows) {
            if (!row.attachment_id) continue
            let refuted = false
            const ownerInBackup = backupOutputByAttachment.get(row.attachment_id)
            if (ownerInBackup && ownerInBackup.id !== liveOutput.id) refuted = true
            if (backupOutput) {
              const backupVersion = Number(backupOutput.current_version) || 1
              const rowVersion = Number(row.version) || 1
              const backupAtt = backupAttachmentsById.get(row.attachment_id)
              if (backupVersion === rowVersion && backupOutput.attachment_id && backupOutput.attachment_id !== row.attachment_id) {
                refuted = true
              } else if (backupAtt && backupAtt.created_at < backupOutput.created_at) {
                refuted = true
              } else if (backupVersion < rowVersion && backupAtt) {
                refuted = true
              }
            }
            if (refuted) {
              if (finals.has(row.id)) { protectedFinals.add(row.id); continue }
              this.db.prepare('DELETE FROM output_versions WHERE id=?').run(row.id)
              revoked++
            }
          }
        }
      })()

      const remainingPending = this.listOutputs().reduce(
        (count, output) => count + output.pendingVersions.length + output.versions.filter(v => v.status === 'unverified').length,
        0
      )
      return { confirmed, revoked, mismatched, remainingPending, ...(protectedFinals.size ? { protectedFinals: protectedFinals.size } : {}) }
    } finally {
      backupDb.close()
    }
  }
  private checkOutputType(sourceFile: string) {
    if (!isSupportedDocumentName(sourceFile)) {
      throw new Error('请在项目文件夹中核对并打开此文件。')
    }
  }
  private archiveLocator(output: OutputRow, version: VersionRow): ArchiveLocator {
    if (!version.git_commit) throw new Error('该版本没有可用的归档记录。')
    return { projectId: output.project_id, outputId: output.id, version: version.version, commit: version.git_commit, sha256: version.sha256 }
  }
  outputExportContext(outputId: string) {
    const output = this.get('outputs', outputId)
    const project = this.get('projects', output.project_id)
    const event = this.get('events', output.event_id)
    return { projectId: project.id, projectName: project.name, eventName: event.name, name: output.name }
  }
  savedOutputVersion(versionId: string) {
    const version = this.get('output_versions', versionId)
    const output = this.get('outputs', version.output_id)
    if (this.mapVersionStatus(version.source) !== 'confirmed' || !version.sha256) throw new Error('请先核对该版本的原件。')
    this.checkOutputType(version.file_name)
    const target = version.git_commit
      ? { archive: this.archiveLocator(output, version), sourceFile: safeFileName(version.file_name), expectedSha256: version.sha256, version: version.version }
      : this.describeOutputFile(output, version)
    return { target, projectId: output.project_id, itemId: output.item_id,
      outputId: output.id, name: safeFileName(version.git_name || version.file_name) }
  }
  private describeOutputFile(output: OutputRow, version?: VersionRow): OutputFileTarget {
    if (version?.git_commit && version.version < output.current_version) {
      const sourceFile = safeFileName(version.file_name)
      this.checkOutputType(sourceFile)
      return { sourceFile, expectedSha256: version.sha256, version: version.version,
        archive: this.archiveLocator(output, version) }
    }
    if (version && (version.source === 'deleted' || version.source === 'missing_confirmed' || !version.path)) {
      throw new Error(version.source === 'deleted' ? '该版本已删除。' : '该历史版本已标记为缺少原件。')
    }
    const record = version ?? output
    const project = this.get('projects', output.project_id)
    const sourceFile = inside(this.root(project), record.path)
    if (!present(sourceFile)) throw new Error(`找不到${version ? '历史版本' : '产出'}文件。请检查项目文件夹。`)
    this.checkOutputType(sourceFile)
    return {
      sourceFile,
      expectedSha256: version?.source === 'unverified_legacy' ? '' : String(record.sha256 || '').trim(),
      version: Number(version?.version ?? output.current_version) || 1
    }
  }
  outputFileTarget(outputId: string): OutputFileTarget {
    return this.describeOutputFile(this.get('outputs', outputId))
  }
  outputVersionFileTarget(versionId: string): OutputFileTarget {
    const version = this.get('output_versions', versionId)
    return this.describeOutputFile(this.get('outputs', version.output_id), version)
  }
  verifyOutputCopy(target: OutputFileTarget, actualSha256: string) {
    if (target.expectedSha256 && actualSha256 !== target.expectedSha256) {
      this.outputDigests.delete(pathKey(target.sourceFile))
      throw new Error(`${formatOutputVersion(target.version)} 文件内容与已登记记录不一致，请重新定位该版本的原件。`)
    }
  }
  private checkedOutputPath(target: OutputFileTarget) {
    if (target.archive) throw new Error('请从版本列表打开历史副本。')
    if (target.expectedSha256) {
      this.verifyOutputCopy(target, fileDigestSync(target.sourceFile))
    }
    return target.sourceFile
  }
  outputPath(outputId: string) {
    return this.checkedOutputPath(this.outputFileTarget(outputId))
  }
  outputVersionPath(versionId: string) {
    return this.checkedOutputPath(this.outputVersionFileTarget(versionId))
  }
  private resolveTemplateAsset(template: WorkspaceTables['templates'], assetId?: string): { sourceFile: string; originalFileName: string } {
    const asset = assetId
      ? this.db.prepare('SELECT * FROM assets WHERE id=? AND template_id=?').get(assetId, template.id) as WorkspaceTables['assets'] | undefined
      : this.db.prepare('SELECT * FROM assets WHERE template_id=? ORDER BY rowid LIMIT 1').get(template.id) as WorkspaceTables['assets'] | undefined
    if (!asset) {
      throw new Error(
        assetId
          ? `找不到「${template.name}」指定的模板文件，请刷新后重试。`
          : `请先在文件库为「${template.name}」导入模板文件。`
      )
    }
    const sourceFile = inside(this.templateRoot, asset.path, '模板')
    if (!present(sourceFile)) throw new Error(`找不到「${template.name}」的模板文件。请在文件库重新导入。`)
    this.checkOutputType(asset.name)
    return { sourceFile, originalFileName: asset.name }
  }
  resolveTemplateEditTarget(input: unknown): {
    projectId: string
    eventId: string
    itemId: string
    templateId: string
    sourceFile: string
    originalFileName: string
    rollbackNewItem?: () => void
  } {
    const data = templateEditInput.parse(input)

    if (!folderPresent(this.templateRoot)) throw new Error('模板目录不可用。请连接磁盘，或在设置中选择位置。')

    if (data.itemId) {
      const { item, event, project } = this.projectForItem(data.itemId)
      this.root(project)
      const templateId = data.templateId ?? item.template_id ?? undefined
      if (!templateId) throw new Error('此文件项暂无模板。请在文件库选择模板并新建草稿。')
      const template = this.get('templates', templateId)
      const { sourceFile, originalFileName } = this.resolveTemplateAsset(template, data.assetId)
      return { projectId: project.id, eventId: event.id, itemId: item.id, templateId: template.id, sourceFile, originalFileName }
    }

    if (!data.eventId || !data.templateId) throw new Error('请选择事项和模板文件。')
    const event = this.get('events', data.eventId)
    const project = this.get('projects', event.project_id)
    this.root(project)
    const template = this.get('templates', data.templateId)
    const { sourceFile, originalFileName } = this.resolveTemplateAsset(template, data.assetId)

    const existing = this.db.prepare('SELECT id FROM items WHERE event_id=? AND template_id=? ORDER BY rowid LIMIT 1').get(event.id, template.id) as { id: string } | undefined
    if (existing) {
      if (!this.db.prepare('SELECT 1 FROM active_items WHERE id=?').get(existing.id)) {
        throw new Error('此模板对应的文件项已移除。请先在左侧「已移除」中恢复。')
      }
      return { projectId: project.id, eventId: event.id, itemId: existing.id, templateId: template.id, sourceFile, originalFileName }
    }

    const itemId = randomUUID(), taskId = randomUUID()
    const purpose = (this.db.prepare('SELECT purpose FROM library_meta WHERE template_id=?').get(template.id) as { purpose: string } | undefined)?.purpose ?? ''
    this.db.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO event_templates VALUES (?, ?)').run(event.id, template.id)
      this.db.prepare('INSERT INTO items (id, event_id, name, note, required, states, template_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(itemId, event.id, template.name, purpose, '[]', '{}', template.id)
      this.db.prepare('INSERT INTO document_tasks VALUES (?, ?, ?, 0, 0)').run(taskId, itemId, '准备文件')
      if (!event.template_id) this.db.prepare('UPDATE events SET template_id=? WHERE id=?').run(template.id, event.id)
    })()
    const rollbackNewItem = () => this.db.transaction(() => {
      // An ancestor can be hidden while an editor is starting. Only roll back the exact
      // empty item and default task we created, including when the parent is now hidden.
      const untouched = this.db.prepare(`SELECT 1 FROM items i
        WHERE i.id=? AND i.event_id=? AND i.template_id=? AND i.name=? AND i.note=?
          AND NOT EXISTS (SELECT 1 FROM attachments WHERE item_id=i.id)
          AND NOT EXISTS (SELECT 1 FROM edit_sessions WHERE item_id=i.id)
          AND NOT EXISTS (SELECT 1 FROM outputs WHERE item_id=i.id)
          AND (SELECT count(*) FROM document_tasks WHERE item_id=i.id)=1
          AND EXISTS (SELECT 1 FROM document_tasks WHERE item_id=i.id AND id=? AND position=0 AND done=0 AND name='准备文件')
      `).get(itemId, event.id, template.id, template.name, purpose, taskId)
      if (!untouched) return
      this.deleteItemRecords({ id: itemId, event_id: event.id, template_id: template.id })
    })()
    return { projectId: project.id, eventId: event.id, itemId, templateId: template.id, sourceFile, originalFileName, rollbackNewItem }
  }
  resolveAttachmentEditTarget(attachmentId: string): {
    projectId: string
    eventId: string
    itemId: string
    attachmentId: string
    sourceFile: string
    originalFileName: string
  } {
    const sourceFile = this.attachmentPath(attachmentId)
    const attachment = this.get('attachments', attachmentId)
    const { item, event, project } = this.projectForItem(attachment.item_id)
    return { projectId: project.id, eventId: event.id, itemId: item.id, attachmentId: attachment.id, sourceFile, originalFileName: attachment.name }
  }
  resolveOutputEditTarget(outputId: string, versionId?: string): OutputFileTarget & {
    projectId: string
    eventId: string
    itemId: string
    outputId: string
    originalFileName: string
    currentVersionId: string
  } {
    const output = this.get('outputs', outputId)
    const version = versionId ? this.get('output_versions', versionId) : undefined
    if (version && version.output_id !== output.id) throw new Error('所选历史版本不属于该产出文件。')
    return {
      ...this.describeOutputFile(output, version),
      projectId: output.project_id,
      eventId: output.event_id,
      itemId: output.item_id,
      outputId: output.id,
      currentVersionId: this.currentOutputVersion(output.id).id,
      originalFileName: String(version?.git_name || version?.file_name || output.file_name)
    }
  }
  outputForAttachment(attachmentId: string): ProjectOutput | null {
    const row = this.db.prepare('SELECT id FROM active_outputs WHERE attachment_id=? ORDER BY rowid DESC LIMIT 1').get(attachmentId) as { id: string } | undefined
    if (!row) return null
    return this.loadOutputs(undefined, row.id)[0] ?? null
  }
  outputVersionForAttachment(attachmentId: string): OutputVersion | null {
    const row = this.db.prepare(`SELECT id, output_id FROM active_output_versions WHERE attachment_id=? AND source != 'deleted' ORDER BY version DESC, rowid DESC LIMIT 1`).get(attachmentId) as { id: string; output_id: string } | undefined
    if (!row) return null
    const output = this.loadOutputs(undefined, row.output_id)[0]
    return output?.versions.find(ver => ver.id === row.id) ?? null
  }
  createEditSession(record: {
    id: string
    projectId: string
    eventId: string
    itemId: string
    sourceKind: 'template' | 'attachment' | 'output'
    sourceId: string
    outputId?: string | null
    baseCurrentVersionId?: string | null
    fileName: string
    draftPath: string
    editorId: string
    initialSha256: string
  }): EditSession {
    // The target may have been removed while the editor or draft copy was being prepared.
    const owner = this.db.prepare(`SELECT 1 FROM active_items i JOIN events e ON e.id=i.event_id
      WHERE i.id=? AND e.id=? AND e.project_id=?`).get(record.itemId, record.eventId, record.projectId)
    if (!owner) throw new Error('草稿所属项目、事项或文件项已变更，请刷新后重试。')
    const sourceExists = record.sourceKind === 'template'
      ? this.db.prepare('SELECT 1 FROM templates WHERE id=?').get(record.sourceId)
      : record.sourceKind === 'attachment'
        ? this.db.prepare('SELECT 1 FROM active_attachments WHERE id=? AND item_id=?').get(record.sourceId, record.itemId)
        : this.db.prepare('SELECT 1 FROM active_outputs WHERE id=? AND item_id=?').get(record.sourceId, record.itemId)
    if (!sourceExists) throw new Error('草稿来源已变更，请刷新后重试。')
    const now = new Date().toISOString()
    this.db.prepare(`INSERT INTO edit_sessions
      (id, project_id, event_id, item_id, source_kind, source_id, output_id, file_name, draft_path, editor_id, initial_sha256, current_sha256, created_at, updated_at, base_current_version_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(record.id, record.projectId, record.eventId, record.itemId, record.sourceKind, record.sourceId, record.outputId ?? null, record.fileName, record.draftPath, record.editorId, record.initialSha256, record.initialSha256, now, now, record.baseCurrentVersionId ?? null)
    return this.getEditSession(record.id)
  }
  updateEditSessionDigest(sessionId: string, currentSha256: string): EditSession {
    this.get('edit_sessions', sessionId)
    this.db.prepare('UPDATE edit_sessions SET current_sha256=?, updated_at=? WHERE id=?').run(currentSha256, new Date().toISOString(), sessionId)
    return this.getEditSession(sessionId)
  }
  updateEditSessionEditor(sessionId: string, editorId: string) {
    this.get('edit_sessions', sessionId)
    this.db.prepare('UPDATE edit_sessions SET editor_id=?, updated_at=? WHERE id=?').run(editorId, new Date().toISOString(), sessionId)
  }
  deleteEditSessionRecord(sessionId: string) {
    this.db.prepare('DELETE FROM edit_sessions WHERE id=?').run(sessionId)
  }
  async exportPathIsReserved(file: string, batch?: ExportReservations) {
    if (batch && !batch.mayContain(file)) return false
    // The caller resolved the parent with native realpath (including Windows
    // short names). Resolve roots the same way, without requiring the file.
    const templates = this.templateRoot
    const library = fs.promises.realpath(templates).catch(() => path.resolve(templates))
    const projects = await Promise.all(this.all('projects').map(async project => ({
      project, root: await fs.promises.realpath(project.folder).catch(() => path.resolve(project.folder))
    })))
    const root = await library
    if (isSameOrInside(file, root)) {
      const key = pathKey(file)
      const assets = this.db.prepare<[], { path: string }>('SELECT path FROM assets')
      for (const asset of assets.iterate()) {
        try {
          if (pathKey(descendant(root, asset.path, '模板')) === key) return true
        } catch { /* Invalid legacy paths cannot identify a file in this directory. */ }
      }
    }
    return projects.some(({ project, root }) => isSameOrInside(file, root) &&
      this.reservedProjectPaths(project.id, root).has(pathKey(file)))
  }
  private recoverRetiredCopy(p: Record<string, string>) {
    // This runs before the visibility views are installed. Never unlink a file on recovery.
    const row = this.db.prepare(`SELECT pr.id, pr.folder FROM attachments a
      JOIN items i ON i.id=a.item_id JOIN events e ON e.id=i.event_id JOIN projects pr ON pr.id=e.project_id
      WHERE pr.id=? AND a.id=? AND a.item_id=? AND a.path=?
        AND NOT EXISTS (SELECT 1 FROM output_versions WHERE attachment_id=a.id)
        AND NOT EXISTS (SELECT 1 FROM outputs WHERE attachment_id=a.id)
        AND NOT EXISTS (SELECT 1 FROM edit_sessions WHERE source_kind='attachment' AND source_id=a.id)`)
      .get(p.projectId, p.attachmentId, p.itemId, p.relative) as ProjectFolder | undefined
    if (!row) return true
    const file = inside(this.root(row), p.relative)
    // During the exclusive copy the old file has already been removed. Any
    // partial or foreign bytes at that name are not the previous attachment.
    if (p.phase !== 'copying' && fs.lstatSync(file, { throwIfNoEntry: false })) return true
    this.db.prepare('DELETE FROM attachments WHERE id=? AND item_id=? AND path=?')
      .run(p.attachmentId, p.itemId, p.relative)
    return true
  }
  async retireOutputFile(projectId: string, itemId: string, previous: OutputCopy, replacement?: OutputCopy & { sha256: string }) {
    const root = this.projectPath(projectId)
    const file = inside(root, previous.path)
    const unclaimed = this.db.prepare(`SELECT 1 FROM attachments WHERE id=? AND item_id=? AND path=?
      AND NOT EXISTS (SELECT 1 FROM output_versions WHERE attachment_id=attachments.id)
      AND NOT EXISTS (SELECT 1 FROM outputs WHERE attachment_id=attachments.id)
      AND NOT EXISTS (SELECT 1 FROM edit_sessions WHERE source_kind='attachment' AND source_id=attachments.id)`)
    const canRelease = () => unclaimed.get(previous.attachmentId, itemId, previous.path) &&
      !this.reservedProjectPaths(projectId, root, { attachmentId: previous.attachmentId }).has(pathKey(file))
    if (!canRelease()) return
    const initial = { projectId, itemId, attachmentId: previous.attachmentId, relative: previous.path, phase: 'release' }
    const operation = this.beginOperation('retire-output-copy', initial)
    const advance = (relative: string, phase: 'copying' | 'release') => {
      const result = this.db.prepare('UPDATE pending_operations SET payload=? WHERE id=?')
        .run(JSON.stringify({ ...initial, relative, phase }), operation)
      if (!result.changes) throw new Error('产出清理记录已变化。')
    }
    try {
      if (!unlinkUnchangedCopy(file, previous.fingerprint)) return
      const numbered = replacement && inside(root, replacement.path)
      if (!replacement?.fingerprint || !numbered || path.dirname(previous.path) !== path.dirname(replacement.path) ||
        fileFingerprint(numbered) !== replacement.fingerprint) return
      advance(previous.path, 'copying')
      // The numbered copy remains current until the exclusive copy has been verified.
      await fs.promises.copyFile(numbered, file, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
      const before = fileFingerprint(inside(root, previous.path))
      if (!before || await fileDigest(file) !== replacement.sha256 || fileFingerprint(inside(root, previous.path)) !== before) return
      if (this.projectPath(projectId) !== root || !canRelease()) return
      if (fileFingerprint(inside(root, replacement.path)) !== replacement.fingerprint) return
      if (this.reservedProjectPaths(projectId, root, { attachmentId: replacement.attachmentId }).has(pathKey(numbered))) return
      const name = path.basename(previous.path)
      this.db.transaction(() => {
        const move = this.db.prepare('UPDATE attachments SET name=?, path=? WHERE id=? AND item_id=? AND path=?')
        const changed = move.run(name, previous.path, replacement.attachmentId, itemId, replacement.path)
        if (!changed.changes) throw new Error('当前产出位置已变化。')
        move.run(path.basename(numbered), replacement.path, previous.attachmentId, itemId, previous.path)
        this.db.prepare('UPDATE outputs SET file_name=?, path=? WHERE attachment_id=?').run(name, previous.path, replacement.attachmentId)
        this.db.prepare('UPDATE output_versions SET file_name=?, path=? WHERE attachment_id=?').run(name, previous.path, replacement.attachmentId)
        advance(replacement.path, 'release')
      })()
      unlinkUnchangedCopy(numbered, replacement.fingerprint)
    } finally {
      // Read the committed phase even if the path swap rolled back. A locked
      // original or numbered copy remains registered while it still exists.
      const entry = this.db.prepare('SELECT payload FROM pending_operations WHERE id=?').get(operation) as { payload: string } | undefined
      if (entry && this.recoverRetiredCopy(JSON.parse(entry.payload))) this.endOperation(operation)
    }
  }
  outputWriteDirectory(itemId: string) {
    const { item, event, project } = this.projectForItem(itemId)
    return inside(this.root(project), path.join('事项', `${event.date}_${event.id}`, item.id))
  }
  assertOutputOwner(itemId: string, projectId: string) {
    if (this.projectForItem(itemId).project.id !== projectId) throw new Error('产出所属项目已变化，请刷新后重试。')
  }
  outputImportTarget(itemId: string, outputId: string | null, source: string) {
    const { project } = this.projectForItem(itemId)
    this.checkOutputType(managedFileName(path.basename(source)))
    if (outputId) {
      const output = this.get('outputs', outputId)
      if (output.item_id !== itemId || output.project_id !== project.id) throw new Error('请选择当前文件项下的产出。')
      this.assertNoDrafts(output.attachment_id ? [output.attachment_id] : [], outputId)
      const current = this.db.prepare('SELECT source, sha256 FROM output_versions WHERE output_id=? AND version=?')
        .get(outputId, output.current_version) as Pick<VersionRow, 'source' | 'sha256'> | undefined
      if (!current?.sha256 || this.mapVersionStatus(current.source) !== 'confirmed') throw new Error('请先核对当前版本的原件。')
    }
    return project.id
  }
  recordOutput(stagedFile: string, input: {
    sessionId?: string; stagedOperation?: string; itemId: string; projectId: string; outputId: string; version: number; previousVersion?: number
    sha256: string; completePrepTask?: boolean; prepared?: PreparedOutput; imported?: boolean
    restoredFrom?: { id: string; version: number }
    confirmation?: import('../shared/model').OutputUploadConfirmation
  }): OutputCopy {
    const { item, event, project } = this.projectForItem(input.itemId)
    const { sessionId, outputId, version, sha256, prepared } = input
    const previousVersion = input.previousVersion ?? (version - 1)
    const session = sessionId ? this.get('edit_sessions', sessionId) : null
    if (project.id !== input.projectId || (session && (session.item_id !== item.id || (session.output_id && session.output_id !== outputId)))) {
      throw new Error('产出所属事项已变化，请刷新后重试。')
    }
    const root = this.root(project)
    const now = new Date().toISOString()
    const originalName = path.basename(stagedFile)
    this.checkOutputType(originalName)
    return this.atomic((files, dirs) => {
      const confirmation = input.confirmation
      const displayName = outputDisplayName.optional().parse(confirmation?.displayName)
      const details = outputVersionDetails.optional().parse(confirmation?.details)
      if (confirmation) {
        if (displayName && version !== 1) throw new Error('只能为新增产出填写显示名称。')
        if (!details && !displayName && !confirmation.tasks.length) throw new Error('请至少选择一项待办或填写版本信息。')
        if (new Set(confirmation.tasks.map(task => task.id)).size !== confirmation.tasks.length) throw new Error('待办不能重复。')
        if (version > 1) {
          const current = this.db.prepare(`SELECT v.id FROM active_outputs o JOIN output_versions v
            ON v.output_id=o.id AND v.version=o.current_version WHERE o.id=? AND o.item_id=?`).get(outputId, item.id) as { id: string } | undefined
          if (!confirmation.expectedCurrentVersionId || current?.id !== confirmation.expectedCurrentVersionId) {
            throw new Error('当前产出版本已变化，请重新核对。')
          }
        }
        for (const selected of confirmation.tasks) {
          const task = this.get('document_tasks', selected.id)
          // The snapshot presents preparation as incomplete while all on-disk files are missing.
          if (!task || task.item_id !== item.id || task.name !== selected.name ||
              (task.done && (task.position !== 0 || this.hasFile(item.id, root)))) {
            throw new Error('所选待办已变化，请重新选择。')
          }
        }
      }
      const target = this.mkdir(root, path.join('事项', `${event.date}_${event.id}`, item.id), dirs)
      const operation = session && input.stagedOperation
      const copied = this.copy(stagedFile, target, files, originalName, this.reservedProjectPaths(project.id, root),
        operation ? file => this.publishStagedDraft(stagedFile, file, operation, project.id, sha256) : undefined)
      const relativePath = path.relative(root, copied)
      const fileName = path.basename(copied)
      const attachmentId = randomUUID()
      this.clearInactivePreparation(item.id, root)
      this.db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?, ?)').run(attachmentId, item.id, fileName, relativePath, now)
      if (version === 1 && (input.imported || (session && !session.output_id))) {
        this.db.prepare(`INSERT INTO outputs
          (id, project_id, event_id, item_id, attachment_id, name, file_name, path, sha256, current_version, source_kind, source_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`)
          .run(outputId, project.id, event.id, item.id, attachmentId, displayName || path.parse(originalName).name.trim() || item.name,
            fileName, relativePath, sha256, session?.source_kind ?? 'import', session?.source_id ?? attachmentId, now, now)
      } else {
        const update = this.db.prepare(`UPDATE outputs SET attachment_id=?, file_name=?, path=?, sha256=?, current_version=?, updated_at=?
          WHERE id=? AND item_id=? AND current_version=? AND EXISTS (SELECT 1 FROM active_outputs a WHERE a.id=outputs.id)`)
          .run(attachmentId, fileName, relativePath, sha256, version, now, outputId, item.id, previousVersion)
        if (!update.changes) throw new Error('当前版本已变化，请刷新后重试。')
      }
      // Keep numbering independent of edits, restores, label changes and deleted versions.
      let label: string | null = null
      if (input.imported) {
        const counter = this.db.prepare('UPDATE outputs SET import_count=import_count+1 WHERE id=? RETURNING import_count')
          .get(outputId) as { import_count: number }
        label = `添加文件${counter.import_count}`
      }
      const versionId = randomUUID()
      this.db.prepare(`INSERT INTO output_versions
        (id, output_id, version, attachment_id, file_name, path, sha256, created_at, source, git_commit, git_name, label)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'recorded', ?, ?, ?)`)
        .run(versionId, outputId, version, attachmentId, fileName, relativePath, sha256, now,
          prepared?.commit ?? null, prepared?.manifest.originalName ?? null, label)
      if (details) {
        this.db.prepare('INSERT INTO output_version_details (version_id, note, operator_name) VALUES (?, ?, ?)')
          .run(versionId, details.note, details.operator)
      }
      if (input.restoredFrom) {
        const source = this.get('output_versions', input.restoredFrom.id)
        if (source.output_id !== outputId || source.version !== input.restoredFrom.version ||
            source.version >= version || source.sha256 !== sha256 || this.mapVersionStatus(source.source) !== 'confirmed') {
          throw new Error('恢复来源已变化，请重新选择历史版本。')
        }
        this.db.prepare('INSERT INTO output_restore_sources (version_id, source_id, source_number) VALUES (?, ?, ?)')
          .run(versionId, source.id, source.version)
      }
      if (prepared) {
        // The current file switches atomically with its history record. If cleanup
        // is interrupted, the old attachment stays available as an extra copy.
        this.db.prepare(`UPDATE output_versions SET path='', attachment_id=NULL
          WHERE output_id=? AND version=? AND git_commit IS NOT NULL`).run(outputId, previousVersion)
        const result = this.db.prepare('UPDATE output_git_heads SET head=?, pending=NULL WHERE project_id=? AND pending=?')
          .run(prepared.commit, project.id, prepared.commit)
        if (!result.changes) throw new Error('产出版本保存状态已变化。')
      }
      if (input.completePrepTask) this.db.prepare('UPDATE document_tasks SET done=1 WHERE item_id=? AND position=0').run(item.id)
      if (confirmation?.tasks.length) {
        const complete = this.db.prepare('UPDATE document_tasks SET done=1 WHERE id=? AND item_id=? AND name=? AND (done=0 OR position=0)')
        for (const task of confirmation.tasks) {
          if (!complete.run(task.id, item.id, task.name).changes) throw new Error('所选待办已变化，请重新选择。')
        }
      }
      if (sessionId) this.db.prepare('DELETE FROM edit_sessions WHERE id=?').run(sessionId)
      return { attachmentId, path: relativePath, fingerprint: fileFingerprint(copied) }
    })
  }
}
