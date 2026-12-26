import fs from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'

const occupied = '目标目录仍保留着 workpack-v3.sqlite 或其日志。更换工作空间时原数据库不会删除，迁回前请先把 workpack-v3.sqlite 以及旁边的 -wal、-shm、-journal 文件移到其他位置。'
const changed = '迁移目标文件已变化，请核对目标目录后重试。'
const inspect = (file: string) => fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
const markerPath = (file: string) => path.join(path.dirname(file), `.${path.basename(file)}.migrating`)

// data_version is local to a connection and changes on commits by another
// connection. total_changes also detects edits through this instance.
export function watchDatabase(db: Database.Database) {
  const query = db.prepare<[], { local: number; external: number }>(
    'SELECT total_changes() AS local, data_version AS external FROM pragma_data_version'
  )
  const before = query.get()!
  return () => {
    const after = query.get()!
    return before.local === after.local && before.external === after.external
  }
}

function sameFile(current: fs.BigIntStats | undefined, original: fs.BigIntStats) {
  return current?.isFile() && current.nlink === 1n && original.ino !== 0n &&
    original.dev === current.dev && original.ino === current.ino && original.birthtimeNs === current.birthtimeNs
}

function matches(file: string, original: fs.BigIntStats) {
  const current = inspect(file)
  return current && sameFile(current, original) && current.size === original.size &&
    current.mtimeNs === original.mtimeNs && current.ctimeNs === original.ctimeNs
}

function createExclusive(file: string, data: string | Buffer) {
  const fd = fs.openSync(file, 'wx', 0o600)
  let stamp: fs.BigIntStats
  let complete = false
  try {
    fs.writeFileSync(fd, data)
    complete = true
  } finally {
    try { stamp = fs.fstatSync(fd, { bigint: true }) }
    finally { fs.closeSync(fd) }
    if (!complete && matches(file, stamp)) fs.unlinkSync(file)
  }
  // Windows can finalize the last-write timestamp when the handle closes.
  const current = inspect(file)
  if (!current || !sameFile(current, stamp) || current.size !== stamp.size) throw new Error(changed)
  return current
}

function readMarker(file: string) {
  try {
    const stat = inspect(file)
    if (!stat?.isFile() || stat.nlink !== 1n) return
    const marker = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (typeof marker?.source === 'string' && path.isAbsolute(marker.source)) return { source: marker.source, stat }
  } catch { /* An unreadable file is not proof that an earlier copy is ours. */ }
}

export function clearCommittedMarker(destination: string) {
  const file = markerPath(destination)
  const marker = readMarker(file)
  try { if (marker && matches(file, marker.stat)) fs.unlinkSync(file) }
  catch { /* A leftover marker must not block launch. */ }
}

// Old markers identify the source folder only. Files found on a later visit
// may be the user's only remaining copy, so keep the whole SQLite file set.
function preserveInterruptedCopy(destination: string, files: string[]) {
  const entries = files.map(file => ({ file, stat: inspect(file) })).filter(entry => entry.stat)
  if (!entries.length) return
  if (entries.some(({ stat }) => !stat?.isFile() || stat.nlink !== 1n)) throw new Error(occupied)
  const kept = fs.mkdtempSync(path.join(path.dirname(destination), 'WorkPack-迁移前-'))
  const warning = `上次迁移中断。原有数据库文件已单独保留，请核对后再清理。\n${kept}`
  try {
    for (const { file, stat } of entries) {
      const target = path.join(kept, path.basename(file))
      if (!stat || !matches(file, stat) || inspect(target)) throw new Error(changed)
      fs.renameSync(file, target)
    }
  } catch (error) {
    throw new Error(`无法完整保留上次迁移的文件。请核对目标目录及以下位置。\n${kept}`, { cause: error })
  }
  return warning
}

export function prepareWorkspaceMove(source: string, destination: string) {
  const marker = markerPath(destination)
  const old = readMarker(marker)
  const journals = ['-wal', '-shm', '-journal'].map(suffix => destination + suffix)
  const files = [destination, ...journals]
  let warning: string | undefined
  if (old?.source === source && matches(marker, old.stat)) {
    warning = preserveInterruptedCopy(destination, files)
    if (!matches(marker, old.stat)) throw new Error(changed)
    fs.unlinkSync(marker)
  }
  if (files.some(inspect)) throw new Error(occupied)
  if (inspect(marker)) throw new Error('目标目录已有其他迁移记录，请核对后重试。')
  const record = createExclusive(marker, JSON.stringify({ source }))
  let created: fs.BigIntStats | undefined

  function verify() {
    if (!created || !matches(destination, created) || !matches(marker, record)) throw new Error(changed)
  }

  function finish() {
    try { if (matches(marker, record)) fs.unlinkSync(marker) }
    catch { /* A committed marker is cleared on the next launch. */ }
  }

  return {
    warning, verify, finish,
    write(image: Buffer | undefined) {
      if (!image?.byteLength) throw new Error('无法生成数据库备份')
      if (!matches(marker, record)) throw new Error(changed)
      if (files.some(inspect)) throw new Error(occupied)
      created = createExclusive(destination, image)
      verify()
      if (journals.some(inspect)) throw new Error(occupied)
    },
    rollback(unchanged: boolean) {
      // SQLite removes its own journals on close. Never sweep by filename.
      try {
        if (unchanged && created && matches(marker, record) && matches(destination, created)) fs.unlinkSync(destination)
      } finally { finish() }
    }
  }
}
