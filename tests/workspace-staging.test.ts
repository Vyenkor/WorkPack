import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { developmentGit } from '../src/main/output-history'
import { WorkPackService } from '../src/main/service'
import { backupDatabaseName, backupIndexName, createWorkspaceBackup } from '../src/main/workspace-backup'
import { restoreWorkspaceBackup } from '../src/main/workspace-restore'
import { createWorkspaceStage } from '../src/main/workspace-stage'
import type { WorkspaceBackupProgress } from '../src/shared/model'

const git = developmentGit()
let root: string, destination: string, backup: string, live: WorkPackService

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-stage-'))
  destination = path.join(root, '目标')
  fs.mkdirSync(destination)
  live = new WorkPackService(path.join(root, '工作空间'))
  backup = (await createWorkspaceBackup(live, git, root)).folder
})
afterEach(() => {
  live.close()
  fs.rmSync(root, { recursive: true, force: true })
})

function stage() {
  return path.join(destination, fs.readdirSync(destination)[0])
}

function replace(directory: string) {
  fs.renameSync(directory, path.join(root, '移走的目录'))
  fs.mkdirSync(directory)
  fs.writeFileSync(path.join(directory, '其他文件.txt'), '保留')
}

it.each(['retry', 'replaced'])('rechecks a busy read-only Git pack in a non-ASCII directory: %s', async scenario => {
  const staging = createWorkspaceStage(destination, 'restore')
  const folder = path.join(staging.root, '版本目录', 'objects', 'pack')
  staging.mkdir(folder)
  const pack = path.join(folder, 'pack-test.pack')
  fs.writeFileSync(pack, 'pack', { mode: 0o444 })
  fs.chmodSync(pack, 0o444)
  staging.gitEntries(folder, ['pack-test.pack'])
  const unlink = vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(file => {
    expect(file).toBe(pack)
    if (scenario === 'replaced') {
      fs.renameSync(pack, pack + '.old')
      fs.writeFileSync(pack, '其他文件')
    }
    throw Object.assign(new Error('文件占用'), { code: 'EBUSY' })
  })
  try {
    const rollback = staging.rollback(new Error('用户取消'))
    if (scenario === 'retry') {
      await expect(rollback).rejects.toThrow(/^用户取消$/)
      expect(fs.readdirSync(destination)).toEqual([])
      expect(unlink).toHaveBeenCalledTimes(2)
    } else {
      await expect(rollback).rejects.toThrow('未加密')
      expect(fs.readFileSync(pack, 'utf8')).toBe('其他文件')
      expect(fs.readFileSync(pack + '.old', 'utf8')).toBe('pack')
      expect(unlink).toHaveBeenCalledTimes(1)
    }
  } finally {
    unlink.mockRestore()
    if (fs.existsSync(pack + '.old')) fs.chmodSync(pack + '.old', 0o600)
  }
})

it.each(['backup', 'restore'])('does not write into a substituted directory during a copy: %s', async mode => {
  const swap = (progress: WorkspaceBackupProgress) => {
    if (progress.phase === 'copy' && !progress.done) replace(stage())
  }
  if (mode === 'backup') {
    live.saveLibraryFile({ name: '签收单', purpose: '' })
    const source = path.join(root, '签收单.docx')
    fs.writeFileSync(source, '仅用于备份')
    live.importLibraryFile(live.listTemplates()[0].id, [source])
  }
  const operation = mode === 'backup'
    ? createWorkspaceBackup(live, git, destination, swap)
    : restoreWorkspaceBackup(live, git, backup, destination, swap)
  await expect(operation).rejects.toThrow('临时目录')
  expect(fs.readdirSync(stage())).toEqual(['其他文件.txt'])
})

it.each(['backup', 'restore'])('does not remove a substituted staging directory on cancellation: %s', async mode => {
  const cancel = (progress: WorkspaceBackupProgress) => {
    if (progress.phase !== 'check' || !progress.total || progress.done !== progress.total) return
    replace(stage())
    throw new Error('用户取消')
  }
  const operation = mode === 'backup'
    ? createWorkspaceBackup(live, git, destination, cancel)
    : restoreWorkspaceBackup(live, git, backup, destination, cancel)
  await expect(operation).rejects.toThrow(/用户取消.*临时目录/)
  expect(fs.readFileSync(path.join(stage(), '其他文件.txt'), 'utf8')).toBe('保留')
  expect(fs.existsSync(backup)).toBe(true)
  expect(live.db.open).toBe(true)
})

it.each(['workspace', 'junction', 'inputs', 'recreated inputs'])('does not publish or delete a replacement during restore: %s', async target => {
  await expect(restoreWorkspaceBackup(live, git, backup, destination, progress => {
    if (progress.phase !== 'check') return
    const inputs = path.join(stage(), '.restore-data')
    if (target === 'inputs' && !progress.total) replace(inputs)
    if (target === 'workspace' && progress.total) replace(stage())
    if (target === 'junction' && progress.total) {
      const folder = stage()
      const moved = path.join(root, '另存目录')
      fs.renameSync(folder, moved)
      fs.writeFileSync(path.join(moved, '其他文件.txt'), '保留')
      fs.symlinkSync(moved, folder, 'junction')
    }
    if (target === 'recreated inputs' && progress.total) {
      fs.mkdirSync(inputs)
      fs.writeFileSync(path.join(inputs, '其他文件.txt'), '保留')
    }
  })).rejects.toThrow('临时目录')
  expect(path.basename(stage())).toMatch(/^[.]workpack-restore-/)
  const directory = target === 'workspace' || target === 'junction' ? stage() : path.join(stage(), '.restore-data')
  expect(fs.readFileSync(path.join(directory, '其他文件.txt'), 'utf8')).toBe('保留')
})

it.each(['backup', 'restore'])('cleans the original staging directory on cancellation: %s', async mode => {
  const cancel = (progress: WorkspaceBackupProgress) => {
    if (progress.phase === 'check') throw new Error('用户取消')
  }
  const operation = mode === 'backup'
    ? createWorkspaceBackup(live, git, destination, cancel)
    : restoreWorkspaceBackup(live, git, backup, destination, cancel)
  await expect(operation).rejects.toThrow(/^用户取消$/)
  expect(fs.readdirSync(destination)).toEqual([])
})

it.each(['backup', 'restore', 'inputs'])('preserves extra files and removes owned copies on cancellation: %s', async mode => {
  const cancel = (progress: WorkspaceBackupProgress) => {
    if (progress.phase !== 'check' || progress.total) return
    const directory = mode === 'inputs' ? path.join(stage(), '.restore-data') : stage()
    fs.mkdirSync(path.join(directory, '另存'))
    fs.writeFileSync(path.join(directory, '另存', '草稿.txt'), '保留')
    throw new Error('用户取消')
  }
  const operation = mode === 'backup'
    ? createWorkspaceBackup(live, git, destination, cancel)
    : restoreWorkspaceBackup(live, git, backup, destination, cancel)
  await expect(operation).rejects.toThrow(/用户取消.*未加密/)
  await expect(operation).rejects.toThrow(fs.realpathSync.native(stage()))
  const directory = mode === 'inputs' ? path.join(stage(), '.restore-data') : stage()
  expect(fs.readdirSync(stage())).toEqual([mode === 'inputs' ? '.restore-data' : '另存'])
  expect(fs.readdirSync(directory)).toEqual(['另存'])
  expect(fs.readFileSync(path.join(directory, '另存', '草稿.txt'), 'utf8')).toBe('保留')
})

it.each(['backup', 'restore', 'inputs'])('does not publish or discard unexpected files: %s', async mode => {
  const add = (progress: WorkspaceBackupProgress) => {
    if (progress.phase !== 'check' || progress.done !== progress.total || Boolean(progress.total) === (mode === 'inputs')) return
    const directory = mode === 'inputs' ? path.join(stage(), '.restore-data') : stage()
    fs.writeFileSync(path.join(directory, '另存.txt'), '保留')
  }
  const operation = mode === 'backup'
    ? createWorkspaceBackup(live, git, destination, add)
    : restoreWorkspaceBackup(live, git, backup, destination, add)
  await expect(operation).rejects.toThrow('临时目录')
  expect(fs.readdirSync(destination)).toEqual([expect.stringMatching(/^\.workpack-/)])
  const directory = mode === 'inputs' ? path.join(stage(), '.restore-data') : stage()
  expect(fs.readdirSync(directory)).toEqual(['另存.txt'])
  expect(fs.readFileSync(path.join(directory, '另存.txt'), 'utf8')).toBe('保留')
})

it.each(['manifest', 'input'])('keeps a competing exclusive creation at the target path: %s', async mode => {
  let target = ''
  const collide = (progress: WorkspaceBackupProgress) => {
    if (target || progress.phase !== (mode === 'manifest' ? 'check' : 'copy')) return
    target = mode === 'manifest' ? path.join(stage(), backupIndexName) : path.join(stage(), '.restore-data', backupDatabaseName)
    fs.writeFileSync(target, '其他文件', { flag: 'wx' })
  }
  const operation = mode === 'manifest'
    ? createWorkspaceBackup(live, git, destination, collide)
    : restoreWorkspaceBackup(live, git, backup, destination, collide)
  await expect(operation).rejects.toThrow('临时目录')
  expect(fs.readFileSync(target, 'utf8')).toBe('其他文件')
})
