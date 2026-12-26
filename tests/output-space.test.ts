import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { withOutputSpace } from '../src/main/output-space'
import { WorkPackService } from '../src/main/service'
import { EditSessionManager } from '../src/main/edit-session'
import { EditorDetector } from '../src/main/editor-detector'

afterEach(() => vi.restoreAllMocks())

describe('产出空间检查', () => {
  it('报告目标、可用量和最低缺口，读不到容量时继续写入', async () => {
    const write = vi.fn(() => 'saved')
    await expect(withOutputSpace('项目位置', 100n, write, async () => 40n))
      .rejects.toThrow('写入位置为 项目位置。可用容量 40 B。本次写入至少需要 100 B，还需释放至少 60 B')
    expect(write).not.toHaveBeenCalled()
    await expect(withOutputSpace('项目位置', 100n, write, async () => { throw new Error('statfs unavailable') })).resolves.toBe('saved')
    expect(write).toHaveBeenCalledOnce()
  })
  it('转换写入时的配额和 Git 空间错误，保留其他错误', async () => {
    for (const error of [Object.assign(new Error('quota'), { code: 'EDQUOT' }), new Error('Git: No space left on device')]) {
      await expect(withOutputSpace('版本库', undefined, () => { throw error }, async () => 500n))
        .rejects.toThrow('写入位置为 版本库。可用容量 500 B')
    }
    await expect(withOutputSpace('项目', 10n, () => { throw new Error('权限不足') }, async () => 100n)).rejects.toThrow('权限不足')
  })
  it('未知用量仅在写入失败后读取容量', async () => {
    const read = vi.fn(async () => 10n)
    await expect(withOutputSpace('版本库', undefined, () => 'saved', read)).resolves.toBe('saved')
    expect(read).not.toHaveBeenCalled()
    await expect(withOutputSpace('版本库', undefined, () => {
      throw Object.assign(new Error('full'), { code: 'ENOSPC' })
    }, read)).rejects.toThrow('请清理此位置的磁盘空间或增加配额后重试。')
    expect(read).toHaveBeenCalledOnce()
  })
  it('上传、恢复和草稿保存失败时保留原稿与版本，写入失败后回滚版本头', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-space-test-'))
    const projects = path.join(root, 'projects')
    fs.mkdirSync(projects)
    const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot: projects })
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const p = service.saveProject({ name: '项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      const eventId = service.createLibraryEvent({ projectId: p, name: '事项' })
      service.saveItem({ eventId, name: '文件项', note: '' })
      const itemId = service.snapshot().projects[0].events[0].items[0].id
      const source = path.join(root, '原稿.docx')
      fs.writeFileSync(source, 'original document')
      await manager.history.importFile(itemId, null, source)
      const output = service.listOutputs()[0]
      const first = output.versions[0]
      const currentPath = service.outputPath(output.id)
      const head = () => service.db.prepare('SELECT head, pending FROM output_git_heads WHERE project_id=?').get(p)
      const originalHead = head()
      const draft = await manager.startOutputEdit({ outputId: output.id })
      fs.writeFileSync(draft.draftFullPath, 'edited document')
      const statfs = fs.promises.statfs.bind(fs.promises)
      const space = vi.spyOn(fs.promises, 'statfs').mockImplementation((async (location: string) => {
        if (String(location).startsWith(projects)) return { bsize: 1n, bavail: 0n }
        return statfs(location, { bigint: true })
      }) as typeof fs.promises.statfs)
      await expect(manager.history.importFile(itemId, null, source)).rejects.toThrow('存储空间不足')
      await expect(manager.history.restore(first.id)).rejects.toThrow('存储空间不足')
      await expect(manager.commit({ sessionId: draft.id })).rejects.toThrow('存储空间不足')
      expect(fs.readFileSync(draft.draftFullPath, 'utf8')).toBe('edited document')
      expect(fs.readFileSync(currentPath, 'utf8')).toBe('original document')
      expect(service.listOutputs()[0].versions).toHaveLength(1)
      expect(head()).toEqual(originalHead)
      space.mockRestore()
      const unsupported = vi.spyOn(fs, 'linkSync').mockImplementationOnce(() => {
        throw Object.assign(new Error('links unavailable'), { code: 'ENOTSUP' })
      })
      const copy = vi.spyOn(service, 'copyFile').mockImplementation(() => {
        throw Object.assign(new Error('No space left on device'), { code: 'ENOSPC' })
      })
      await expect(manager.commit({ sessionId: draft.id })).rejects.toThrow('存储空间不足')
      expect(unsupported).toHaveBeenCalledOnce()
      unsupported.mockRestore()
      copy.mockRestore()
      expect(head()).toEqual(originalHead)
      const record = vi.spyOn(service, 'recordOutput').mockImplementationOnce(() => {
        throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' })
      })
      await expect(manager.commit({ sessionId: draft.id })).rejects.toThrow('写入位置为 ' + service.dataDirectory)
      record.mockRestore()
      expect(head()).toEqual(originalHead)
      expect(service.listOutputs()[0].versions).toHaveLength(1)
      expect(fs.readFileSync(draft.draftFullPath, 'utf8')).toBe('edited document')
      expect(fs.readFileSync(currentPath, 'utf8')).toBe('original document')
      await manager.commit({ sessionId: draft.id })
      expect(service.listOutputs()[0].versions).toHaveLength(2)

      const next = await manager.startOutputEdit({ outputId: output.id })
      fs.writeFileSync(next.draftFullPath, 'third document')
      const unlink = fs.promises.unlink.bind(fs.promises)
      const remove = vi.spyOn(fs.promises, 'unlink').mockImplementation(async file => {
        if (String(file) === next.draftFullPath) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
        return unlink(file)
      })
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const queue = vi.spyOn(service, 'queueDraftCleanup').mockImplementation(() => {
        throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' })
      })
      await expect(manager.commit({ sessionId: next.id })).resolves.toBeUndefined()
      remove.mockRestore()
      queue.mockRestore()
      expect(warning).toHaveBeenCalledWith(expect.stringContaining(next.draftFullPath), expect.any(Error))
      warning.mockRestore()
      expect(service.listOutputs()[0].versions).toHaveLength(3)
      expect(fs.readFileSync(next.draftFullPath, 'utf8')).toBe('third document')
    } finally {
      manager.close()
      service.close()
      await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  }, 30_000)
})
