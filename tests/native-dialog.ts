import type { ElectronApplication } from '@playwright/test'

export type RecordedPrompt = {
  title: string; message: string; detail: string; response: number
  buttons?: string[]; defaultId?: number; cancelId?: number
}

type PromptState = { prompts: RecordedPrompt[]; queue: number[] }

/**
 * Record discard prompts and Linear connection requests. Other dialogs keep their usual handlers.
 * Discard prompts default to continuing the edit when the response queue runs out.
 */
export async function recordMessageBoxes(app: ElectronApplication, responses: number[] = [], accept = '连接这个 Linear') {
  await app.evaluate(({ dialog }, config) => {
    const state = globalThis as unknown as { nativePrompts: PromptState }
    state.nativePrompts = { prompts: [], queue: [...config.responses] }
    const original = dialog.showMessageBox.bind(dialog)
    Object.defineProperty(dialog, 'showMessageBox', {
      configurable: true,
      value: async (_window: Electron.BrowserWindow, options: Electron.MessageBoxOptions) => {
        const message = options.message ?? ''
        if (options.title !== '有未保存的修改' && !message.includes(config.accept)) {
          return original(_window, options)
        }
        const current = (globalThis as unknown as { nativePrompts: PromptState }).nativePrompts
        const response = message.includes(config.accept) ? 1 : (current.queue.length ? current.queue.shift()! : 0)
        const { buttons, defaultId, cancelId } = options
        current.prompts.push({ title: options.title ?? '', message, detail: options.detail ?? '', response, buttons, defaultId, cancelId })
        return { response }
      }
    })
  }, { responses, accept })
  const state = () => app.evaluate(() => (globalThis as unknown as { nativePrompts: PromptState }).nativePrompts)
  return {
    prompts: async () => (await state()).prompts,
    unsaved: async () => (await state()).prompts.filter(prompt => prompt.title === '有未保存的修改'),
    push: (...values: number[]) => app.evaluate((_electron, items: number[]) => {
      (globalThis as unknown as { nativePrompts: PromptState }).nativePrompts.queue.push(...items)
    }, values)
  }
}
