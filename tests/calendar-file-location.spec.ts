import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('日历文件名定位对应文件项并返回原位置', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-calendar-location-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const data = await page.evaluate(async () => {
      const api = window.workpack
      const d = new Date()
      const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
      const projectId = await api.saveProject({ name: '陶瓷项目', customer: '客户', contact: '', owner: '李工', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '验收安排', date: today })
      const undatedId = await api.createLibraryEvent({ projectId, name: '未排期验收' })
      for (let i = 0; i < 30; i++) await api.saveItem({ eventId, name: '签收单', note: '' })
      for (let i = 0; i < 4; i++) await api.saveItem({ eventId: undatedId, name: '同名资料', note: '' })
      const project = (await api.snapshot()).projects.find(p => p.id === projectId)!
      const items = project.events.find(e => e.id === eventId)!.items
      const undated = project.events.find(e => e.id === undatedId)!.items
      await api.saveDocumentTask({ itemId: items[24].id, name: '专用核对' })
      return { eventId, undatedId, itemId: items[24].id, undatedItemId: undated[3].id, today }
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日历' }).click()
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    // A matter match keeps all 30 rows in their original order so the target requires a scroll.
    await search.fill('验收安排')
    const agenda = page.getByRole('complementary', { name: '日历清单' })
    const entry = agenda.locator(`.calendar-entry[data-event-id="${data.eventId}"]`)
    const moreFiles = entry.getByRole('button', { name: '显示更多文件项' })
    await expect(entry.locator('.calendar-file-name')).toHaveCount(12)
    await moreFiles.click()
    await expect(entry.locator('.calendar-file-name').nth(12)).toBeFocused()
    await moreFiles.click()
    await expect(entry.locator('.calendar-file-name')).toHaveCount(30)
    const file = entry.getByRole('button', { name: '定位文件项 25：签收单' })
    await expect(file).toContainText('第 25 项')
    const list = agenda.locator('.calendar-agenda-list')
    await file.focus()
    const scrollTop = await list.evaluate(el => el.scrollTop)
    expect(scrollTop).toBeGreaterThan(0)
    await page.screenshot({ path: info.outputPath('calendar-file-1050.png'), scale: 'css' })
    await page.keyboard.press('Enter')
    const target = page.locator(`.event-drawer [data-search-key="item:${data.itemId}"]`)
    await expect(target).toBeFocused()
    await expect.poll(() => target.evaluate(el => {
      const box = el.getBoundingClientRect()
      const container = el.closest('.event-drawer')?.getBoundingClientRect()
      return !container || (box.top >= container.top && box.bottom <= container.bottom)
    })).toBe(true)
    await page.keyboard.press('Escape')
    await expect(file).toBeFocused()
    await expect(search).toHaveValue('验收安排')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', data.today)
    expect(await list.evaluate(el => el.scrollTop)).toBe(scrollTop)
    const task = entry.getByRole('checkbox', { name: '签收单 · 专用核对' })
    await task.check()
    await expect(task).toBeChecked()
    await expect(page.locator('.event-drawer')).toHaveCount(0)
    await page.getByRole('button', { name: '清除搜索' }).click()
    await agenda.getByRole('button', { name: /未排期/ }).click()
    const undated = agenda.locator(`.calendar-entry[data-event-id="${data.undatedId}"]`)
    const undatedFile = undated.getByRole('button', { name: '定位文件项 4：同名资料' })
    await undatedFile.click()
    await expect(page.locator(`.event-drawer [data-search-key="item:${data.undatedItemId}"]`)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(undatedFile).toBeFocused()
    await undated.locator('.calendar-entry-open').click()
    await expect(page.locator('.event-drawer h2').first()).toHaveText('未排期验收')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
