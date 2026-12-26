import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { StorageLocations, WorkspaceBackupProgress } from '../shared/model'
import { GitOutputStore, sha256File, type ManagedGit } from './git-output-store'
import { currentSchemaVersion, fileFingerprint, inside, isSameOrInside, libraryDatabaseFile, safeName, WorkPackService } from './service'
import { rejectUnsuitable } from './storage'
import { backupDatabaseName, backupIndexName, backupProjects, collectSources, requireSeparateDestination, stagedFileChecks, type ProjectRow } from './workspace-backup'
import { importWorkspaceRows } from './workspace-restore-db'
import { maxIndexBytes, validateBackupPaths } from './workspace-backup-paths'
import { physicalOutputChecks, verifyPhysicalOutputs } from './workspace-output-check'
import { createWorkspaceStage } from './workspace-stage'

const files = fs.promises
// v9 only extends the kind constraint in record_removals. The v8 columns are compatible.
const minimumBackupSchemaVersion = 8
const indexSchema = z.object({
  format: z.literal('workpack-backup'), version: z.literal(1), createdAt: z.string().datetime(),
  schema: z.number().int().positive(),
  projects: z.array(z.object({
    id: z.string().uuid(), name: z.string().min(1).max(100), head: z.string().regex(/^[0-9a-f]{40}$/).nullable()
  }).strict()),
  files: z.array(z.object({
    path: z.string().min(1), bytes: z.number().int().nonnegative(), sha256: z.string().regex(/^[0-9a-f]{64}$/)
  }).strict()).nonempty()
}).strict()
type Index = z.infer<typeof indexSchema>
type Report = (progress: WorkspaceBackupProgress) => void
const repositoryPrefix = '.workpack/outputs-repo/'
const repoFiles = /^(?:HEAD|config|workpack-owner\.json|refs\/heads\/main|objects\/pack\/pack-[0-9a-f]{40}\.(?:pack|idx|rev|bitmap))$/

function sourceFile(root: string, relative: string) {
  const full = inside(root, relative, '备份')
  const stat = fs.lstatSync(full, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.nlink !== 1) throw new Error(`找不到备份文件或文件类型不受支持。\n${relative}`)
  return { full, bytes: stat.size }
}

export async function readBackupIndex(folder: string) {
  const root = await files.realpath(folder)
  const source = sourceFile(root, backupIndexName)
  if (source.bytes > maxIndexBytes) throw new Error('备份清单过大，无法安全读取。')
  let index: Index
  try { index = indexSchema.parse(JSON.parse(await files.readFile(source.full, 'utf8'))) }
  catch { throw new Error('备份清单格式无效，请选择 WorkPack 创建的备份文件夹。') }
  if (index.schema < minimumBackupSchemaVersion || index.schema > currentSchemaVersion) throw new Error('备份数据库版本不匹配，请使用兼容版本的 WorkPack 恢复。')
  if (new Set(index.projects.map(row => row.id.toLowerCase())).size !== index.projects.length) throw new Error('备份中有重复的项目。')
  validateBackupPaths(index.files.map(file => file.path))
  if (!index.files.some(file => file.path === backupDatabaseName)) throw new Error('备份清单缺少工作空间数据库。')
  return index
}

function makeFolders(index: Index, projectsRoot: string) {
  const taken = new Set<string>()
  const folders = new Map<string, string>()
  for (const project of index.projects) {
    const name = safeName(project.name)
    let folder = name, counter = 1
    while (taken.has(folder.normalize('NFC').toLowerCase())) folder = `${name} (${++counter})`
    taken.add(folder.normalize('NFC').toLowerCase())
    folders.set(project.id, inside(projectsRoot, folder))
  }
  return folders
}

async function copyCheckedEntry(root: string, entry: Index['files'][number], target: string | undefined,
  checks: ReturnType<typeof stagedFileChecks>) {
  const source = sourceFile(root, entry.path)
  const before = fileFingerprint(source.full)
  if (!before || source.bytes !== entry.bytes) throw new Error(`备份文件大小不符。\n${entry.path}`)
  if (target) {
    await files.mkdir(path.dirname(target), { recursive: true })
    await files.copyFile(source.full, target, fs.constants.COPYFILE_EXCL)
    checks.watch(target)
  }
  if (await sha256File(target ?? source.full) !== entry.sha256 ||
      fileFingerprint(sourceFile(root, entry.path).full) !== before) {
    throw new Error(`备份文件校验失败。\n${entry.path}`)
  }
}

async function copyFiles(index: Index, root: string, staging: ReturnType<typeof createWorkspaceStage>, folders: Map<string, string>, report: Report) {
  const stage = staging.root
  const packs = new Map<string, string>()
  const ordinary = new Set<string>()
  const checks = stagedFileChecks(stage)
  const temporary = staging.createInputs()
  const inputs = stagedFileChecks(temporary)
  for (const [i, entry] of index.files.entries()) {
    report({ phase: 'copy', done: i, total: index.files.length })
    staging.verify()
    const [kind, id, ...tail] = entry.path.split('/')
    let target: string | undefined
    if (entry.path === backupDatabaseName) target = inside(temporary, backupDatabaseName)
    else if (kind === 'templates' && id) {
      target = inside(stage, entry.path)
      ordinary.add(entry.path)
    } else if (kind === 'projects' && folders.has(id) && tail.length) {
      const relative = tail.join('/')
      if (relative.startsWith(repositoryPrefix)) {
        const name = relative.slice(repositoryPrefix.length)
        if (!repoFiles.test(name)) throw new Error('版本库清单中含无关文件。')
        // Only copy the packed objects. The index, config, refs and hooks never enter the live repository.
        if (name.endsWith('.pack')) {
          if (packs.has(id)) throw new Error('版本存档重复。')
          target = inside(temporary, path.join(id, path.basename(name)))
          packs.set(id, target)
        }
      } else {
        if (/^\.workpack(?:\/|$)/i.test(relative) && !relative.startsWith('.workpack/editing/')) {
          throw new Error('备份含未知受管路径。')
        }
        target = inside(folders.get(id)!, relative)
        ordinary.add(entry.path)
      }
    } else throw new Error('文件与备份清单中的项目不匹配。')
    await copyCheckedEntry(root, entry, target, ordinary.has(entry.path) ? checks : inputs)
  }
  // The database and packs are consumed during import, then removed before publication.
  inputs.verify()
  return { packs, ordinary, temporary, checks }
}

async function restoreHistories(service: WorkPackService, git: ManagedGit, projects: ProjectRow[], packs: Map<string, string>, report: Report) {
  const versions = service.db.prepare<[string], { commitId: string; outputId: string; version: number; sha256: string }>(`
    SELECT v.git_commit AS commitId, v.output_id AS outputId, v.version, v.sha256
    FROM output_versions v JOIN outputs o ON o.id = v.output_id
    WHERE o.project_id=? AND v.git_commit IS NOT NULL
  `)
  for (const [i, project] of projects.entries()) {
    report({ phase: 'history', done: i, total: projects.length })
    const pack = packs.get(project.id)
    const saved = versions.all(project.id)
    if (Boolean(project.head) !== Boolean(pack) || (saved.length && !project.head)) {
      throw new Error(`项目「${project.name}」缺少对应的版本存档。`)
    }
    if (!project.repository) continue
    const store = await GitOutputStore.open(git, project.folder, project.id)
    if (project.head && pack) await store.restorePack(pack, project.head)
    for (const row of saved) {
      report({ phase: 'history', done: i, total: projects.length })
      await store.checkVersion(row.commitId, row)
    }
  }
}

function locations(root: string): StorageLocations {
  return { workspace: root, project: path.join(root, 'projects'), template: path.join(root, 'templates') }
}

const databaseChanged = '恢复数据库在校验期间发生变化，请暂停同步或更换存放位置后重试。'

// SQLite can read or remove sidecars as soon as it opens a database. Check
// ownership before opening it, after close and before removing the stage.
function verifyDatabaseFiles(file: string, created?: fs.BigIntStats) {
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
  const unexpected = created
    ? !stat?.isFile() || stat.nlink !== 1n || stat.dev !== created.dev || stat.ino !== created.ino ||
      stat.birthtimeNs !== created.birthtimeNs
    : Boolean(stat)
  if (unexpected || ['-wal', '-shm', '-journal'].some(suffix => fs.lstatSync(file + suffix, { throwIfNoEntry: false }))) {
    throw new Error(created ? databaseChanged : '恢复数据库位置已被占用，请暂停同步或更换存放位置后重试。')
  }
  return stat
}

// Closing the last SQLite connection checkpoints the WAL. Only then is the main
// file stable and ready for publication without a journal or shared-memory file.
function closedDatabaseFingerprint(file: string, created: fs.BigIntStats) {
  verifyDatabaseFiles(file, created)
  const fingerprint = fileFingerprint(file)
  if (!fingerprint) throw new Error(databaseChanged)
  return fingerprint
}

/** Build a self-contained copy. Only the caller may choose to make it the current workspace. */
export async function restoreWorkspaceBackup(live: WorkPackService, git: ManagedGit, folder: string, parent: string,
  report: Report = () => {}, confirmed?: Index) {
  report({ phase: 'collect', done: 0, total: 0 })
  if (!path.isAbsolute(folder) || !path.isAbsolute(parent)) throw new Error('请选择备份和恢复位置。')
  const root = await files.realpath(folder)
  const destination = await files.realpath(parent)
  if (isSameOrInside(destination, root)) throw new Error('请在原备份文件夹之外选择恢复位置。')
  await requireSeparateDestination(live, destination, '恢复位置')
  rejectUnsuitable('workspace', destination)
  const index = await readBackupIndex(root)
  if (confirmed && JSON.stringify(index) !== JSON.stringify(confirmed)) throw new Error('备份清单已变化，请重新选择。')
  const published = locations(path.join(destination, 'WorkPack-恢复-' + index.createdAt.slice(0, 10) + '-' + randomUUID().slice(0, 8)))
  const staging = createWorkspaceStage(destination, 'restore')
  const stage = staging.root
  const databaseFile = path.join(stage, libraryDatabaseFile)
  let created: fs.BigIntStats | undefined
  try {
    const paths = locations(stage)
    await files.mkdir(paths.project)
    await files.mkdir(paths.template)
    const folders = makeFolders(index, paths.project)
    const { ordinary, packs, temporary, checks } = await copyFiles(index, root, staging, folders, report)
    staging.verify()
    verifyDatabaseFiles(databaseFile)
    const fd = fs.openSync(databaseFile, 'wx', 0o600)
    try { created = fs.fstatSync(fd, { bigint: true }) } finally { fs.closeSync(fd) }
    if (verifyDatabaseFiles(databaseFile, created)?.size !== 0n) throw new Error(databaseChanged)
    const service = new WorkPackService(stage, undefined, {
      projectRoot: paths.project, templateRoot: paths.template, databaseMustExist: true
    })
    try {
      // SQLite data_version tracks commits by other connections, excluding our own imports.
      const version = service.db.pragma('data_version', { simple: true })
      importWorkspaceRows(path.join(temporary, backupDatabaseName), service, folders, index.schema)
      const projects = backupProjects(service)
      const expected = new Map(index.projects.map(row => [row.id, row]))
      if (projects.length !== expected.size || projects.some(row => {
        const match = expected.get(row.id)
        return !match || match.name !== row.name || match.head !== row.head
      })) throw new Error('备份清单与数据库中的项目或版本不匹配。')
      const sources = await collectSources(service, projects)
      if (sources.size !== ordinary.size || [...sources.keys()].some(name => !ordinary.has(name))) {
        throw new Error('备份清单与登记文件不匹配。')
      }
      // copyFiles has checked each file against the manifest. Compare those digests
      // with the imported database before publishing the workspace.
      verifyPhysicalOutputs(physicalOutputChecks(service), index.files)
      await restoreHistories(service, git, projects, packs, progress => {
        report(progress)
        staging.verify()
      })
      report({ phase: 'check', done: 0, total: 0 })
      staging.verify()
      service.snapshot()
      const update = service.db.prepare('UPDATE projects SET folder=? WHERE id=?')
      service.db.transaction(() => {
        for (const project of projects) update.run(inside(published.project, path.basename(project.folder)), project.id)
      })()
      if (service.db.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('恢复后的工作空间未通过检查。')
      if (service.db.pragma('data_version', { simple: true }) !== version) throw new Error(databaseChanged)
    } finally { service.close() }
    const database = closedDatabaseFingerprint(databaseFile, created)
    await staging.removeInputs()
    report({ phase: 'check', done: 1, total: 1 })
    checks.verify()
    if (fs.existsSync(published.workspace)) throw new Error('恢复目录已存在，请重试。')
    staging.verify()
    if (closedDatabaseFingerprint(databaseFile, created) !== database) throw new Error(databaseChanged)
    fs.renameSync(stage, published.workspace)
    return published
  } catch (error) {
    return staging.rollback(error, () => verifyDatabaseFiles(databaseFile, created))
  }
}
