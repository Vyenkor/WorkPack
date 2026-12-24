import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('周视图新建的业务事项排在首批截止日期之后，关闭抽屉仍定位到新事项', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-calendar-batches-'))
  const app = await _electron.launch({
    executablePath: require('electron'), args: ['.'], env: { ...process.env, WORKPACK_TEST_DATA: root }
  })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    const projectId = await page.evaluate(async () => {
      const api = window.workpack
      const d = new Date()
      const deadline = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
      const projectId = await api.saveProject({ name: '批次交付', customer: '客户', owner: '张工', contact: '', note: '' })
      for (let i = 0; i < 43; i++) {
        await api.createLibraryEvent({ projectId, name: '资料交接 ' + (i + 1), deadline })
      }
      return projectId
    })
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '日历' }).click()
    await page.getByLabel('日历项目').selectOption(projectId)
    const agenda = page.locator('.calendar-agenda-list')
    await expect(agenda.locator('.calendar-entry')).toHaveCount(20)
    await page.getByRole('button', { name: '周视图' }).click()
    await expect(agenda.locator('.calendar-entry')).toHaveCount(20)
    const more = agenda.getByRole('button', { name: /显示更多（剩余 23 项）/ })
    await more.focus()
    await expect(more).toBeInViewport()
    await page.screenshot({ path: info.outputPath('calendar-batches-1050.png'), scale: 'css' })
    await page.getByRole('button', { name: '新建事项' }).click()
    const modal = page.getByRole('dialog', { name: '新建业务事项' })
    await modal.getByLabel('事项名称').fill('现场签收')
    await modal.getByRole('button', { name: '创建' }).click()
    await expect(page.locator('.event-drawer h2').first()).toHaveText('现场签收')
    await page.keyboard.press('Escape')
    const created = agenda.getByRole('button', { name: /现场签收 事项日期/ })
    await expect(created).toBeFocused()
    await expect(created).toBeInViewport()
    await expect(agenda.locator('.calendar-entry')).toHaveCount(44)
    await page.getByRole('button', { name: '列表视图' }).click()
    await expect(agenda.locator('.calendar-entry')).toHaveCount(44)
    await nav.getByRole('button', { name: '工作台' }).click()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(agenda.locator('.calendar-entry')).toHaveCount(44)
    await expect(created).toBeInViewport()
    await expect(page.getByLabel('日历项目')).toHaveValue(projectId)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
