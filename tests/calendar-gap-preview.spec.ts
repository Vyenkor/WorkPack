import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localDateInput } from '../src/shared/model'
import { offsetDay } from '../src/renderer/src/calendar'

test('月历预览待办，月周列表悬停展示文件缺口', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-gap-preview-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const today = localDateInput(), tomorrow = offsetDay(today, 1)
    await page.evaluate(async ({ today, tomorrow }) => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '设备项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '验收事项', date: today, deadline: today })
      await api.saveItem({ eventId, name: '验收记录', note: '' })
      const itemId = (await api.snapshot()).projects[0].events[0].items[0].id
      await api.saveDocumentTask({ itemId, name: '客户签字' })
      await api.createLibraryEvent({ projectId, name: '明日事项甲', date: tomorrow })
      await api.createLibraryEvent({ projectId, name: '明日事项乙', date: tomorrow })
    }, { today, tomorrow })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日历' }).click()
    const day = page.locator(`.calendar-day[data-date="${today}"]`)
    await expect(day).toHaveAttribute('aria-label', /1 项/)
    await expect(day).toHaveAttribute('title', /验收记录.*待准备文件/)
    await expect(day).toHaveAttribute('title', /客户签字/)
    await expect(day.locator('.calendar-day-preview')).toHaveText('待客户签字')
    await expect(page.locator(`.calendar-day[data-date="${tomorrow}"] .calendar-day-preview`)).toHaveCount(0)
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      const visible = await day.locator('.calendar-day-preview').evaluate(el => getComputedStyle(el).display !== 'none')
      const cellHeight = await day.evaluate(el => el.parentElement!.clientHeight)
      expect(visible).toBe(cellHeight >= 76)
      await page.screenshot({ path: info.outputPath(`task-preview-${width}.png`), scale: 'css' })
    }
    await page.getByRole('button', { name: '周视图' }).click()
    await expect(page.locator(`.calendar-day[data-date="${today}"]`)).toHaveAttribute('title', /客户签字/)
    await page.getByRole('button', { name: '列表视图' }).click()
    await expect(page.locator(`.calendar-list-day[data-date="${today}"]`)).toHaveAttribute('title', /客户签字/)
    await page.getByRole('searchbox', { name: '搜索日历' }).fill('客户签字')
    await expect(page.locator(`.calendar-list-day[data-date="${today}"]`)).toHaveAttribute('title', /客户签字/)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
