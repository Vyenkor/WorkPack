import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

type Entry = { stat: fs.BigIntStats; sealed?: boolean }
const changed = '临时目录中的文件已变化，请暂停同步或更换位置后重试。'
const inspect = (file: string) => fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })

function matches(current: fs.BigIntStats, entry?: Entry) {
  if (!entry || !entry.stat.ino) return false
  const { stat, sealed } = entry
  return current.dev === stat.dev && current.ino === stat.ino && current.birthtimeNs === stat.birthtimeNs &&
    (stat.isDirectory() ? current.isDirectory() : current.isFile()) &&
    (!sealed || (current.size === stat.size && current.mtimeNs === stat.mtimeNs &&
      (current.nlink > 1n || current.ctimeNs === stat.ctimeNs)))
}

export type WorkspaceStage = ReturnType<typeof createWorkspaceStage>

export function createWorkspaceStage(parent: string, kind: 'backup' | 'restore') {
  const root = fs.mkdtempSync(path.join(parent, `.workpack-${kind}-`))
  const inputs = path.join(root, '.restore-data')
  // Only register successful creates. Never claim a file found during cleanup,
  // even if its name matches a planned copy or a failed exclusive write.
  const owned = new Map<string, Entry>([[root, { stat: fs.lstatSync(root, { bigint: true }) }]])

  function directory(folder: string) {
    const stat = inspect(folder)
    if (!stat?.isDirectory() || !matches(stat, owned.get(folder))) throw new Error(`${changed}\n${folder}`)
  }

  function verify() {
    directory(root)
    if (kind === 'restore') {
      if (owned.has(inputs)) directory(inputs)
      else if (inspect(inputs)) throw new Error(changed)
    }
  }

  function mkdir(folder: string) {
    if (folder !== root) {
      const parent = path.dirname(folder)
      if (parent === folder) throw new Error(changed)
      mkdir(parent)
    }
    if (owned.has(folder)) return directory(folder)
    fs.mkdirSync(folder)
    owned.set(folder, { stat: fs.lstatSync(folder, { bigint: true }) })
    directory(folder)
  }

  // After the last writer closes, also preserve in-place user edits. SQLite
  // may checkpoint a database up to the point where its connection closes.
  function seal(file: string) {
    const stat = inspect(file)
    if (!stat?.isFile() || !matches(stat, owned.get(file)) || stat.nlink !== 1n) throw new Error(changed)
    owned.set(file, { stat, sealed: true })
  }

  function write(file: string, data: string | Buffer, kind: 'file' | 'database' = 'file') {
    mkdir(path.dirname(file))
    const fd = fs.openSync(file, 'wx', 0o600)
    try {
      const stat = fs.fstatSync(fd, { bigint: true })
      owned.set(file, { stat })
      fs.writeFileSync(fd, data)
    } finally { fs.closeSync(fd) }
    if (kind === 'file') seal(file)
    return owned.get(file)!.stat
  }

  async function copy(source: string, target: string, document = false) {
    mkdir(path.dirname(target))
    await fs.promises.copyFile(source, target, fs.constants.COPYFILE_EXCL)
    const stat = fs.lstatSync(target, { bigint: true })
    if (!stat.isFile() || stat.nlink !== 1n) throw new Error(changed)
    owned.set(target, { stat, sealed: document })
  }

  // Git creates several known children in a new repository. Only claim the
  // exact paths from a completed command, never other files in that directory.
  function gitEntries(folder: string, names: string[]) {
    for (const name of names) {
      const file = path.join(folder, name)
      directory(path.dirname(file))
      const stat = inspect(file)
      if (!stat) continue
      if (owned.has(file) || !(stat.isDirectory() || stat.isFile())) throw new Error(changed)
      owned.set(file, { stat, sealed: stat.isFile() })
    }
  }

  function verifyTree(folder = root): number {
    directory(folder)
    let count = 1
    for (const name of fs.readdirSync(folder)) {
      const file = path.join(folder, name)
      const stat = inspect(file)
      if (!stat || !matches(stat, owned.get(file))) throw new Error(changed)
      if (!stat.isDirectory() && stat.nlink !== 1n) throw new Error(changed)
      count += stat.isDirectory() ? verifyTree(file) : 1
    }
    if (folder === root && count !== owned.size) throw new Error(changed)
    return count
  }

  // Walk only directories we created. rmdir refuses any unexpected child,
  // including a new file arriving after the last directory listing.
  function clean(folder: string) {
    directory(folder)
    let failure: unknown
    for (const name of fs.readdirSync(folder)) {
      const file = path.join(folder, name)
      try {
        const stat = inspect(file)
        if (!stat || !matches(stat, owned.get(file))) continue
        if (stat.isDirectory()) clean(file)
        // Use the single-entry operation on every platform, including
        // read-only Git packs. A busy file is retried after rechecking it.
        else fs.unlinkSync(file)
        owned.delete(file)
      } catch (error) { failure ??= error }
    }
    if (failure) throw failure
    fs.rmdirSync(folder)
  }

  async function remove(folder: string) {
    // Windows may keep a handle open briefly after SQLite or Git exits.
    for (let attempt = 0; ; attempt++) {
      try {
        directory(root)
        clean(folder)
        owned.delete(folder)
        return
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (attempt === 3 || !code || !['EBUSY', 'EPERM', 'EACCES'].includes(code)) throw error
        await delay(100 * (attempt + 1))
      }
    }
  }

  return {
    root, verify, verifyTree, mkdir, write, seal, copy, gitEntries,
    createInputs() {
      verify()
      mkdir(inputs)
      return inputs
    },
    removeInputs() {
      verify()
      return remove(inputs)
    },
    async rollback(error: unknown): Promise<never> {
      try {
        await remove(root)
      } catch (cleanupError) {
        const reason = (error instanceof Error ? error.message : String(error)).replace(/[。；]$/, '')
        throw new AggregateError([error, cleanupError], `${reason}。临时目录未能安全清理，可能含未加密的副本，请检查。\n${root}`, { cause: cleanupError })
      }
      throw error
    }
  }
}
