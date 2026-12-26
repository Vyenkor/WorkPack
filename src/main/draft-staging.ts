import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { z } from 'zod'
import { fileFingerprint, fingerprintOf } from './file-fingerprint'
import type { ProjectFolder } from './workspace-rows'

export const stagedDraftKind = 'staged-edit-draft'
const id = z.string().uuid()

interface DraftWorkspace {
  root(project: ProjectFolder): string
  safeFileName(name: string): string
  beginOperation(kind: typeof stagedDraftKind, payload: Record<string, string>): string
  endOperation(operation: string): void
  digest(root: string, relative: string): string | null
}

function tryLink(file: string, target: string) {
  try { fs.linkSync(file, target); return true }
  catch (error) {
    // FAT, exFAT and some network shares require an exclusive copy.
    if (['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EINVAL', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) return false
    throw error
  }
}

/** Tracks the temporary project copy only. The editor's original draft has a separate lifecycle. */
export class DraftStaging {
  constructor(private readonly db: Database.Database, private readonly workspace: DraftWorkspace) {}

  private paths(projectId: string, token: string, name: string) {
    id.parse(projectId)
    id.parse(token)
    this.workspace.safeFileName(name)
    // Recovery runs before the visibility views are installed.
    const project = this.db.prepare<[string], ProjectFolder>('SELECT id, folder FROM projects WHERE id=?').get(projectId)
    if (!project) throw new Error('项目记录不存在。')
    const root = this.workspace.root(project)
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

  begin(projectId: string, name: string) {
    const token = randomUUID()
    const paths = this.paths(projectId, token, name)
    const payload: Record<string, string> = { projectId, token, name }
    const operation = this.workspace.beginOperation(stagedDraftKind, payload)
    try {
      fs.mkdirSync(paths.directory)
      const directoryIdentity = this.stagedDirectoryIdentity(paths.directory)
      if (directoryIdentity) {
        payload.directoryIdentity = directoryIdentity
        this.db.prepare('UPDATE pending_operations SET payload=? WHERE id=?').run(JSON.stringify(payload), operation)
      }
      return { operation, file: paths.file, directory: paths.directory }
    } catch (error) {
      this.finish(operation)
      throw error
    }
  }

  private read(operation: string): Record<string, string> | undefined {
    const row = this.db.prepare<[string, string], { payload: string }>(
      'SELECT payload FROM pending_operations WHERE id=? AND kind=?'
    ).get(operation, stagedDraftKind)
    return row && JSON.parse(row.payload)
  }

  mark(operation: string, fingerprint: string, sha256: string) {
    const payload = this.read(operation)
    if (!payload) throw new Error('暂存记录已变化。')
    const { file, directory } = this.paths(payload.projectId, payload.token, payload.name)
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

  publish(source: string, target: string, operation: string, projectId: string, sha256: string) {
    const payload = this.read(operation)
    if (!payload) throw new Error('暂存记录已变化。')
    const { file, directory } = this.paths(projectId, payload.token, payload.name)
    const changed = '暂存文件已变化，请重新保存。'
    if (payload.projectId !== projectId || file !== source) throw new Error(changed)
    const before = fs.lstatSync(file, { bigint: true })
    if (!payload.directoryIdentity || !before.ino) return
    if (payload.directoryIdentity !== this.stagedDirectoryIdentity(directory) || payload.sha256 !== sha256 ||
      before.nlink !== 1n || !before.isFile() || fingerprintOf(before) !== payload.fingerprint) throw new Error(changed)
    if (!tryLink(file, target)) return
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

  recover(payload: Record<string, string>) {
    const { projectId, token, name, directoryIdentity, fingerprint, sha256 } = payload
    if (!id.safeParse(projectId).success || !id.safeParse(token).success) return false
    const project = this.db.prepare('SELECT folder FROM projects WHERE id=?').get(projectId)
    if (!project) return true
    const { root, directory, file } = this.paths(projectId, token, name)
    if (!directoryIdentity || this.stagedDirectoryIdentity(directory) !== directoryIdentity) return true
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (stat) {
      // An incomplete copy or a replaced file remains available for review.
      const before = fileFingerprint(file)
      if (!stat.isFile() || stat.nlink !== 1 || !fingerprint || !sha256 || before !== fingerprint ||
        this.workspace.digest(root, path.relative(root, file)) !== sha256 || fileFingerprint(file) !== before) {
        console.warn(`保留无法核对的产出暂存文件：${file}`)
        return true
      }
      this.paths(projectId, token, name)
      const final = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
      if (this.stagedDirectoryIdentity(directory) !== directoryIdentity || !final?.isFile() ||
        final.nlink !== 1n || fingerprintOf(final) !== fingerprint) return true
      fs.unlinkSync(file)
    }
    this.removeEmptyDirectory(directory, directoryIdentity)
    return true
  }

  private removeEmptyDirectory(directory: string, directoryIdentity: string) {
    // Never remove an unknown file or a user's replacement directory.
    if (this.stagedDirectoryIdentity(directory) !== directoryIdentity) return
    try { fs.rmdirSync(directory) }
    catch (error) { if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error }
  }

  finish(operation: string) {
    try {
      const payload = this.read(operation)
      if (payload && this.recover(payload)) this.workspace.endOperation(operation)
    } catch (error) { console.warn('产出暂存清理将在下次启动重试。', error) }
  }
}
