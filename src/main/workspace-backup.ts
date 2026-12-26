import { setImmediate } from 'node:timers/promises'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { GitOutputStore, sha256File, type ManagedGit } from './git-output-store'
import { listRetainedCopies } from './retained-copies'
import { maxIndexBytes, validateBackupPaths } from './workspace-backup-paths'
import { physicalOutputChecks, verifyPhysicalOutputs } from './workspace-output-check'
import { fileFingerprint, inside, isSameOrInside, matchesProjectMarker, type WorkPackService } from './service'
import type { WorkspaceBackupResult, WorkspaceBackupProgress } from '../shared/model'
import { createWorkspaceStage, type WorkspaceStage } from './workspace-stage'

const files = fs.promises
const projectId = z.string().uuid()
export const backupIndexName = 'workpack-backup.json'
// A snapshot must never be mistaken for a live workspace pointing at the original project folders.
export const backupDatabaseName = 'workspace.sqlite'
type BackupFile = { path: string; bytes: number; sha256: string }
export type ProjectRow = { id: string; name: string; folder: string; repository: string | null; head: string | null }
type Source = { base: string; relative: string; fingerprint: string }

function revision(service: WorkPackService) {
  const db = service.db
  if (!db.open || service.templateMoveInProgress || db.prepare('SELECT 1 FROM pending_operations LIMIT 1').get()) {
    throw new Error('还有未完成的文件操作。请连接项目磁盘，重新打开 WorkPack 后再试。')
  }
  if (db.prepare('SELECT 1 FROM output_git_heads WHERE pending IS NOT NULL LIMIT 1').get()) {
    throw new Error('还有未完成的文件操作。请在工作台重试产出版本恢复后再备份。')
  }
  return JSON.stringify([service.dataDirectory, service.templateRoot, service.projectRoot,
    db.pragma('data_version', { simple: true }), db.prepare('SELECT total_changes() AS n').get()])
}

function assertRevision(service: WorkPackService, starting: string) {
  if (revision(service) !== starting) throw new Error('备份期间工作空间有变化。请等待保存完成后重试。')
}

function requireFile(base: string, relative: string) {
  const full = inside(base, relative, '备份来源')
  const fingerprint = fileFingerprint(full)
  if (!fingerprint) throw new Error(`找不到登记文件或无法读取，请先核对文件位置。\n${full}`)
  return { base, relative, fingerprint }
}

function sourcePath(source: Source) {
  const full = inside(source.base, source.relative, '备份来源')
  if (fileFingerprint(full) !== source.fingerprint) throw new Error(`备份期间文件有变化，请关闭编辑器后重试。\n${full}`)
  return full
}

function snapshotDatabase(service: WorkPackService, staging: WorkspaceStage) {
  const file = path.join(staging.root, backupDatabaseName)
  const image = service.db.serialize()
  if (!image?.byteLength) throw new Error('无法生成数据库备份')
  staging.write(file, image, 'database')
  staging.verifyTree()
  const db = new Database(file, { fileMustExist: true })
  try {
    // Keep the copy self-contained even on media where WAL sidecars cannot be created.
    db.pragma('journal_mode = DELETE')
    if (db.pragma('quick_check', { simple: true }) !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('备份数据库未通过完整性检查。')
    }
    return db.pragma('user_version', { simple: true }) as number
  } finally { db.close(); staging.seal(file) }
}

function registeredFiles(service: WorkPackService) {
  // Read the base tables. A recoverable removal must keep its files across a backup.
  return service.db.prepare<[], { projectId: string; file: string }>(`
    SELECT e.project_id AS projectId, a.path AS file FROM attachments a
      JOIN items i ON i.id=a.item_id JOIN events e ON e.id=i.event_id
    UNION SELECT project_id, path FROM outputs
    UNION SELECT o.project_id, v.path FROM output_versions v JOIN outputs o ON o.id=v.output_id
      WHERE v.source NOT IN ('deleted','missing_confirmed') AND v.path<>''
    UNION SELECT project_id, draft_path FROM edit_sessions
  `).all()
}

export async function collectSources(service: WorkPackService, projects: ProjectRow[], checkCancelled?: () => void) {
  // Give the main process a chance to receive cancellation IPC between batches
  // of synchronous path checks. Final verification and rename stay synchronous.
  let scanned = 0
  const batchComplete = () => checkCancelled && ++scanned % 128 === 0
  const yieldToIPC = () => setImmediate().then(checkCancelled)
  const sources = new Map<string, Source>()
  const roots = new Map<string, string>()
  const add = (prefix: string, base: string, relative: string) => {
    const source = requireFile(base, relative)
    const name = path.join(prefix, path.relative(base, sourcePath(source))).split(path.sep).join('/')
    if (/^projects\/[^/]+\/(?:\.git|\.workpack\/outputs-repo)(?:\/|$)/i.test(name)) {
      throw new Error('登记文件位于版本库内部，请先在事项中重新定位。')
    }
    sources.set(name, source)
  }
  for (const { id, folder, name } of projects) {
    if (!projectId.safeParse(id).success || !path.isAbsolute(folder) ||
      !fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() || !matchesProjectMarker(folder, id)) {
      throw new Error(`项目「${name}」当前不可用或标识不符，请连接磁盘或重新定位。\n${folder}`)
    }
    const root = await files.realpath(folder)
    checkCancelled?.()
    roots.set(id, root)
    const prefix = `projects/${id}`
    add(prefix, root, '.workpack-project.json')
    // Include active and retained session files, excluding editor locks and temporary files.
    const drafts = await listRetainedCopies(root, new Set())
    checkCancelled?.()
    for (const copy of drafts) {
      if (batchComplete()) await yieldToIPC()
      add(prefix, root, path.join('.workpack', 'editing', copy.relative))
    }
  }
  for (const { projectId, file } of registeredFiles(service)) {
    if (batchComplete()) await yieldToIPC()
    const root = roots.get(projectId)
    if (!root) throw new Error('有文件找不到所属项目。')
    add(`projects/${projectId}`, root, file)
  }
  const assets = service.db.prepare<[], { path: string }>('SELECT DISTINCT path FROM assets').all()
  for (const asset of assets) {
    if (batchComplete()) await yieldToIPC()
    add('templates', service.templateRoot, asset.path)
  }
  return sources
}

// A sync client can replace an early file while later files are being hashed.
// Record its identity before hashing, then recheck without yielding before rename.
export function stagedFileChecks(root: string) {
  const watched = new Map<string, string>()
  const changed = '临时目录中的文件已变化，请暂停同步或更换位置后重试。'
  return {
    watch(file: string) {
      const fingerprint = fileFingerprint(file)
      if (!fingerprint) throw new Error(changed)
      watched.set(path.relative(root, file), fingerprint)
    },
    verify() {
      for (const [name, fingerprint] of watched) {
        if (fileFingerprint(inside(root, name, '临时目录')) !== fingerprint) throw new Error(changed)
      }
    }
  }
}

async function describeFile(root: string, name: string, checks?: ReturnType<typeof stagedFileChecks>): Promise<BackupFile> {
  const full = inside(root, name, '备份')
  const stat = await files.lstat(full)
  if (!stat.isFile() || stat.nlink !== 1) throw new Error(`备份包含无效文件。\n${name}`)
  checks?.watch(full)
  return { path: name, bytes: stat.size, sha256: await sha256File(full) }
}

async function copySource(staging: WorkspaceStage, name: string, source: Source) {
  const root = staging.root
  const target = inside(root, name, '备份')
  await staging.copy(sourcePath(source), target, true)
  const entry = await describeFile(root, name)
  if (entry.sha256 !== await sha256File(sourcePath(source))) throw new Error(`备份文件校验失败。\n${name}`)
  return entry
}

async function copyHistory(staging: WorkspaceStage, git: ManagedGit, project: ProjectRow, entries: BackupFile[]) {
  const root = staging.root
  const destination = inside(root, 'projects/' + project.id)
  const store = await GitOutputStore.open(git, project.folder, project.id, false)
  const copy = await store.backupInto(destination, project.head, staging)
  const walk = async (folder: string) => {
    for (const child of await files.readdir(folder, { withFileTypes: true })) {
      const full = path.join(folder, child.name)
      if (child.isDirectory()) await walk(full)
      else entries.push(await describeFile(root, path.relative(root, full).split(path.sep).join('/')))
    }
  }
  await walk(copy.repository)
}

export function backupProjects(service: WorkPackService) {
  return service.db.prepare<[], ProjectRow>(`
    SELECT p.id, p.name, p.folder, h.project_id AS repository, h.head FROM projects p
    LEFT JOIN output_git_heads h ON h.project_id=p.id ORDER BY p.id
  `).all()
}

export async function requireSeparateDestination(service: WorkPackService, destination: string, label: string) {
  const forbidden = [service.dataDirectory, service.templateRoot, ...service.projectFolders()]
  // The Windows temp folder can be an 8.3 alias. Use the same native real path for both sides.
  for (const folder of forbidden) {
    const resolved = await files.realpath(folder).catch(() => path.resolve(folder))
    if (isSameOrInside(destination, resolved)) throw new Error(`请在工作空间、模板和项目文件夹之外选择${label}。`)
  }
}

/** The last step publishes a new folder. No existing backup is reused. */
export async function createWorkspaceBackup(service: WorkPackService, git: ManagedGit, parent: string,
  report: (value: WorkspaceBackupProgress) => void = () => {}, checkCancelled?: () => void): Promise<WorkspaceBackupResult> {
  report({ phase: 'collect', done: 0, total: 0 })
  if (!path.isAbsolute(parent)) throw new Error('请先选择备份目录。')
  const destination = await files.realpath(parent)
  if (!(await files.stat(destination)).isDirectory()) throw new Error('请选择一个可写入的文件夹。')
  await requireSeparateDestination(service, destination, '备份位置')
  checkCancelled?.()
  const starting = revision(service)
  const projects = backupProjects(service)
  const outputChecks = physicalOutputChecks(service)
  const incomplete = service.db.prepare(`SELECT 1 FROM output_versions v JOIN outputs o ON o.id=v.output_id
    LEFT JOIN output_git_heads h ON h.project_id=o.project_id
    WHERE v.git_commit IS NOT NULL AND h.head IS NULL LIMIT 1`).get()
  if (incomplete) throw new Error('找不到产出版本对应的版本库记录，请先核对工作空间。')
  const sources = await collectSources(service, projects, checkCancelled)
  checkCancelled?.()
  validateBackupPaths(sources.keys())
  assertRevision(service, starting)
  const createdAt = new Date().toISOString()
  const name = 'WorkPack-' + createdAt.slice(0, 19).replace(/[-:]/g, '') + 'Z-' + randomUUID().slice(0, 8)
  const folder = path.join(destination, name)
  const staging = createWorkspaceStage(destination, 'backup')
  const stage = staging.root
  try {
    const schema = snapshotDatabase(service, staging)
    const contents = [await describeFile(stage, backupDatabaseName)]
    let done = 0
    for (const [name, source] of sources) {
      report({ phase: 'copy', done: done++, total: sources.size })
      staging.verify()
      contents.push(await copySource(staging, name, source))
    }
    verifyPhysicalOutputs(outputChecks, contents)
    const histories = projects.filter(project => project.repository)
    for (const [index, project] of histories.entries()) {
      report({ phase: 'history', done: index, total: histories.length })
      staging.verify()
      await copyHistory(staging, git, project, contents)
    }
    report({ phase: 'check', done: 0, total: 0 })
    staging.verify()
    const index = {
      format: 'workpack-backup', version: 1, createdAt, schema,
      projects: projects.map(({ id, name, head }) => ({ id, name, head })),
      files: contents.sort((a, b) => a.path.localeCompare(b.path))
    }
    const manifest = JSON.stringify(index, null, 2)
    const bytes = Buffer.byteLength(manifest)
    if (bytes > maxIndexBytes) throw new Error('备份清单过大，无法生成可恢复的备份。')
    const checks = stagedFileChecks(stage)
    // Check the index too, without listing it in itself or counting it as user data.
    const entries = [...contents, { path: backupIndexName, bytes, sha256: createHash('sha256').update(manifest).digest('hex') }]
    staging.write(path.join(stage, backupIndexName), manifest)
    // A changed draft or a newly saved extra file must not be silently left out.
    for (const [i, entry] of entries.entries()) {
      report({ phase: 'check', done: i, total: entries.length })
      const actual = await describeFile(stage, entry.path, checks)
      if (actual.bytes !== entry.bytes || actual.sha256 !== entry.sha256) throw new Error(`备份文件校验失败。\n${entry.path}`)
    }
    report({ phase: 'check', done: entries.length, total: entries.length })
    // Re-read after all progress callbacks, including the last one.
    const current = await collectSources(service, projects, checkCancelled)
    checkCancelled?.()
    if (sources.size !== current.size || [...sources].some(([name, source]) => current.get(name)?.fingerprint !== source.fingerprint)) {
      throw new Error('备份期间文件有变化，请关闭编辑器后重试。')
    }
    assertRevision(service, starting)
    for (const source of sources.values()) sourcePath(source)
    checks.verify()
    if (fs.existsSync(folder)) throw new Error('备份目录已存在，请重试。')
    staging.verifyTree()
    fs.renameSync(stage, folder)
    return { folder, projects: projects.length, files: contents.length, bytes: contents.reduce((sum, file) => sum + file.bytes, 0), createdAt }
  } catch (error) {
    return staging.rollback(error)
  }
}
