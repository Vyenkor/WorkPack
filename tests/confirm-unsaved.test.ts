import { afterEach, expect, it, vi } from 'vitest'
import { confirmUnsaved } from '../src/renderer/src/confirm-unsaved'

afterEach(() => vi.unstubAllGlobals())

it('确认未保存修改期间拦截重复请求，包括没有修改的跳转', async () => {
  let resolve!: (discard: boolean) => void
  const confirmUnsavedChanges = vi.fn(() => new Promise<boolean>(done => { resolve = done }))
  vi.stubGlobal('window', { workpack: { confirmUnsavedChanges } })
  const onError = vi.fn()
  const first = confirmUnsaved(['项目名称'], onError)
  expect(await confirmUnsaved(['事项名称'], onError)).toBe(false)
  expect(await confirmUnsaved([], onError)).toBe(false)
  expect(confirmUnsavedChanges).toHaveBeenCalledTimes(1)
  resolve(true)
  expect(await first).toBe(true)
  expect(await confirmUnsaved([], onError)).toBe(true)
  expect(confirmUnsavedChanges).toHaveBeenCalledTimes(1)
  expect(onError).not.toHaveBeenCalled()
})

it('原生确认框打开失败时保留修改，并允许重试', async () => {
  const confirmUnsavedChanges = vi.fn().mockRejectedValueOnce(new Error('dialog failed')).mockResolvedValueOnce(true)
  vi.stubGlobal('window', { workpack: { confirmUnsavedChanges } })
  const onError = vi.fn()
  expect(await confirmUnsaved(['事项名称'], onError)).toBe(false)
  expect(onError).toHaveBeenCalledWith('无法打开确认窗口，修改已保留。')
  expect(await confirmUnsaved(['事项名称'], onError)).toBe(true)
})
