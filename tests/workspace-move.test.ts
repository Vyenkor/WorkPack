import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { libraryDatabaseFile, WorkPackService } from '../src/main/service'
import { StorageManager } from '../src/main/storage'
import { PENDING_VIEW_PREFERENCE_KEY, serializePendingViewState } from '../src/shared/model'

let root: string, source: string, destination: string, database: string, marker: string, manager: StorageManager

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-move-'))
  manager = new StorageManager(path.join(root, '系统'), path.join(root, '项目'))
  manager.service.saveLibraryFile({ name: '当前资料', purpose: '' })
  source = manager.locations.workspace
  destination = path.join(root, '目标')
  fs.mkdirSync(destination)
  database = path.join(destination, libraryDatabaseFile)
  marker = path.join(destination, '.' + libraryDatabaseFile + '.migrating')
})
afterEach(() => {
  vi.restoreAllMocks()
  manager.close()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

function expectOriginal() {
  expect(manager.locations.workspace).toBe(source)
  expect(manager.service.snapshot().templates[0].name).toBe('当前资料')
  expect(fs.existsSync(manager.configPath)).toBe(false)
}

it.each(['marker', 'database'])('removes a partial %s after a failed exclusive write and lets the user retry', async part => {
  const write = fs.writeFileSync
  const fail = vi.spyOn(fs, 'writeFileSync').mockImplementation((file, data, options) => {
    if (typeof file === 'number' && (part === 'marker' ? typeof data === 'string' : Buffer.isBuffer(data))) {
      fs.writeSync(file, 'partial')
      throw Object.assign(new Error('磁盘空间不足'), { code: 'ENOSPC' })
    }
    write(file, data, options)
  })
  try { await expect(manager.change('workspace', destination)).rejects.toThrow('磁盘空间不足') }
  finally { fail.mockRestore() }
  expectOriginal()
  expect(fs.readdirSync(destination)).toEqual([])
  await manager.change('workspace', destination)
  expect(manager.service.snapshot().templates[0].name).toBe('当前资料')
})

it('keeps unrelated temporary files on rollback, even when they look like database copies', async () => {
  const other = path.join(destination, '.' + libraryDatabaseFile + '.用户另存.tmp')
  fs.writeFileSync(other, '其他资料')
  vi.spyOn(manager.service, 'close').mockImplementationOnce(() => { throw new Error('关闭失败') })
  await expect(manager.change('workspace', destination)).rejects.toThrow('关闭失败')
  expectOriginal()
  expect(fs.readdirSync(destination)).toEqual([path.basename(other)])
  expect(fs.readFileSync(other, 'utf8')).toBe('其他资料')
  await manager.change('workspace', destination)
  expect(fs.readFileSync(other, 'utf8')).toBe('其他资料')
})

it.each(['', '-wal', '-shm', '-journal'])('never claims a database file created during serialization: %s', async suffix => {
  const original = manager.service.db.serialize.bind(manager.service.db)
  vi.spyOn(manager.service.db, 'serialize').mockImplementationOnce(() => {
    const image = original()
    fs.writeFileSync(database + suffix, '其他应用保存的资料', { flag: 'wx' })
    return image
  })
  await expect(manager.change('workspace', destination)).rejects.toThrow()
  expectOriginal()
  expect(fs.readFileSync(database + suffix, 'utf8')).toBe('其他应用保存的资料')
  expect(fs.readdirSync(destination)).toEqual([libraryDatabaseFile + suffix])
  await expect(manager.change('workspace', destination)).rejects.toThrow('迁回前')
})

it.each(['replace', 'rewrite'])('keeps a database changed during rollback: %s', async mode => {
  const close = WorkPackService.prototype.close
  vi.spyOn(WorkPackService.prototype, 'close').mockImplementation(function (this: WorkPackService) {
    close.call(this)
    if (this.dataDirectory !== fs.realpathSync(destination)) return
    if (mode === 'replace') fs.renameSync(database, database + '.old')
    fs.writeFileSync(database, '外来资料')
  })
  vi.spyOn(manager.service, 'close').mockImplementationOnce(() => { throw new Error('保持原位置') })
  await expect(manager.change('workspace', destination)).rejects.toThrow('保持原位置')
  expectOriginal()
  expect(fs.readFileSync(database, 'utf8')).toBe('外来资料')
  expect(fs.existsSync(marker)).toBe(false)
  await expect(manager.change('workspace', destination)).rejects.toThrow('迁回前')
})

it('keeps a substituted migration marker and refuses to reuse it', async () => {
  const original = manager.service.db.serialize.bind(manager.service.db)
  vi.spyOn(manager.service.db, 'serialize').mockImplementationOnce(() => {
    fs.writeFileSync(marker, '用户保存的迁移记录')
    return original()
  })
  await expect(manager.change('workspace', destination)).rejects.toThrow('迁移')
  expectOriginal()
  expect(fs.readdirSync(destination)).toEqual([path.basename(marker)])
  expect(fs.readFileSync(marker, 'utf8')).toBe('用户保存的迁移记录')
  await expect(manager.change('workspace', destination)).rejects.toThrow('迁移记录')
})

it('validates a moved workspace without writing a stale event filter during the move', async () => {
  fs.mkdirSync(manager.locations.project, { recursive: true })
  const projectId = manager.service.saveProject({ name: '验收', customer: '客户', contact: '', owner: '经办', note: '' })
  const eventId = manager.service.createLibraryEvent({ projectId, name: '回访' })
  const view = manager.service.savePendingView({ filter: { projectId, eventId, keyword: '签收' }, groupBy: 'event' })
  manager.service.deleteEvent(eventId)
  const stored = () => manager.service.db.prepare('SELECT value FROM preferences WHERE key=?').pluck().get(PENDING_VIEW_PREFERENCE_KEY)
  expect(stored()).toBe(serializePendingViewState(view))

  vi.spyOn(manager.service, 'close').mockImplementationOnce(() => { throw new Error('关闭失败') })
  await expect(manager.change('workspace', destination)).rejects.toThrow('关闭失败')
  expect(manager.locations.workspace).toBe(source)
  expect(fs.readdirSync(destination)).toEqual([])
  expect(stored()).toBe(serializePendingViewState(view))

  await manager.change('workspace', destination)
  expect(manager.locations.workspace).toBe(fs.realpathSync(destination))
  expect(fs.existsSync(marker)).toBe(false)
  expect(stored()).toBe(serializePendingViewState(view))
  const expected = { ...view, filter: { ...view.filter, eventId: '' } }
  expect(manager.service.snapshot().pendingView).toEqual(expected)
  expect(stored()).toBe(serializePendingViewState(expected))
})

it.each(['source', 'destination'])('does not switch after a concurrent commit to the %s', async target => {
  const snapshot = WorkPackService.prototype.snapshot
  const change = vi.spyOn(WorkPackService.prototype, 'snapshot').mockImplementationOnce(function (this: WorkPackService) {
    const other = new Database(target === 'source' ? manager.service.db.name : database, { fileMustExist: true })
    try { other.prepare('UPDATE templates SET name = ?').run('迁移期间保存') }
    finally { other.close() }
    return snapshot.call(this)
  })
  try { await expect(manager.change('workspace', destination)).rejects.toThrow('变化') }
  finally { change.mockRestore() }
  expect(manager.locations.workspace).toBe(source)
  expect(fs.existsSync(marker)).toBe(false)
  expect(fs.existsSync(manager.configPath)).toBe(false)
  if (target === 'source') {
    expect(manager.service.snapshot().templates[0].name).toBe('迁移期间保存')
    expect(fs.existsSync(database)).toBe(false)
  } else {
    const kept = new Database(database, { readonly: true, fileMustExist: true })
    try { expect(kept.prepare('SELECT name FROM templates').get()).toEqual({ name: '迁移期间保存' }) }
    finally { kept.close() }
    expectOriginal()
  }
})

it('keeps a separate database and journal beside a legacy interruption marker', async () => {
  const other = new WorkPackService(destination)
  try { other.saveLibraryFile({ name: '旧库新资料', purpose: '' }) } finally { other.close() }
  const bytes = fs.readFileSync(database)
  fs.writeFileSync(database + '-journal', '工作日志')
  fs.writeFileSync(marker, JSON.stringify({ source }))
  const result = await manager.change('workspace', destination)
  const kept = fs.readdirSync(destination).find(name => name.startsWith('WorkPack-迁移前-'))
  expect(kept).toBeTruthy()
  expect(result.warning).toContain(kept!)
  expect(fs.readFileSync(path.join(destination, kept!, libraryDatabaseFile))).toEqual(bytes)
  expect(fs.readFileSync(path.join(destination, kept!, libraryDatabaseFile + '-journal'), 'utf8')).toBe('工作日志')
  expect(manager.service.snapshot().templates[0].name).toBe('当前资料')
  expect(fs.existsSync(marker)).toBe(false)
})
