import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('工作空间迁移重试后，设置显示完整的保留目录并能重开新库', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-move-'))
  const data = path.join(root, 'data')
  const destination = path.join(root, 'W'.repeat(90))
  fs.mkdirSync(destination)
  const launch = () => _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: data } })
  try {
    const app = await launch()
    try {
      const page = await app.firstWindow()
      await app.evaluate(({ BrowserWindow, dialog }, folder) => {
        BrowserWindow.getAllWindows()[0].setContentSize(1050, 700)
        Object.defineProperty(dialog, 'showOpenDialog', { configurable: true,
          value: async () => ({ canceled: false, filePaths: [folder] }) })
      }, destination)
      const source = await page.evaluate(async () => {
        const api = window.workpack
        await api.saveProject({ name: '迁移前的项目', customer: '甲', owner: '张', contact: '', note: '' })
        return (await api.storageLocations()).workspace
      })
      fs.writeFileSync(path.join(destination, '.workpack-v3.sqlite.migrating'), JSON.stringify({ source }))
      fs.writeFileSync(path.join(destination, 'workpack-v3.sqlite'), '先前的副本')
      await page.getByRole('button', { name: '我的工作空间' }).click()
      await page.getByRole('button', { name: '设置', exact: true }).click()
      const row = page.locator('.storage-row', { hasText: '工作空间数据位置' })
      await row.getByRole('button', { name: '更改位置' }).click()
      await expect(row).toContainText(fs.realpathSync(destination))
      const folder = fs.readdirSync(destination).find(name => name.startsWith('WorkPack-迁移前-'))!
      const notice = page.locator('#settings-panel-storage .warning-banner')
      await expect(notice).toContainText(path.join(fs.realpathSync(destination), folder))
      expect(fs.readFileSync(path.join(destination, folder, 'workpack-v3.sqlite'), 'utf8')).toBe('先前的副本')
      for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
        await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height), { width, height })
        await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
        expect(await notice.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
      }
    } finally { await app.close() }

    const reopened = await launch()
    try {
      const page = await reopened.firstWindow()
      expect(await page.evaluate(async () => (await window.workpack.storageLocations()).workspace)).toBe(fs.realpathSync(destination))
      expect(await page.evaluate(async () => (await window.workpack.snapshot()).projects[0].name)).toBe('迁移前的项目')
    } finally { await reopened.close() }
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }) }
})
