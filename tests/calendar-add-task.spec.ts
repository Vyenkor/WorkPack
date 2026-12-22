import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { recordMessageBoxes } from './native-dialog'

test('日历添加待办保留筛选、定位和键盘焦点', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-calendar-add-'))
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
    const data = await page.evaluate(async () => {
      const api = window.workpack
      const d = new Date()
      const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
      const projectId = await api.saveProject({ name: '设备项目', customer: '客户', contact: '', owner: '李工', note: '' })
      const event = await api.createLibraryEvent({ projectId, name: '验收事项', date: today, deadline: today })
      const undated = await api.createLibraryEvent({ projectId, name: '未排期验收' })
      await api.saveItem({ eventId: event, name: '签收单', note: '' })
      await api.saveItem({ eventId: event, name: '签收单', note: '' })
      await api.saveItem({ eventId: event, name: '设备验收资料及现场签字记录汇总文件名称', note: '' })
      await api.saveItem({ eventId: undated, name: '未排期资料', note: '' })
      return { projectId, event, undated }
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日历' }).click()
    const agenda = page.getByRole('complementary', { name: '日历清单' })
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    await search.fill('验收')
    await page.getByLabel('日历项目').selectOption(data.projectId)
    await page.getByLabel('只看未完成').check()
    const entry = agenda.locator(`[data-event-id="${data.event}"]`)
    await expect(entry).toHaveCount(1)
    const add = entry.getByRole('button', { name: '添加待办：签收单（第 2 项）' })
    await add.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '添加待办' })
    await expect(dialog.getByLabel('待办名称')).toBeFocused()
    await dialog.getByLabel('待办名称').fill('客户签字')
    await dialog.getByRole('button', { name: '添加', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(add).toBeFocused()
    await expect(entry.getByRole('checkbox', { name: '签收单 · 客户签字' })).toHaveCount(1)
    for (const mode of ['周视图', '列表视图', '月视图']) {
      await page.getByRole('button', { name: mode }).click()
      await expect(add).toBeVisible()
    }
    await add.click()
    await dialog.getByLabel('待办名称').fill('放弃的待办')
    const dialogs = await recordMessageBoxes(app, [0, 1])
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(add).toBeFocused()
    expect((await dialogs.unsaved()).map(prompt => prompt.response)).toEqual([0, 1])
    await agenda.getByRole('button', { name: /未排期/ }).click()
    const undatedAdd = agenda.getByRole('button', { name: '添加待办：未排期资料（第 1 项）' })
    await undatedAdd.click()
    await dialog.getByLabel('待办名称').fill('核对资料')
    await dialog.getByRole('button', { name: '添加', exact: true }).click()
    await expect(undatedAdd).toBeFocused()
    await expect(agenda.getByRole('checkbox', { name: '未排期资料 · 核对资料' })).toBeVisible()
    await agenda.getByRole('button', { name: '当日安排' }).click()
    await entry.getByRole('button', { name: /定位文件项 2：签收单/ }).click()
    await expect(page.locator('.event-drawer')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.event-drawer')).toHaveCount(0)
    await expect(search).toHaveValue('验收')
    await add.focus()
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await page.locator('.calendar-page').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.mouse.move(1, 1)
      await page.screenshot({ path: info.outputPath(`calendar-add-${width}.png`), scale: 'css' })
    }
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
