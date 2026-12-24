import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('工作台安排定位日历、打开事项并保留排序', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-agenda-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(page.locator('.home-agenda')).toHaveCount(0)
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const today = await page.evaluate(() => {
      const d = new Date()
      return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
    })
    await page.evaluate(async day => {
      const api = window.workpack
      const basic = { customer: '客户', contact: '', owner: '李工', note: '' }
      const one = await api.saveProject({ ...basic, name: '陶瓷生产线', plannedStart: day, targetDate: '2099-01-01' })
      const two = await api.saveProject({ ...basic, name: '装配项目', targetDate: '2099-01-02' })
      await api.createLibraryEvent({ projectId: one, name: '验收签字', date: day, deadline: day, urgency: 'urgent' })
      await api.createLibraryEvent({ projectId: two, name: '现场核对', date: day, urgency: 'high' })
      await api.createLibraryEvent({ projectId: one, name: '资料整理', deadline: day, urgency: 'normal' })
    }, today)
    await page.reload()
    const panel = page.getByRole('region', { name: '近期安排' })
    await expect(panel).toContainText('今日安排')
    await expect(panel.locator('.home-agenda-entry')).toHaveCount(2)
    await expect(panel).toContainText('陶瓷生产线')
    await expect(panel).toContainText('装配项目')
    await expect(panel.locator('.home-agenda-date')).toContainText('3 项未完成')
    await page.getByLabel('工作台排序').selectOption('date')
    for (const [width, height] of [[1600, 1000], [1280, 800], [1050, 700]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientHeight <= 96)).toBe(true)
      await page.mouse.move(1, 1)
      const screenshots = path.resolve('.workpack-test/agenda-screenshots')
      fs.mkdirSync(screenshots, { recursive: true })
      await page.screenshot({ path: path.join(screenshots, 'agenda-' + width + '.png'), scale: 'css' })
    }
    const first = panel.getByRole('button', { name: /验收签字/ })
    await first.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.event-drawer h2').first()).toHaveText('验收签字')
    await page.keyboard.press('Escape')
    await expect(first).toBeFocused()
    await panel.locator('.home-agenda-date').click()
    await expect(nav.getByRole('button', { name: '日历' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByLabel('只看未完成')).toBeChecked()
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', today)
    await expect(page.locator('.calendar-entry')).toHaveCount(3)
    await nav.getByRole('button', { name: '工作台' }).click()
    await expect(page.getByLabel('工作台排序')).toHaveValue('date')
    await expect(panel).toBeVisible()
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
