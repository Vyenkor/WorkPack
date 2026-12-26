import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type readBackupIndex, restoreWorkspaceBackup } from './workspace-restore'
import { createWorkspaceBackup } from './workspace-backup'
import type { OutputRecoveryProject, WorkspaceBackupProgress, OutputBatchInput, OutputBatchResult, SetOutputFinalInput, OutputUploadConfirmation } from '../shared/model'
import { GitOutputStore, ManagedGit, sha256File } from './git-output-store'
import { fileFingerprint, inside, numberedFileName, safeFileName, type ArchiveLocator, type OutputCopy, type OutputFileTarget, type WorkPackService } from './service'
import { exportNameLimit, outputExportName } from './output-export-name'
import { checkOutputSpace, outputWriteFailure, reportOutputCleanupFailure, withOutputSpace } from './output-space'
import { ExportReservations } from './export-reservations'

export class DraftSaveCancelled extends Error {}

type Head = { head: string | null; pending: string | null }
type Save = {
  confirmCurrent?: (version: number) => Promise<boolean>
  imported?: boolean
  restoredFrom?: { id: string; version: number }
  projectId: string; itemId: string; outputId: string | null; sessionId?: string
  sha256: string; completePrepTask?: boolean; draft?: { file: string; fingerprint: string; operation: string }
  confirmation?: OutputUploadConfirmation
}
type Previous = {
  id: string; version: number; git_commit: string | null; attachment_id: string | null
  path: string; sha256: string; git_name: string | null
}

export function developmentGit() {
  return new ManagedGit(process.platform === 'win32'
    ? path.resolve('.workpack-test/runtime/mingit/cmd/git.exe') : '/usr/bin/git')
}

// SQLite is the commit point. An interrupted publication leaves the draft and the
// prior current file intact. Only rewind a ref that still equals our pending commit.
export class OutputHistory {
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly publishing = new Set<string>()
  constructor(private readonly service: WorkPackService, private readonly git: ManagedGit) {}

  async backupWorkspace(parent: string, report: (value: WorkspaceBackupProgress) => void, checkCancelled?: () => void) {
    if (this.queues.size) throw new Error('正在处理项目文件，请稍后再备份。')
    return createWorkspaceBackup(this.service, this.git, parent, report, checkCancelled)
  }

  async restoreWorkspace(folder: string, parent: string, report: (progress: WorkspaceBackupProgress) => void,
    index: Awaited<ReturnType<typeof readBackupIndex>>) {
    if (this.queues.size) throw new Error('正在处理项目文件，请稍后再恢复。')
    return restoreWorkspaceBackup(this.service, this.git, folder, parent, report, index)
  }

  private async serial<T>(projectId: string, task: () => Promise<T>): Promise<T> {
    const prior = this.queues.get(projectId) ?? Promise.resolve()
    const next = prior.then(task, task)
    this.queues.set(projectId, next)
    try { return await next }
    finally { if (this.queues.get(projectId) === next) this.queues.delete(projectId) }
  }

  private async repository(projectId: string) {
    const db = this.service.db
    const state = db.prepare('SELECT head, pending FROM output_git_heads WHERE project_id=?').get(projectId) as Head | undefined
    const head = state?.head ?? null
    const store = await GitOutputStore.open(this.git, this.service.projectPath(projectId), projectId, !state)
    const actual = await store.head()
    if (state?.pending && actual === state.pending) await store.rollback(actual, head)
    else if (actual !== head) throw new Error('项目版本库与工作空间记录不一致，请恢复配套的项目文件夹和工作空间。')
    if (state?.pending) db.prepare('UPDATE output_git_heads SET pending=NULL WHERE project_id=? AND pending=?').run(projectId, state.pending)
    return { store, head }
  }

  pendingRecoveries(): OutputRecoveryProject[] {
    const projects = this.service.db.prepare(`SELECT p.id, p.name, p.folder FROM output_git_heads h
      JOIN projects p ON h.project_id=p.id WHERE h.pending IS NOT NULL ORDER BY p.name, p.id`).all() as OutputRecoveryProject[]
    // A snapshot can be requested between publication and the SQLite commit.
    return projects.filter(project => !this.publishing.has(project.id))
  }

  retryRecovery(projectId: string) {
    return this.serial(projectId, async () => {
      const pending = this.service.db.prepare('SELECT 1 FROM output_git_heads WHERE project_id=? AND pending IS NOT NULL')
        .get(projectId)
      if (!pending) return false
      try { this.service.projectPath(projectId) }
      catch { throw new Error('无法访问原项目文件夹。请连接项目磁盘或重新定位项目后重试。') }
      try { await this.repository(projectId) }
      catch { throw new Error('无法核对项目版本。请检查原项目版本库与当前工作空间是否配套，确认后重试。') }
      return true
    })
  }

  async recover() {
    for (const project of this.pendingRecoveries()) {
      try { await this.retryRecovery(project.id) }
      catch { /* Keep the pending entry visible on the workbench for an explicit retry. */ }
    }
  }

  private openArchive(entry: ArchiveLocator) {
    return GitOutputStore.open(this.git, this.service.projectPath(entry.projectId), entry.projectId, false)
  }

  async copy(target: OutputFileTarget, destination: string, opened?: GitOutputStore) {
    const entry = target.archive
    if (!entry) return fs.promises.copyFile(target.sourceFile, destination, fs.constants.COPYFILE_EXCL)
    const store = opened ?? await this.openArchive(entry)
    const manifest = await store.export(entry.commit, entry, destination)
    if (manifest.sha256 !== target.expectedSha256) throw new Error('历史文件与版本记录不一致。')
  }

  private async withVerifiedCopy<T>(target: OutputFileTarget, name: string, use: (staged: string) => Promise<T>, opened?: GitOutputStore) {
    const create = () => fs.promises.mkdtemp(path.join(os.tmpdir(), 'workpack-version-'))
    const directory = await withOutputSpace(os.tmpdir(), undefined, create)
    try {
      const staged = path.join(directory, name)
      await withOutputSpace(directory, undefined, () => this.copy(target, staged, opened))
      const sha256 = await sha256File(staged)
      this.service.verifyOutputCopy(target, sha256)
      return await use(staged)
    } finally { await fs.promises.rm(directory, { recursive: true, force: true }).catch(error => reportOutputCleanupFailure(directory, error)) }
  }

  async importFile(itemId: string, outputId: string | null, file: string, confirmation?: OutputUploadConfirmation) {
    const projectId = this.service.outputImportTarget(itemId, outputId, file)
    const stat = await fs.promises.stat(file)
    if (!stat.isFile()) throw new Error('请选择一个文件。')
    const before = fileFingerprint(file)
    const directory = await withOutputSpace(os.tmpdir(), undefined, () => fs.promises.mkdtemp(path.join(os.tmpdir(), 'workpack-import-')))
    try {
      const staged = path.join(directory, path.basename(file))
      await withOutputSpace(directory, BigInt(stat.size), () => fs.promises.copyFile(file, staged, fs.constants.COPYFILE_EXCL))
      if (!before || fileFingerprint(file) !== before) throw new Error('文件在复制期间发生变化，请重新添加。')
      return await this.save(staged, { projectId, itemId, outputId, imported: true, confirmation, sha256: await sha256File(staged) })
    } finally { await fs.promises.rm(directory, { recursive: true, force: true }).catch(error => reportOutputCleanupFailure(directory, error)) }
  }

  async restore(versionId: string) {
    const { target, projectId, itemId, outputId, name } = this.service.savedOutputVersion(versionId)
    return this.withVerifiedCopy(target, name, staged => this.save(staged, {
      projectId, itemId, outputId, sha256: target.expectedSha256, restoredFrom: { id: versionId, version: target.version }
    }))
  }

  async deleteVersion(input: { outputId: string; versionId?: string }) {
    const initial = this.service.prepareDeleteOutputVersion(input)
    const target = { outputId: input.outputId, versionId: initial.versionId }
    return this.serial(initial.projectId, async () => {
      const { previous, projectId } = this.service.prepareDeleteOutputVersion(target)
      if (!previous) return this.service.applyDeleteOutputVersion(target)
      const apply = (file: string, fingerprint: string | null) => this.service.applyDeleteOutputVersion({
        ...target, verified: { id: previous.id, sha256: previous.sha256, file, fingerprint, fromArchive: !previous.file }
      })
      if (previous.file) {
        const before = fileFingerprint(previous.file)
        if (await sha256File(previous.file) !== previous.sha256) throw new Error('上一版本的文件内容与记录不一致，请先重新定位原件。')
        return apply(previous.file, before)
      }
      const saved = this.service.savedOutputVersion(previous.id)
      const { store } = await this.repository(projectId)
      await this.withVerifiedCopy(saved.target, saved.name, async staged => apply(staged, fileFingerprint(staged)), store)
    })
  }

  async removeRecord(input: unknown) {
    const { projectId } = this.service.removalContext(input)
    return this.serial(projectId, async () => this.service.removeRecord(input))
  }

  async setFinal(input: SetOutputFinalInput) {
    const { projectId } = this.service.outputFinalState(input.outputId)
    return this.serial(projectId, async () => {
      if (!input.versionId) return this.service.recordOutputFinal(input, null)
      const saved = this.service.savedOutputVersion(input.versionId)
      if (saved.outputId !== input.outputId) throw new Error('所选版本不属于该产出文件。')
      await this.withVerifiedCopy(saved.target, saved.name, async () => {
        this.service.recordOutputFinal(input, saved.target.expectedSha256)
      })
    })
  }

  async exportBatch(input: OutputBatchInput, folder: string): Promise<OutputBatchResult[]> {
    const parent = await fs.promises.realpath(folder)
    if (!(await fs.promises.stat(parent)).isDirectory() || parent.split(path.sep).some(part => part.toLowerCase() === '.workpack')) {
      throw new Error('请选择项目内部数据目录以外的文件夹。')
    }
    // A sync client can move a finished file while the rest of the batch is still exporting.
    const nameKey = (name: string) => process.platform === 'win32' ? name.toLowerCase() : name
    const assigned = new Set<string>()
    const nextNumber = new Map<string, number>()
    const results: OutputBatchResult[] = []
    const reservations = input.items.length > 1 ? new ExportReservations(this.service.db, input.items.length) : undefined
    for (const item of input.items) {
      let name = `产出 ${item.outputId}`
      try {
        const context = this.service.outputExportContext(item.outputId)
        name = context.name
        const result = await this.serial(context.projectId, async () => {
          const checkVersion = () => {
            const expected = input.mode === 'current'
              ? this.service.currentOutputVersion(item.outputId).id
              : this.service.outputFinalState(item.outputId).versionId
            if (!expected) throw new Error('未指定最终版。')
            if (!item.versionId || expected !== item.versionId) throw new Error('所选版本已变更，请刷新后重新选择。')
          }
          checkVersion()
          const saved = this.service.savedOutputVersion(item.versionId!)
          if (saved.outputId !== item.outputId) throw new Error('所选版本不属于该产出文件。')
          const write = async (staged: string, base: string) => {
            checkVersion()
            const baseKey = nameKey(base)
            for (let n = nextNumber.get(baseKey) ?? 1; n <= 10000; n++) {
              const fileName = n === 1 ? base : numberedFileName(base, n)
              const key = nameKey(fileName)
              if (assigned.has(key)) continue
              const destination = path.join(parent, fileName)
              if (await this.service.exportPathIsReserved(destination, reservations)) throw new Error('目标路径已登记为项目文件或模板文件。')
              try {
                await fs.promises.copyFile(staged, destination, fs.constants.COPYFILE_EXCL)
                assigned.add(key)
                nextNumber.set(baseKey, n + 1)
                return fileName
              } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
                return outputWriteFailure(error, parent, { source: staged })
              }
            }
            throw new Error('同名文件过多，请选择其他文件夹。')
          }
          const preferred = outputExportName(context.projectName, context.eventName, saved.name, saved.target.version)
          return this.withVerifiedCopy(saved.target, saved.name, async staged => {
            try {
              return await write(staged, preferred)
            } catch (error) {
              // Some destinations limit UTF-8 bytes even when the name fits on NTFS.
              if ((error as NodeJS.ErrnoException).code !== 'ENAMETOOLONG' || Buffer.byteLength(preferred) <= exportNameLimit) throw error
              const shorter = outputExportName(context.projectName, context.eventName, saved.name, saved.target.version, 'utf8')
              return write(staged, shorter)
            }
          })
        })
        results.push({ outputId: item.outputId, name, fileName: result })
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        const message = code ? '文件无法读取或写入，请检查文件和目标文件夹。' : error instanceof Error ? error.message : '导出失败。'
        results.push({ outputId: item.outputId, name, error: message })
      }
    }
    return results
  }

  async exportFinal(outputId: string, versionId: string, choose: (suggested: string) => Promise<string | undefined>) {
    const state = this.service.outputFinalState(outputId)
    if (state.versionId !== versionId) throw new Error('最终版已变更，请刷新后重新选择。')
    const saved = this.service.savedOutputVersion(versionId)
    if (saved.outputId !== outputId) throw new Error('所选版本不属于该产出文件。')
    const selected = await choose(this.suggestExportName(saved))
    if (!selected) return false
    return this.serial(state.projectId, async () => {
      if (this.service.outputFinalState(outputId).versionId !== versionId) throw new Error('最终版已变更，请刷新后重新选择。')
      return this.exportVersion(versionId, async () => selected)
    })
  }

  async exportVersion(versionId: string, choose: (suggested: string) => Promise<string | undefined>) {
    const saved = this.service.savedOutputVersion(versionId)
    const { target, name } = saved
    const store = target.archive && await this.openArchive(target.archive)
    const selected = await choose(this.suggestExportName(saved))
    if (!selected) return false
    const ext = path.extname(name)
    const file = path.basename(selected)
    const exportName = safeFileName(path.extname(file) ? file : file + ext)
    if (path.extname(exportName).toLowerCase() !== ext.toLowerCase()) {
      throw new Error(`请保留原文件的 ${ext} 扩展名。`)
    }
    const parent = await fs.promises.realpath(path.dirname(selected))
    if (parent.split(path.sep).some(part => part.toLowerCase() === '.workpack')) {
      throw new Error('请选择项目内部数据目录以外的位置。')
    }
    const destination = path.join(parent, exportName)
    return this.withVerifiedCopy(target, name, async staged => {
      if (await this.service.exportPathIsReserved(destination)) throw new Error('该路径已登记为项目文件或模板文件，请更换文件名或位置。')
      try {
        await fs.promises.copyFile(staged, destination, fs.constants.COPYFILE_EXCL)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENAMETOOLONG') throw new Error('文件路径过长，请缩短文件名或选择更浅的目录。', { cause: error })
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new Error('已存在同名文件，请更换文件名或位置。', { cause: error })
        }
        return outputWriteFailure(error, parent, { source: staged })
      }
      return true
    }, store)
  }

  private suggestExportName(saved: ReturnType<WorkPackService['savedOutputVersion']>) {
    const context = this.service.outputExportContext(saved.outputId)
    return outputExportName(context.projectName, context.eventName, saved.name, saved.target.version)
  }

  save(staged: string, input: Save) {
    return this.serial(input.projectId, async () => {
      const { projectId, itemId, sha256 } = input
      // A parent or output can be removed while a selected file is staged outside the queue.
      this.service.assertOutputOwner(itemId, projectId)
      const db = this.service.db
      let confirmedCurrentId: string | undefined
      if (input.sessionId) {
        const session = this.service.editSessionBase(input.sessionId)
        if (session.outputId) {
          const current = this.service.currentOutputVersion(session.outputId)
          confirmedCurrentId = current.id
          if (session.currentVersionId !== current.id) {
            if (!input.confirmCurrent || !await input.confirmCurrent(current.version)) throw new DraftSaveCancelled('已取消保存，草稿已保留。')
            if (this.service.currentOutputVersion(session.outputId).id !== current.id) throw new Error('当前版本已变化，请重新保存并确认。')
          }
        }
      }
      const outputId = input.outputId ?? randomUUID()
      const previous = db.prepare(`SELECT v.* FROM active_outputs o JOIN output_versions v
        ON o.id=v.output_id AND v.version=o.current_version WHERE o.id=? AND o.item_id=? AND o.project_id=?`)
        .get(outputId, itemId, projectId) as Previous | undefined
      if (input.outputId && !previous) throw new Error('找不到当前产出版本，请刷新后重试。')
      const root = this.service.projectPath(projectId)
      const repositoryLocation = path.join(root, '.workpack', 'outputs-repo')
      const destination = this.service.outputWriteDirectory(itemId)
      const size = BigInt((await fs.promises.stat(staged)).size)
      // The current project copy is a definite write. Git growth depends on its objects.
      await checkOutputSpace(destination, size)
      const { store, head } = await withOutputSpace(repositoryLocation, undefined, () => this.repository(projectId))
      const maxRow = db.prepare('SELECT COALESCE(MAX(version), 0) AS maxVersion FROM output_versions WHERE output_id=?').get(outputId) as { maxVersion: number }
      const version = Math.max(previous?.version ?? 0, Number(maxRow?.maxVersion) || 0) + 1
      const fingerprint = fileFingerprint(staged)
      const prepared = await withOutputSpace(repositoryLocation, undefined, () => store.prepare(staged, {
        projectId, outputId, version, sha256, operationId: randomUUID(),
        originalName: path.basename(staged), format: path.extname(staged)
      }, head))
      await store.verify(prepared)
      if (previous?.git_commit) {
        await store.checkVersion(previous.git_commit, { outputId, version: previous.version, sha256: previous.sha256 })
      }
      await checkOutputSpace(destination, size)
      const claimed = await withOutputSpace(this.service.dataDirectory, undefined, () =>
        db.prepare(`INSERT INTO output_git_heads (project_id, head, pending) VALUES (?, ?, ?)
          ON CONFLICT(project_id) DO UPDATE SET pending=excluded.pending
          WHERE head IS excluded.head AND pending IS NULL`).run(projectId, head, prepared.commit))
      if (!claimed.changes) throw new Error('项目正在保存其他版本，请稍后重试。')
      let current: OutputCopy
      this.publishing.add(projectId)
      try {
        await withOutputSpace(repositoryLocation, undefined, () => store.publish(prepared))
        // Verify the staging bytes before consuming the copy. Keep the final file
        // identity checks and SQLite commit together, without another await.
        if (input.draft && await sha256File(staged) !== sha256) throw new Error('暂存文件已变化，请重新保存。')
        if (!fingerprint || fileFingerprint(staged) !== fingerprint ||
          (input.draft && fileFingerprint(input.draft.file) !== input.draft.fingerprint)) {
          throw new Error('保存期间稿件已变化，请确认后重新保存。')
        }
        if (input.sessionId && input.outputId && this.service.currentOutputVersion(input.outputId).id !== confirmedCurrentId) {
          throw new Error('当前版本已变化，请重新保存并确认。')
        }
        // Validate and commit synchronously after the final draft fingerprint check.
        try {
          current = this.service.recordOutput(staged, {
            ...input, stagedOperation: input.draft?.operation, outputId, version, previousVersion: previous?.version ?? 0, prepared
          })
        } catch (error) {
          // Await the diagnostic here so the outer catch can roll the published head back.
          if (error instanceof Error && ((error as NodeJS.ErrnoException).code === 'SQLITE_FULL' || /database or disk is full/i.test(error.message))) {
            return await outputWriteFailure(error, this.service.dataDirectory)
          }
          return await outputWriteFailure(error, destination, size)
        }
      } catch (error) {
        await this.repository(projectId).catch(() => { /* The journal remains for recovery. */ })
        throw error
      } finally { this.publishing.delete(projectId) }
      if (previous?.git_commit && previous.attachment_id) {
        const requested = path.basename(staged)
        const reuseName = requested === previous.git_name || requested === path.basename(previous.path)
        await this.retire(projectId, itemId, previous, reuseName && requested !== path.basename(current.path) ? { ...current, sha256 } : undefined)
          .catch(() => { /* Keep an inaccessible or locked file registered as a copy. */ })
      }
      return version
    })
  }

  private async retire(projectId: string, itemId: string, previous: Previous, replacement?: OutputCopy & { sha256: string }) {
    const root = this.service.projectPath(projectId)
    const file = inside(root, previous.path)
    // Never remove a legacy file, an ordinary attachment, or a user's changed copy.
    if (!previous.attachment_id || path.basename(path.dirname(file)) !== itemId) return
    const before = fileFingerprint(file)
    if (before && await sha256File(file) !== previous.sha256) return
    await this.service.retireOutputFile(projectId, itemId, {
      attachmentId: previous.attachment_id, path: previous.path, fingerprint: before
    }, replacement)
  }
}
