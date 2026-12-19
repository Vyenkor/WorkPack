import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('日历搜索优先展示匹配文件并保留原序号和定位', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-calendar-match-'))
  const projects = path.join(root, 'projects')
  const attachment = path.join(root, '唯一附件.pdf')
  fs.mkdirSync(projects)
  fs.writeFileSync(attachment, 'test')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    const choose = async (source: string) => app.evaluate(({ dialog }, selected) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [selected] }) })
    }, source)
    await choose(projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    await choose(attachment)
    const data = await page.evaluate(async () => {
      const api = window.workpack
      const d = new Date()
      const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
      const projectId = await api.saveProject({ name: '设备项目', customer: '客户', contact: '', owner: '李工', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '现场验收', date: today, owner: '王工' })
      for (let i = 0; i < 25; i++) await api.saveItem({ eventId, name: i === 0 || i === 24 ? '同名文件' : '普通文件 ' + i, note: '' })
      const items = (await api.snapshot()).projects.find(p => p.id === projectId)!.events.find(e => e.id === eventId)!.items
      await api.saveDocumentTask({ itemId: items[24].id, name: '专用核对' })
      await api.importAttachments(items[22].id)
      return { eventId, itemId: items[24].id, today }
    })
    await page.reload()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日历' }).click()
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    const entry = page.locator(`.calendar-entry[data-event-id="${data.eventId}"]`)
    const files = entry.locator('.calendar-file-name')
    await search.focus()
    await search.pressSequentially('专用核对')
    await expect(search).toBeFocused()
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', data.today)
    await expect(files.first()).toHaveAccessibleName('定位文件项 25：同名文件')
    await expect(files.first()).toContainText('第 25 项')
    await expect(files.first()).toBeInViewport()
    await expect(files).toHaveCount(12)
    await expect(entry.locator('.calendar-file-section')).toHaveText(['匹配文件项', '其他文件项'])
    await expect(entry.getByRole('checkbox', { name: '同名文件 · 专用核对' })).toBeVisible()
    expect(await page.locator('.calendar-page').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('matched-1050.png'), scale: 'css' })
    await files.first().focus()
    await page.keyboard.press('Enter')
    await expect(page.locator(`.event-drawer [data-search-key="item:${data.itemId}"]`)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(files.first()).toBeFocused()
    await entry.getByRole('button', { name: '显示更多文件项' }).click()
    await entry.getByRole('button', { name: '显示更多文件项' }).click()
    await expect(files).toHaveCount(25)
    await expect(files.first()).toHaveAccessibleName('定位文件项 25：同名文件')
    await search.fill('唯一附件')
    await expect(files.first()).toHaveAccessibleName('定位文件项 23：普通文件 22')
    await search.fill('王工')
    await expect(files.first()).toHaveAccessibleName('定位文件项 1：同名文件')
    await expect(entry.locator('.calendar-file-section')).toHaveCount(0)
    await search.fill('专用核对')
    await page.getByRole('button', { name: '清除搜索' }).click()
    await expect(files.first()).toHaveAccessibleName('定位文件项 1：同名文件')
    await expect(search).toBeFocused()
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
