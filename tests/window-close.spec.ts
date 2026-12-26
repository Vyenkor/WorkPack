import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { recordMessageBoxes } from './native-dialog'

test('关闭主窗口时默认保留未保存的表单，明确放弃后才退出', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-window-close-'))
  const app = await _electron.launch({
    executablePath: require('electron'), args: ['.'], env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') }
  })
  let exited = false
  app.on('close', () => { exited = true })
  try {
    const page = await app.firstWindow()
    const dialogs = await recordMessageBoxes(app)
    await page.locator('.nav').getByRole('button', { name: '项目', exact: true }).click()
    await page.getByRole('button', { name: '新建项目' }).first().click()
    const name = page.getByRole('textbox', { name: '项目名称' })
    await name.fill('未保存的项目')
    const requestClose = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await requestClose()
    await expect.poll(dialogs.unsaved).toHaveLength(1)
    expect((await dialogs.unsaved())[0]).toMatchObject({
      detail: expect.stringContaining('项目名称'), defaultId: 0, cancelId: 0, response: 0
    })
    await expect(name).toHaveValue('未保存的项目')
    await dialogs.push(1)
    const closed = app.waitForEvent('close')
    await requestClose()
    await closed
  } finally {
    if (!exited) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(win => win.destroy())).catch(() => {})
      await app.close().catch(() => {})
    }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
