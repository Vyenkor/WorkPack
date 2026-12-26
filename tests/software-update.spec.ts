import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defaultUpdatePreferences, type UpdateState } from '../src/shared/software-update'
import { recordMessageBoxes } from './native-dialog'

test('update preferences, progress, restart and unsaved form guard', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-update-ui-'))
  const application = await _electron.launch({
    executablePath: require('electron'), args: ['.'], env: { ...process.env, WORKPACK_TEST_DATA: root }
  })
  try {
    const page = await application.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    const workspace = page.locator('.workspace-switch')
    await workspace.click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('tab', { name: '软件更新' }).click()
    const panel = page.locator('#settings-panel-updates')
    await expect(panel.getByRole('button', { name: '检查更新' })).toBeDisabled()
    const state: UpdateState = { version: '0.7.2', phase: 'idle', preferences: defaultUpdatePreferences }
    await application.evaluate(({ BrowserWindow, ipcMain }, initial) => {
      const win = BrowserWindow.getAllWindows()[0]
      const send = () => win.webContents.send('workpack:update-state', initial)
      for (const name of ['saveUpdatePreferences', 'checkForUpdates', 'downloadUpdate', 'installUpdate']) {
        ipcMain.removeHandler('workpack:' + name)
        ipcMain.handle('workpack:' + name, (_, value) => {
          if (name === 'saveUpdatePreferences') initial.preferences = value
          if (name === 'checkForUpdates') Object.assign(initial, { phase: 'available', nextVersion: '0.8.0', notes: '新版本说明' })
          if (name === 'downloadUpdate') Object.assign(initial, { phase: 'downloading', progress: 47 })
          if (name === 'installUpdate') win.setTitle(value ? 'restart requested' : 'exit requested')
          send()
          return { ok: true }
        })
      }
      send()
    }, state)
    const auto = panel.getByLabel('发现新版本后自动下载')
    await expect(auto).toBeChecked()
    await auto.uncheck()
    await expect(auto).not.toBeChecked()
    await panel.getByRole('button', { name: '检查更新' }).click()
    await expect(panel).toContainText('新版本说明')
    await panel.getByRole('button', { name: '下载更新' }).click()
    await expect(panel.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '47')
    await page.keyboard.press('Escape')
    await expect(workspace.locator('.update-dot')).toBeVisible()
    await workspace.click()
    await page.getByRole('button', { name: /News/ }).click()
    await expect(page.getByRole('progressbar', { name: '下载进度' })).toBeVisible()
    await application.evaluate(({ BrowserWindow }, ready) => {
      BrowserWindow.getAllWindows()[0].webContents.send('workpack:update-state', ready)
    }, { ...state, phase: 'ready', nextVersion: '0.8.0' })
    await page.getByRole('button', { name: '重启并更新' }).click()
    await expect.poll(() => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe('restart requested')
    await page.keyboard.press('Escape')
    await page.locator('.nav').getByRole('button', { name: '项目', exact: true }).click()
    await page.getByRole('button', { name: '新建项目' }).first().click()
    const name = page.locator('.modal-card input').first()
    await name.fill('未保存的项目')
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('workpack:update-quit'))
    await expect(page.getByText('请先保存或取消正在编辑的内容，再安装更新。')).toBeVisible()
    await expect(name).toHaveValue('未保存的项目')
    expect(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe('restart requested')
    const dialogs = await recordMessageBoxes(application, [1])
    await page.keyboard.press('Escape')
    await expect(name).toBeHidden()
    expect((await dialogs.unsaved()).map(dialog => dialog.response)).toEqual([1])
  } finally {
    await application.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
