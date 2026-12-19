import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localDateInput } from '../src/shared/model'
import { offsetDay } from '../src/renderer/src/calendar'

test('截止日跳转日历保留项目、快捷筛选和每次访问位置', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-pending-calendar-'))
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
    const today = localDateInput()
    const first = offsetDay(today, -12), second = offsetDay(today, -5)
    const projectId = await page.evaluate(async today => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '范围项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      for (let i = 0; i < 24; i++) {
        const day = new Date(today + 'T12:00:00')
        day.setDate(day.getDate() - i - 1)
        const deadline = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-')
        const eventId = await api.createLibraryEvent({ projectId, name: '事项 ' + i, date: today, deadline })
        await api.saveItem({ eventId, name: '签收文件 ' + i, note: '' })
      }
      const undated = await api.createLibraryEvent({ projectId, name: '无截止', date: today })
      await api.saveItem({ eventId: undated, name: '签收无截止', note: '' })
      return projectId
    }, today)
    await page.reload()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '待处理' }).click()
    await page.getByRole('button', { name: '截止日', exact: true }).click()
    await expect(page.locator('.pending-group-head').filter({ hasText: '未设截止' }).getByRole('button')).toHaveCount(0)
    await page.getByLabel('项目', { exact: true }).selectOption(projectId)
    await page.getByRole('searchbox', { name: '搜索待处理' }).fill('签收')
    await nav.getByRole('button', { name: '工作台' }).click()
    await page.getByRole('button', { name: /已逾期 \d+ 份/ }).click()
    const exit = page.getByRole('button', { name: '取消筛选 已逾期' })
    await expect(exit).toBeVisible()
    await page.getByLabel('项目', { exact: true }).selectOption(projectId)
    const dateLink = (day: string) => page.getByRole('button', { name: '在日历查看资料截止：' + day })
    const main = page.locator('main.view')
    await dateLink(first).scrollIntoViewIfNeeded()
    await dateLink(first).focus()
    const scroll = await main.evaluate(el => el.scrollTop)
    expect(scroll).toBeGreaterThan(0)
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('日历项目')).toHaveValue(projectId)
    await expect(page.getByLabel('日期类型')).toHaveValue('deadline')
    await expect(page.locator(`.calendar-day.selected[data-date="${first}"]`)).toBeFocused()
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await page.screenshot({ path: info.outputPath('pending-calendar-' + width + '.png'), scale: 'css' })
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(exit).toBeVisible()
    await expect(dateLink(first)).toBeFocused()
    await expect.poll(() => main.evaluate(el => el.scrollTop)).toBe(scroll)
    await page.keyboard.press('Alt+ArrowRight')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', first)
    await nav.getByRole('button', { name: '待处理' }).click()
    await expect(page.getByRole('searchbox', { name: '搜索待处理' })).toHaveValue('签收')
    await page.getByRole('searchbox', { name: '搜索待处理' }).fill('签收文件 4')
    await dateLink(second).click()
    await expect(page.locator(`.calendar-day.selected[data-date="${second}"]`)).toBeFocused()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(dateLink(second)).toBeFocused()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', first)
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(exit).toBeVisible()
    await expect(dateLink(first)).toBeFocused()
    await page.keyboard.press('Alt+ArrowRight')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', first)
    await page.keyboard.press('Alt+ArrowRight')
    await expect(page.getByRole('searchbox', { name: '搜索待处理' })).toHaveValue('签收文件 4')
    await page.keyboard.press('Alt+ArrowRight')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', second)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
