import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('Today scheduling follows local midnight while unset and manually chosen dates keep their meaning', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-calendar-today-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await page.clock.install({ time: new Date(2028, 11, 31, 23, 59) })
    const eventId = await page.evaluate(async () => {
      const projectId = await window.workpack.saveProject({ name: '交付项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      return window.workpack.createLibraryEvent({ projectId, name: '待安排事项' })
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日历', exact: true }).click()
    const agenda = page.getByRole('complementary', { name: '日历清单' })
    const unplanned = agenda.getByRole('button', { name: /未排期/ })
    const schedule = agenda.locator(`.calendar-entry[data-event-id="${eventId}"]`).getByRole('button', { name: '安排日期：待安排事项' })
    const dateField = page.getByRole('dialog', { name: '编辑事项', exact: true }).getByLabel('事项日期（可选）')

    await unplanned.click()
    await schedule.click()
    await expect(dateField).toHaveValue('')
    await page.getByRole('button', { name: '取消' }).click()

    await page.getByRole('button', { name: '今天', exact: true }).click()
    await page.clock.setSystemTime(new Date(2029, 0, 1, 0, 1))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', '2029-01-01')
    await unplanned.click()
    await schedule.click()
    await expect(dateField).toHaveValue('2029-01-01')
    await page.getByRole('button', { name: '取消' }).click()

    // Today's selection also survives an unmounted calendar in navigation history.
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await expect(agenda).toHaveCount(0)
    await page.clock.setSystemTime(new Date(2029, 0, 2, 0, 1))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', '2029-01-02')
    await unplanned.click()
    await schedule.click()
    await expect(dateField).toHaveValue('2029-01-02')
    await page.getByRole('button', { name: '取消' }).click()

    await page.getByRole('button', { name: '今天', exact: true }).click()
    await page.locator('.calendar-grid .calendar-day[data-date="2029-01-01"]').click()
    await page.getByRole('button', { name: '下个月' }).click()
    await page.getByRole('button', { name: '上个月' }).click()
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', '2029-01-01')
    await page.clock.setSystemTime(new Date(2029, 0, 3, 0, 1))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', '2029-01-01')
    await unplanned.click()
    await schedule.click()
    await expect(dateField).toHaveValue('2029-01-01')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
