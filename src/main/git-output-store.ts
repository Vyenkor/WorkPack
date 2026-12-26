import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Transform, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import type { WorkspaceStage } from './workspace-stage'

const id = z.string().uuid()
const oid = z.string().regex(/^[0-9a-f]{40}$/)
const manifestSchema = z.object({
  projectId: id, outputId: id, operationId: id, version: z.number().int().positive(),
  originalName: z.string().min(1).max(255), format: z.string().max(255),
  sha256: z.string().regex(/^[0-9a-f]{64}$/)
})
export type OutputManifest = z.infer<typeof manifestSchema>
export type PreparedOutput = { previous: string | null; commit: string; manifest: OutputManifest }

const outputRef = 'refs/heads/main'
const noPreviousCommit = '0'.repeat(40)
const metadataLimit = 1024 * 1024
const gitTimeoutMs = 300_000

type GitOptions = { cwd: string; index?: string; input?: string; output?: Writable; allowMissing?: boolean }

export async function sha256File(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

function childEnvironment(executable: string, index?: string): NodeJS.ProcessEnv {
  const windows = process.platform === 'win32'
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows'
  const systemPaths = windows ? [path.join(systemRoot, 'System32'), systemRoot] : ['/usr/bin', '/bin']
  return {
    ...(windows ? { SystemRoot: systemRoot, WINDIR: systemRoot } : {}),
    PATH: [path.dirname(executable), ...systemPaths].join(path.delimiter),
    TEMP: os.tmpdir(), TMP: os.tmpdir(), TMPDIR: os.tmpdir(),
    LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'WorkPack', GIT_AUTHOR_EMAIL: 'workpack@localhost',
    GIT_COMMITTER_NAME: 'WorkPack', GIT_COMMITTER_EMAIL: 'workpack@localhost',
    ...(index ? { GIT_INDEX_FILE: index } : {})
  }
}

export class ManagedGit {
  constructor(readonly executable: string) {
    if (!path.isAbsolute(executable)) throw new Error('内置 Git 必须使用绝对路径')
  }

  async run(args: string[], options: GitOptions): Promise<string | null> {
    const child = spawn(this.executable, ['--no-replace-objects', '-c', 'core.hooksPath=/dev/null',
      '-c', 'core.fsmonitor=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], {
      cwd: options.cwd, env: childEnvironment(this.executable, options.index), windowsHide: true, shell: false
    })
    let stderr = '', size = 0, timedOut = false
    const stdout: Buffer[] = []
    child.stderr.on('data', (chunk: Buffer) => { if (stderr.length < 8192) stderr += chunk.toString('utf8').slice(0, 8192 - stderr.length) })
    child.stdin.on('error', () => { /* A failed Git command may close its input before consuming it. */ })
    const exit = new Promise<number | null>((resolve, reject) => {
      child.once('error', (error: NodeJS.ErrnoException) => reject(new Error(error.code === 'ENOENT'
        ? '内置 Git 无法启动，请修复 WorkPack 安装' : `内置 Git 无法启动：${error.message}`, { cause: error })))
      child.once('close', resolve)
    })
    const sink = options.output ?? new Writable({
      write(chunk: Buffer, _encoding, done) {
        size += chunk.length
        if (size > metadataLimit) { done(new Error('Git 元数据超出读取上限')); return }
        stdout.push(chunk)
        done()
      }
    })
    const transfer = pipeline(child.stdout, sink).catch(error => { child.kill(); throw error })
    const timer = setTimeout(() => { timedOut = true; child.kill() }, gitTimeoutMs)
    child.stdin.end(options.input)
    const [result, output] = await Promise.allSettled([exit, transfer])
    clearTimeout(timer)
    if (timedOut) throw new Error(`内置 Git 命令超时：${args[0]}`)
    if (result.status === 'rejected') throw result.reason
    if (output.status === 'rejected') throw output.reason
    if (result.value === 1 && options.allowMissing) return null
    if (result.value !== 0) throw new Error(`Git 命令失败（${result.value ?? '已中断'}）：${stderr.trim() || args[0]}`)
    return Buffer.concat(stdout, size).toString('utf8').trim()
  }

  async diagnostics(cwd: string) {
    return { executable: this.executable, version: await this.run(['--version'], { cwd }), execPath: await this.run(['--exec-path'], { cwd }) }
  }
}

async function ensureDirectory(directory: string) {
  try { await fs.mkdir(directory) }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  if (!(await fs.lstat(directory)).isDirectory()) throw new Error('受管 Git 路径必须是普通目录')
}

async function statIfPresent(file: string) {
  try { return await fs.lstat(file) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function readMarker(file: string) {
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.size > metadataLimit) throw new Error('项目或 Git 仓库标记无效')
  return z.object({ id }).parse(JSON.parse(await fs.readFile(file, 'utf8'))).id
}

function manifestPath(manifest: Pick<OutputManifest, 'outputId' | 'version'>) {
  const outputId = id.parse(manifest.outputId)
  const version = manifestSchema.shape.version.parse(manifest.version)
  return `outputs/${outputId}/${version}`
}

export class GitOutputStore {
  private constructor(readonly git: ManagedGit, readonly repository: string, readonly projectId: string) {}

  static async open(git: ManagedGit, projectRoot: string, projectId: string, create: boolean | WorkspaceStage = true) {
    const staging = typeof create === 'boolean' ? undefined : create
    const root = await fs.realpath(projectRoot)
    if (await readMarker(path.join(root, '.workpack-project.json')) !== id.parse(projectId)) throw new Error('项目目录与项目标识不匹配')
    const managed = path.join(root, '.workpack'), repository = path.join(managed, 'outputs-repo')
    if (staging) staging.mkdir(managed)
    else if (create) await ensureDirectory(managed)
    const parent = await statIfPresent(managed)
    if (!parent) throw new Error('受管 Git 仓库缺失，请恢复原项目仓库')
    if (!parent.isDirectory()) throw new Error('受管 Git 路径必须是普通目录')
    const current = await statIfPresent(repository)
    if (current && staging) throw new Error('临时目录已包含其他版本库。')
    if (!current && !create) throw new Error('受管 Git 仓库缺失，请恢复原项目仓库')
    if (!current && create) {
      await GitOutputStore.initialize(git, repository, projectId, staging)
    }
    if (!(await fs.lstat(repository)).isDirectory()) throw new Error('受管 Git 仓库必须是普通目录')
    if (await readMarker(path.join(repository, 'workpack-owner.json')) !== projectId) throw new Error('受管 Git 仓库属于其他项目')
    const store = new GitOutputStore(git, repository, projectId)
    if (await store.run(['rev-parse', '--is-bare-repository']) !== 'true') throw new Error('受管 Git 仓库无效')
    return store
  }

  private static async initialize(git: ManagedGit, repository: string, projectId: string, staging?: WorkspaceStage) {
    // A workspace stage is already unpublished. Initialize in a fresh,
    // tracked directory so cancellation never removes unknown Git files.
    if (staging) staging.mkdir(repository)
    const temporary = staging ? repository : await fs.mkdtemp(path.join(path.dirname(repository), 'init-'))
    try {
      await git.run(['init', '--bare', '--object-format=sha1', '--initial-branch=main', '--template=', '.'], { cwd: temporary })
      const marker = path.join(temporary, 'workpack-owner.json'), contents = JSON.stringify({ id: projectId })
      if (staging) {
        staging.gitEntries(repository, ['HEAD', 'config', 'refs', 'refs/heads', 'refs/tags', 'objects', 'objects/info', 'objects/pack'])
        staging.write(marker, contents)
      } else {
        await fs.writeFile(marker, contents, { flag: 'wx' })
        await fs.rename(temporary, repository)
      }
    } finally {
      if (!staging) await fs.rm(temporary, { recursive: true, force: true })
    }
  }

  private run(args: string[], options: Omit<GitOptions, 'cwd'> = {}) {
    return this.git.run([`--git-dir=${this.repository}`, ...args], { ...options, cwd: this.repository })
  }

  async head(): Promise<string | null> {
    const value = await this.run(['rev-parse', '--verify', '--quiet', outputRef], { allowMissing: true })
    return value === null ? null : oid.parse(value)
  }

  /** Transfer only the registered history. Never copy local config, hooks or unrelated refs. */
  async backupInto(folder: string, expectedHead: string | null, staging: WorkspaceStage) {
    if (await this.head() !== expectedHead) throw new Error('版本库与工作空间记录不一致，请先核对项目。')
    const copy = await GitOutputStore.open(this.git, folder, this.projectId, staging)
    if (expectedHead) {
      const head = oid.parse(expectedHead)
      const packFolder = path.join(copy.repository, 'objects', 'pack')
      staging.verifyTree(packFolder)
      const checksum = oid.parse(await this.run(['pack-objects', '--quiet', '--revs', path.join(packFolder, 'pack')], { input: head + '\n' }))
      staging.gitEntries(packFolder, ['pack', 'idx', 'rev', 'bitmap'].map(ext => `pack-${checksum}.${ext}`))
      await copy.run(['update-ref', '--no-deref', outputRef, head, noPreviousCommit])
      staging.gitEntries(copy.repository, [outputRef])
      await copy.run(['fsck', '--strict', '--full', '--no-progress'])
    }
    if (await copy.head() !== expectedHead || await this.head() !== expectedHead) {
      throw new Error('备份期间版本库有变化，请重试。')
    }
    return copy
  }

  /** Import a verified pack into a fresh repository. Build its index locally and ignore all external Git settings. */
  async restorePack(pack: string, expectedHead: string, staging: WorkspaceStage) {
    if (await this.head()) throw new Error('恢复目标版本库已有内容。')
    const head = oid.parse(expectedHead)
    const fileName = path.basename(pack)
    if (!/^pack-[0-9a-f]{40}\.pack$/.test(fileName)) throw new Error('版本存档文件名无效。')
    const destination = path.join(this.repository, 'objects', 'pack', fileName)
    await staging.copy(pack, destination)
    staging.verifyTree(path.dirname(destination))
    const checksum = await this.run(['index-pack', '--strict', destination])
    staging.gitEntries(path.dirname(destination), ['idx', 'rev'].map(ext => fileName.replace(/pack$/, ext)))
    if (fileName !== `pack-${checksum}.pack`) throw new Error('版本存档校验失败。')
    await this.run(['update-ref', '--no-deref', outputRef, head, noPreviousCommit])
    staging.gitEntries(this.repository, [outputRef])
    await this.run(['fsck', '--strict', '--full', '--no-progress'])
    if (await this.head() !== head) throw new Error('版本库与备份记录不一致。')
  }

  async prepare(stagedFile: string, value: OutputManifest, previous: string | null): Promise<PreparedOutput> {
    const manifest = manifestSchema.parse(value)
    if (manifest.projectId !== this.projectId) throw new Error('版本清单与项目不匹配')
    const parent = previous === null ? null : oid.parse(previous)
    const entry = manifestPath(manifest)
    const temp = await fs.mkdtemp(path.join(path.dirname(this.repository), 'index-'))
    const options = { index: path.join(temp, 'index') }
    try {
      await this.run(['read-tree', parent ?? '--empty'], options)
      if (await this.run(['ls-files', '--', `${entry}/`], options)) throw new Error('该产出版本已存在于 Git 仓库')
      const data = oid.parse(await this.run(['hash-object', '-w', '--no-filters', '--', stagedFile]))
      const metadata = oid.parse(await this.run(['hash-object', '-w', '--stdin'], { input: JSON.stringify(manifest) }))
      await this.run(['update-index', '--add', '--cacheinfo', `100644,${data},${entry}/content`,
        '--cacheinfo', `100644,${metadata},${entry}/manifest.json`], options)
      const tree = oid.parse(await this.run(['write-tree'], options))
      const commit = oid.parse(await this.run(['commit-tree', tree, ...(parent ? ['-p', parent] : []),
        '-m', `WorkPack output ${manifest.operationId}`]))
      return { previous: parent, commit, manifest }
    } finally { await fs.rm(temp, { recursive: true, force: true }) }
  }

  async publish(prepared: PreparedOutput) {
    const previous = prepared.previous === null ? noPreviousCommit : oid.parse(prepared.previous)
    await this.run(['update-ref', '--no-deref', outputRef, oid.parse(prepared.commit), previous])
  }

  // Only undo the exact unpublished operation recorded in SQLite, never a later save.
  async rollback(commit: string, previous: string | null) {
    await this.run(['update-ref', '--no-deref', outputRef, previous === null ? noPreviousCommit : oid.parse(previous), oid.parse(commit)])
  }

  async checkVersion(commit: string, locator: Pick<OutputManifest, 'outputId' | 'version' | 'sha256'>) {
    const manifest = await this.readManifest(commit, locator)
    if (manifest.sha256 !== locator.sha256) throw new Error('版本记录与存档内容不一致。')
    await this.readContent(commit, manifest)
  }

  private async readManifest(commit: string, locator: Pick<OutputManifest, 'outputId' | 'version'>) {
    const entry = manifestPath(locator)
    const text = await this.run(['cat-file', 'blob', `${oid.parse(commit)}:${entry}/manifest.json`])
    const manifest = manifestSchema.parse(JSON.parse(text!))
    if (manifest.projectId !== this.projectId || manifest.outputId !== locator.outputId || manifest.version !== locator.version) {
      throw new Error('Git 版本清单与产出不匹配')
    }
    return manifest
  }

  private async readContent(commit: string, manifest: OutputManifest, target?: string) {
    const hash = createHash('sha256')
    const digest = new Transform({ transform(chunk: Buffer, _encoding, done) { hash.update(chunk); done(null, chunk) } })
    const sink = target ? createWriteStream(target, { flags: 'wx' }) : new Writable({ write(_chunk, _encoding, done) { done() } })
    const copy = pipeline(digest, sink)
    const read = this.run(['cat-file', 'blob', `${oid.parse(commit)}:${manifestPath(manifest)}/content`], { output: digest })
      .catch(error => { digest.destroy(); throw error })
    const [git, file] = await Promise.allSettled([read, copy])
    if (git.status === 'rejected') throw git.reason
    if (file.status === 'rejected') throw file.reason
    if (hash.digest('hex') !== manifest.sha256) throw new Error('Git 版本内容的 SHA-256 校验失败')
  }

  async verify(prepared: PreparedOutput) {
    const actual = await this.readManifest(prepared.commit, prepared.manifest)
    for (const key of Object.keys(actual) as Array<keyof OutputManifest>) {
      if (actual[key] !== prepared.manifest[key]) throw new Error('Git 版本清单与操作记录不匹配')
    }
    await this.readContent(prepared.commit, actual)
    return actual
  }

  async export(commit: string, locator: Pick<OutputManifest, 'outputId' | 'version'>, destination: string) {
    const manifest = await this.readManifest(commit, locator)
    const target = path.resolve(destination)
    const temp = await fs.mkdtemp(path.join(path.dirname(target), '.workpack-export-'))
    try {
      const staged = path.join(temp, 'content')
      await this.readContent(commit, manifest, staged)
      try {
        await fs.link(staged, target)
      } catch (error) {
        // FAT, exFAT and some network shares cannot publish a hard link.
        const code = (error as NodeJS.ErrnoException).code
        if (!code || !['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EINVAL', 'ENOSYS'].includes(code)) throw error
        await fs.copyFile(staged, target, fs.constants.COPYFILE_EXCL)
      }
      return manifest
    } finally { await fs.rm(temp, { recursive: true, force: true }) }
  }
}
