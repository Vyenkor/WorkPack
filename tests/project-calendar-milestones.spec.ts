import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localDateInput } from '../src/shared/model'
import { offsetDay } from '../src/renderer/src/calendar'

test('无事项项目按最近节点定位日历并保留返回路径', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-project-milestones-'))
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
    const future = offsetDay(today, 45), past = offsetDay(today, -45), older = offsetDay(today, -90)
    await page.evaluate(async ({ today, future, past, older }) => {
      const api = window.workpack
      const save = (name: string, plannedStart: string, targetDate: string) =>
        api.saveProject({ name, customer: '客户', contact: '', owner: '负责人', note: '', plannedStart, targetDate })
      await save('未来节点', past, future)
      await save('过去节点', older, past)
      await save('今日节点', '', today)
      await save('无日期', '', '')
      const id = await save('未排期事项', '', future)
      await api.createLibraryEvent({ projectId: id, name: '待安排事项' })
    }, { today, future, past, older })
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    async function open(name: string) {
      await nav.getByRole('button', { name: '项目', exact: true }).click()
      await page.locator('.project-card-main').filter({ hasText: name }).click()
      await page.getByRole('button', { name: '项目操作' }).click()
      const action = page.getByRole('button', { name: '在日历中查看' })
      await action.focus()
      await page.keyboard.press('Enter')
    }
    async function selected(day: string) {
      await expect(page.locator(`.calendar-day.selected[data-date="${day}"]`)).toBeFocused()
    }
    await open('未来节点')
    await selected(future)
    await expect(page.locator('.calendar-agenda')).toContainText('未来节点')
    await expect(page.locator('.calendar-agenda')).toContainText('目标完成')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await page.screenshot({ path: info.outputPath('project-milestones-' + width + '.png'), scale: 'css' })
    }
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(page.locator('.project-heading')).toHaveText('未来节点')
    await page.keyboard.press('Alt+ArrowRight')
    await expect(page.getByLabel('日历项目').locator('option:checked')).toHaveText('未来节点')
    await open('过去节点')
    await selected(past)
    await expect(page.locator('.calendar-agenda')).toContainText('过去节点')
    await open('今日节点')
    await selected(today)
    await open('无日期')
    await selected(today)
    await expect(page.locator('.calendar-entry')).toHaveCount(0)
    await open('未排期事项')
    await expect(page.locator('.calendar-entry-open:focus')).toContainText('待安排事项')
    await expect(page.locator('.calendar-agenda')).toContainText('未排期')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
