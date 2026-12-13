import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { GitOutputStore, ManagedGit, sha256File } from './git-output-store'
import { fileFingerprint, inside, type OutputFileTarget, type WorkPackService } from './service'

type Head = { head: string | null; pending: string | null }
type Save = {
  projectId: string; itemId: string; outputId: string | null; sessionId?: string
  sha256: string; completePrepTask?: boolean; draft?: { file: string; fingerprint: string }
}
type Previous = {
  id: string; version: number; git_commit: string | null; attachment_id: string | null
  path: string; sha256: string
}

export function developmentGit() {
  return new ManagedGit(process.platform === 'win32'
    ? path.resolve('.workpack-test/runtime/mingit/cmd/git.exe') : '/usr/bin/git')
}

// SQLite is the commit point. An interrupted publication leaves the draft and the
// prior current file intact. Only rewind a ref that still equals our pending commit.
export class OutputHistory {
  private readonly queues = new Map<string, Promise<unknown>>()
  constructor(private readonly service: WorkPackService, private readonly git: ManagedGit) {}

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

  async recover() {
    const pending = this.service.db.prepare('SELECT project_id FROM output_git_heads WHERE pending IS NOT NULL').all() as { project_id: string }[]
    for (const row of pending) {
      try { await this.serial(row.project_id, () => this.repository(row.project_id)) }
      catch { /* Offline projects retry the same recovery on their next save. */ }
    }
  }

  async copy(target: OutputFileTarget, destination: string) {
    const entry = target.archive
    if (!entry) return fs.promises.copyFile(target.sourceFile, destination, fs.constants.COPYFILE_EXCL)
    const store = await GitOutputStore.open(this.git, this.service.projectPath(entry.projectId), entry.projectId, false)
    const manifest = await store.export(entry.commit, entry, destination)
    if (manifest.sha256 !== target.expectedSha256) throw new Error('历史文件与版本记录不一致。')
  }

  async restore(versionId: string) {
    const { target, projectId, itemId, outputId, name } = this.service.outputRestoreTarget(versionId)
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'workpack-restore-'))
    try {
      const staged = path.join(directory, name)
      await this.copy(target, staged)
      const sha256 = await sha256File(staged)
      this.service.verifyOutputCopy(target, sha256)
      return await this.save(staged, { projectId, itemId, outputId, sha256 })
    } finally { await fs.promises.rm(directory, { recursive: true, force: true }) }
  }

  save(staged: string, input: Save) {
    return this.serial(input.projectId, async () => {
      const { projectId, itemId, sha256 } = input
      const db = this.service.db
      if (input.sessionId) this.service.getEditSession(input.sessionId)
      const outputId = input.outputId ?? randomUUID()
      const previous = db.prepare(`SELECT v.* FROM outputs o JOIN output_versions v
        ON o.id=v.output_id AND v.version=o.current_version WHERE o.id=? AND o.item_id=? AND o.project_id=?`)
        .get(outputId, itemId, projectId) as Previous | undefined
      if (input.outputId && !previous) throw new Error('找不到当前产出版本，请刷新后重试。')
      const { store, head } = await this.repository(projectId)
      const version = (previous?.version ?? 0) + 1
      const fingerprint = fileFingerprint(staged)
      const prepared = await store.prepare(staged, {
        projectId, outputId, version, sha256, operationId: randomUUID(),
        originalName: path.basename(staged), format: path.extname(staged)
      }, head)
      await store.verify(prepared)
      if (previous?.git_commit) {
        await store.checkVersion(previous.git_commit, { outputId, version: previous.version, sha256: previous.sha256 })
      }
      const claimed = db.prepare(`INSERT INTO output_git_heads (project_id, head, pending) VALUES (?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET pending=excluded.pending
        WHERE head IS excluded.head AND pending IS NULL`).run(projectId, head, prepared.commit)
      if (!claimed.changes) throw new Error('项目正在保存其他版本，请稍后重试。')
      try {
        await store.publish(prepared)
        if (!fingerprint || fileFingerprint(staged) !== fingerprint ||
          (input.draft && fileFingerprint(input.draft.file) !== input.draft.fingerprint)) {
          throw new Error('保存期间稿件已变化，请确认后重新保存。')
        }
        this.service.recordOutput(staged, { ...input, outputId, version, prepared })
      } catch (error) {
        await this.repository(projectId).catch(() => { /* The journal remains for recovery. */ })
        throw error
      }
      if (previous?.git_commit && previous.attachment_id) {
        await this.retire(projectId, itemId, previous).catch(() => { /* Keep an inaccessible or locked file. */ })
      }
      return version
    })
  }

  private async retire(projectId: string, itemId: string, previous: Previous) {
    const root = this.service.projectPath(projectId)
    const db = this.service.db
    const file = inside(root, previous.path)
    // Never remove a legacy file, an ordinary attachment, or a user's changed copy.
    if (path.basename(path.dirname(file)) !== itemId) return
    const before = fileFingerprint(file)
    if (before && await sha256File(file) !== previous.sha256) return
    if (before !== fileFingerprint(inside(root, previous.path))) return
    const removed = db.prepare(`DELETE FROM attachments WHERE id=? AND item_id=? AND path=?
      AND NOT EXISTS (SELECT 1 FROM output_versions WHERE attachment_id=attachments.id)
      AND NOT EXISTS (SELECT 1 FROM outputs WHERE attachment_id=attachments.id)`)
      .run(previous.attachment_id, itemId, previous.path)
    if (removed.changes && before && !this.service.pathIsReserved(projectId, file)
      && fileFingerprint(file) === before) fs.unlinkSync(file)
  }
}
