import { beforeEach, expect, expectTypeOf, it, vi } from 'vitest'
import type { IpcArgs, IpcChannel, IpcValue } from '../src/shared/ipc'
import type { WorkPackAPI } from '../src/shared/model'

const bridge = vi.hoisted(() => ({
  expose: vi.fn<(key: string, value: WorkPackAPI) => void>(),
  invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(),
  pathForFile: vi.fn<(file: File) => string>()
}))
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: bridge.expose },
  ipcRenderer: { invoke: bridge.invoke },
  webUtils: { getPathForFile: bridge.pathForFile }
}))
import '../src/preload/index'

const [name, api] = bridge.expose.mock.calls[0]
beforeEach(() => {
  bridge.invoke.mockReset()
  bridge.pathForFile.mockReset()
})

it('keeps local listeners out of invoke and preserves the result of a cancelled upload', async () => {
  expectTypeOf<Extract<IpcChannel, `on${string}`>>().toEqualTypeOf<never>()
  expectTypeOf<IpcArgs<'snapshot'>>().toEqualTypeOf<[]>()
  expectTypeOf<IpcValue<'importOutput'>>().toEqualTypeOf<number | false>()
  expect(name).toBe('workpack')
  expect(Object.isFrozen(api)).toBe(true)
  bridge.invoke.mockResolvedValueOnce({ ok: true, value: false })
  await expect(api.importOutput('item', null)).resolves.toBe(false)
  expect(bridge.invoke).toHaveBeenCalledWith('workpack:importOutput', { itemId: 'item', outputId: null })
  expect(bridge.pathForFile).not.toHaveBeenCalled()
})

it('routes the file picker and native file drops separately and forwards only local paths', async () => {
  expectTypeOf<IpcArgs<'importAttachments'>>().toEqualTypeOf<[string]>()
  expectTypeOf<IpcArgs<'importDroppedAttachments'>>().toEqualTypeOf<[{ id: string; paths: string[] }]>()
  const file = new File(['content'], 'file.pdf')
  const other = new File([], 'other.txt')
  bridge.pathForFile.mockImplementation(f => '/docs/' + f.name)
  bridge.invoke.mockResolvedValue({ ok: true, value: true })
  await api.importAttachments('item')
  expect(bridge.invoke).toHaveBeenLastCalledWith('workpack:importAttachments', 'item')
  await api.importAttachments('item', [file, other])
  expect(bridge.invoke).toHaveBeenLastCalledWith('workpack:importDroppedAttachments', {
    id: 'item', paths: ['/docs/file.pdf', '/docs/other.txt']
  })
  bridge.invoke.mockResolvedValueOnce({ ok: true, value: 2 })
  const confirmation = { tasks: [], displayName: '第二稿', expectedCurrentVersionId: 'v1' }
  await expect(api.importOutput('item', 'output', file, confirmation)).resolves.toBe(2)
  expect(bridge.invoke).toHaveBeenLastCalledWith('workpack:importOutput', {
    itemId: 'item', outputId: 'output', source: '/docs/file.pdf', confirmation
  })
})

it('rejects empty or non-local drops before IPC and surfaces the main process error', async () => {
  const file = new File([], 'file.pdf')
  bridge.pathForFile.mockReturnValue('')
  await expect(api.importAttachments('item', [])).rejects.toThrow('请拖入本机文件')
  await expect(api.importAttachments('item', [file])).rejects.toThrow('请拖入本机文件')
  await expect(api.importOutput('item', null, file)).rejects.toThrow('请拖入本机文件')
  expect(bridge.invoke).not.toHaveBeenCalled()
  bridge.invoke.mockResolvedValueOnce({ ok: false, error: '存储位置不可用' })
  await expect(api.snapshot()).rejects.toThrow('存储位置不可用')
  expect(bridge.invoke).toHaveBeenCalledWith('workpack:snapshot')
})
