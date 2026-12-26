import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('工作台日期和改期日期跨年保持选中，今天按钮仍跟随本地日历', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-midnight-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: root } })
  try {
    const page = await app.firstWindow()
    await page.clock.install({ time: new Date(2028, 11, 31, 16) })
    await page.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '交付项目', customer: '客户', contact: '', owner: '张工', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '核对原件', deadline: '2028-12-31' })
      await api.saveItem({ eventId, name: '确认单', note: '' })
    })
    await page.reload()
    const nextDay = async (date: Date) => {
      await page.clock.setSystemTime(date)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    }
    const selected = page.locator('.calendar-day.selected')
    const current = page.locator('.calendar-day[aria-current="date"]')
    await page.locator('.home-agenda-date').click()
    await expect(selected).toHaveAttribute('data-date', '2028-12-31')
    await nextDay(new Date(2029, 0, 1, 9))
    await expect(current).toHaveAttribute('data-date', '2029-01-01')
    await expect(selected).toHaveAttribute('data-date', '2028-12-31')
    await expect(page.locator('.calendar-entry')).toContainText('已逾期')
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(selected).toHaveAttribute('data-date', '2028-12-31')
    await page.screenshot({ path: info.outputPath('calendar-midnight.png'), scale: 'css' })
    await page.getByRole('button', { name: '调整资料截止日期：核对原件' }).click()
    const dialog = page.getByRole('dialog', { name: '调整资料截止日期' })
    await dialog.getByLabel('资料截止日期').fill('2029-01-01')
    await dialog.getByRole('button', { name: '确认调整' }).click()
    await expect(selected).toHaveAttribute('data-date', '2029-01-01')
    await expect(page.locator('.calendar-entry')).not.toContainText('已逾期')
    await nextDay(new Date(2029, 0, 2, 9))
    await expect(current).toHaveAttribute('data-date', '2029-01-02')
    await expect(selected).toHaveAttribute('data-date', '2029-01-01')
    await expect(page.locator('.calendar-entry')).toContainText('已逾期')
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await expect(selected).toHaveAttribute('data-date', '2029-01-02')
    await nextDay(new Date(2029, 0, 3, 9))
    await expect(selected).toHaveAttribute('data-date', '2029-01-03')
    await page.clock.fastForward(3 * 24 * 60 * 60 * 1000)
    await expect(current).toHaveAttribute('data-date', '2029-01-06')
    await expect(selected).toHaveAttribute('data-date', '2029-01-06')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
