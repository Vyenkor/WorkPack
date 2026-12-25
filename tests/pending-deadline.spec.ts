import { header, chooseColumn } from './header-controls'
import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localDateInput } from '../src/shared/model'

test('pending deadlines combine with filters, persist and preserve workbench shortcuts', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-deadline-ui-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const launch = () => _electron.launch({ executablePath: require('electron'), args: ['.'], env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  let app = await launch()
  try {
    let page = await app.firstWindow()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const date = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return localDateInput(d) }
    await page.evaluate(async dates => {
      const projectId = await window.workpack.saveProject({ name: '截止测试', customer: '客户', contact: '', owner: '负责人', note: '' })
      for (const [name, deadline] of dates) {
        const eventId = await window.workpack.createLibraryEvent({ projectId, name, deadline, date: '2025-01-01', owner: '经办人' })
        await window.workpack.saveItem({ eventId, name: name + '文件', note: '' })
      }
    }, [['逾期事项', date(-1)], ['今天事项', date(0)], ['明天事项', date(1)], ['第七天事项', date(7)], ['第八天事项', date(8)], ['未设事项', '']])
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: /待处理/ }).click()
    await expect(page.locator('.pending-row')).toHaveCount(6)
    await expect(page.locator('.pending-deadline.overdue')).toHaveCount(1)
    const event = header(page, '事项')
    await event.press('ArrowDown')
    const query = page.getByRole('searchbox', { name: '搜索事项' })
    await query.fill('截止测试 明天')
    await query.press('Enter')
    await expect(event).toBeFocused()
    await expect(page.locator('.pending-row')).toHaveCount(1)
    await page.getByRole('button', { name: '清除事项筛选' }).click()
    await expect(page.locator('.pending-row')).toHaveCount(6)
    const grip = page.getByRole('separator', { name: '文件列宽', exact: true })
    const fileWidth = () => page.locator('.pending-file').first().evaluate(el => Math.round(el.getBoundingClientRect().width))
    const initial = await fileWidth()
    await grip.press('Shift+ArrowRight')
    await expect.poll(fileWidth).toBe(initial + 32)
    await page.locator('.pending-group-by').selectOption('none')
    await expect(page.getByRole('button', { name: '恢复默认列宽' })).toHaveCount(0)
    await page.locator('.pending-group-by').selectOption('project')
    await expect.poll(fileWidth).toBe(initial + 32)
    await page.getByRole('button', { name: '恢复默认列宽' }).click()
    await expect.poll(fileWidth).toBe(initial)
    if (process.env.WORKPACK_DEADLINE_SCREENSHOTS) {
      const screenshots = path.resolve('.workpack-test/deadline-screenshots')
      fs.mkdirSync(screenshots, { recursive: true })
      for (const [width, height] of [[1600, 1000], [1280, 800], [1050, 700]]) {
        await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]), [width, height])
        await page.waitForTimeout(350)
        await page.screenshot({ path: path.join(screenshots, 'pending-' + width + '.png') })
      }
    }
    await chooseColumn(page, '资料截止', '已逾期')
    await expect(page.locator('.pending-file')).toHaveText(['逾期事项文件'])
    await chooseColumn(page, '资料截止', '今天到期')
    await expect(page.locator('.pending-file')).toHaveText(['今天事项文件'])
    await chooseColumn(page, '资料截止', '未来7天到期')
    await expect(page.locator('.pending-file')).toHaveCount(2)
    await chooseColumn(page, '经办人', '经办人')
    await expect.poll(() => page.evaluate(async () => (await window.workpack.snapshot()).pendingView.filter.deadline)).toBe('next7')
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: /待处理/ }).click()
    await expect(header(page, '资料截止')).toHaveText('未来7天到期')
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '工作台' }).click()
    await page.locator('.overview-row').filter({ hasText: '待准备文件' }).click()
    await chooseColumn(page, '资料截止', '未设截止')
    await expect(page.locator('.pending-file')).toHaveText(['未设事项文件'])
    await page.getByRole('button', { name: '取消筛选 待准备文件' }).click()
    await expect(header(page, '资料截止')).toHaveText('未来7天到期')
    await page.getByRole('button', { name: '清除筛选', exact: true }).click()
    await expect(header(page, '资料截止')).toHaveText('资料截止')
    await expect(page.locator('.pending-row')).toHaveCount(6)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
