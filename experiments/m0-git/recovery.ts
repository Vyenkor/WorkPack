import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { GitOutputStore, ManagedGit, sha256File, type OutputManifest, type PreparedOutput } from '../../src/main/git-output-store'

export type Project = { id: string; directory: string }
export type SaveOutput = { operationId: string; outputId: string; source: string }
export type Version = OutputManifest & { commit: string }
export type Checkpoint = (name: 'before-publish' | 'after-publish' | 'after-record') => Promise<void>
type Operation = {
  id: string; projectId: string; outputId: string; version: number; originalName: string
  prepared: string | null; receipt: string | null
}

export class OutputRecoveryProbe {
  private readonly db: Database.Database
  private readonly operations = new Map<string, Promise<unknown>>()

  constructor(private readonly workspace: string, private readonly git: ManagedGit) {
    this.db = new Database(path.join(workspace, 'm0-output-versions.sqlite'))
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('synchronous = FULL')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS operations (
        id TEXT PRIMARY KEY, projectId TEXT NOT NULL, outputId TEXT NOT NULL,
        version INTEGER NOT NULL, originalName TEXT NOT NULL, prepared TEXT, receipt TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS one_pending_per_project ON operations(projectId) WHERE receipt IS NULL;
      CREATE TABLE IF NOT EXISTS versions (
        projectId TEXT NOT NULL, outputId TEXT NOT NULL, version INTEGER NOT NULL,
        operationId TEXT UNIQUE NOT NULL, manifest TEXT NOT NULL, commitId TEXT NOT NULL,
        PRIMARY KEY (projectId, outputId, version)
      );
      CREATE TABLE IF NOT EXISTS current_versions (
        projectId TEXT NOT NULL, outputId TEXT NOT NULL, version INTEGER NOT NULL,
        PRIMARY KEY (projectId, outputId)
      );`)
  }

  close() { this.db.close() }

  private async serialized<T>(projectId: string, task: () => Promise<T>) {
    const queued = (this.operations.get(projectId) ?? Promise.resolve()).catch(() => {}).then(task)
    this.operations.set(projectId, queued)
    try { return await queued }
    finally { if (this.operations.get(projectId) === queued) this.operations.delete(projectId) }
  }

  private operation(id: string) {
    return this.db.prepare('SELECT * FROM operations WHERE id = ?').get(id) as Operation | undefined
  }

  private lastRegisteredCommit(projectId: string) {
    const latest = this.db.prepare('SELECT commitId FROM versions WHERE projectId = ? ORDER BY rowid DESC LIMIT 1')
      .get(projectId) as { commitId: string } | undefined
    return latest?.commitId ?? null
  }

  private staged(id: string) { return path.join(this.workspace, 'staging', `${id}.ready`) }

  private async cleanup(id: string) {
    const staged = this.staged(id)
    for (const file of [staged, `${staged}.part`]) {
      await fs.rm(file, { force: true }).catch(() => { /* The receipt allows cleanup to be retried. */ })
    }
  }

  private async stage(operation: Operation, source?: string, expectedHash?: string) {
    const ready = this.staged(operation.id)
    const stat = await fs.lstat(ready).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (stat?.isFile()) return ready
    if (stat) throw new Error('暂存文件路径无效')
    if (!source) throw new Error(`请重新选择原始文件：${operation.originalName}`)
    const partial = `${ready}.part`
    await fs.rm(partial, { force: true })
    try {
      await fs.copyFile(source, partial, constants.COPYFILE_EXCL)
      if (expectedHash && await sha256File(partial) !== expectedHash) throw new Error('重新选择的文件与原始文件不一致')
      await fs.rename(partial, ready)
      return ready
    } finally { await fs.rm(partial, { force: true }) }
  }

  private finalize(prepared: PreparedOutput): Version {
    const manifest = prepared.manifest
    const version = { ...manifest, commit: prepared.commit }
    return this.db.transaction(() => {
      this.db.prepare('INSERT INTO versions VALUES (?, ?, ?, ?, ?, ?)').run(
        manifest.projectId, manifest.outputId, manifest.version, manifest.operationId, JSON.stringify(manifest), prepared.commit)
      this.db.prepare(`INSERT INTO current_versions VALUES (?, ?, ?)
        ON CONFLICT(projectId, outputId) DO UPDATE SET version = excluded.version`).run(manifest.projectId, manifest.outputId, manifest.version)
      this.db.prepare('UPDATE operations SET receipt = ? WHERE id = ?').run(JSON.stringify(version), manifest.operationId)
      return version
    })()
  }

  private async finish(project: Project, operation: Operation, checkpoint?: Checkpoint, source?: string): Promise<Version> {
    if (operation.receipt) {
      await this.cleanup(operation.id)
      return JSON.parse(operation.receipt) as Version
    }

    const registered = this.lastRegisteredCommit(project.id)
    let prepared = operation.prepared ? JSON.parse(operation.prepared) as PreparedOutput : undefined
    if (prepared && prepared.previous !== registered) throw new Error('受管 Git 引用已变化，请检查项目仓库')
    // A missing repository is recoverable only before any version or prepared commit exists.
    const store = await GitOutputStore.open(this.git, project.directory, project.id, registered === null && !prepared)
    const head = await store.head()
    if (prepared && head === prepared.commit) {
      await store.verify(prepared)
    } else {
      if (head !== registered) throw new Error('受管 Git 引用已变化，请检查项目仓库')
      const file = await this.stage(operation, source, prepared?.manifest.sha256)
      const sha256 = await sha256File(file)
      if (prepared && sha256 !== prepared.manifest.sha256) throw new Error('暂存文件校验失败，请检查项目仓库')
      if (!prepared) {
        prepared = await store.prepare(file, {
          projectId: project.id, outputId: operation.outputId, operationId: operation.id, version: operation.version,
          originalName: operation.originalName, format: path.extname(operation.originalName).slice(1).toLowerCase(), sha256
        }, head)
        this.db.prepare('UPDATE operations SET prepared = ? WHERE id = ?').run(JSON.stringify(prepared), operation.id)
      }
      await store.verify(prepared)
      await checkpoint?.('before-publish')
      await store.publish(prepared)
      await checkpoint?.('after-publish')
    }

    const version = this.finalize(prepared)
    await checkpoint?.('after-record')
    await this.cleanup(operation.id)
    return version
  }

  private async recoverProject(project: Project, skip?: string) {
    const operations = this.db.prepare('SELECT * FROM operations WHERE projectId = ? ORDER BY rowid').all(project.id) as Operation[]
    for (const operation of operations) {
      if (operation.id === skip) continue
      if (operation.receipt) await this.cleanup(operation.id)
      else await this.finish(project, operation)
    }
  }

  recover(project: Project) { return this.serialized(project.id, () => this.recoverProject(project)) }

  save(project: Project, input: SaveOutput, checkpoint?: Checkpoint) {
    return this.serialized(project.id, async () => {
      let operation = this.operation(input.operationId)
      if (operation && (operation.projectId !== project.id || operation.outputId !== input.outputId)) {
        throw new Error('操作标识已用于其他产出')
      }
      if (operation?.receipt) return this.finish(project, operation)
      await this.recoverProject(project, operation?.id)
      if (!operation) {
        const latest = this.db.prepare('SELECT version FROM current_versions WHERE projectId = ? AND outputId = ?')
          .get(project.id, input.outputId) as { version: number } | undefined
        const originalName = path.basename(input.source)
        this.db.prepare('INSERT INTO operations (id, projectId, outputId, version, originalName) VALUES (?, ?, ?, ?, ?)')
          .run(input.operationId, project.id, input.outputId, (latest?.version ?? 0) + 1, originalName)
        operation = this.operation(input.operationId)!
      }
      return this.finish(project, operation, checkpoint, input.source)
    })
  }

  async export(project: Project, outputId: string, version: number, destination: string) {
    const selected = this.db.prepare('SELECT commitId FROM versions WHERE projectId = ? AND outputId = ? AND version = ?')
      .get(project.id, outputId, version) as { commitId: string } | undefined
    if (!selected) throw new Error('找不到产出版本')
    const store = await GitOutputStore.open(this.git, project.directory, project.id, false)
    return store.export(selected.commitId, { outputId, version }, destination)
  }

  status(project: Project) {
    return {
      current: this.db.prepare('SELECT outputId, version FROM current_versions WHERE projectId = ? ORDER BY outputId').all(project.id),
      versions: this.db.prepare('SELECT version, outputId, operationId, commitId FROM versions WHERE projectId = ? ORDER BY outputId, version').all(project.id),
      pending: this.db.prepare('SELECT id FROM operations WHERE projectId = ? AND receipt IS NULL').all(project.id)
    }
  }
}
