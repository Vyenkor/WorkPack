import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { localDateInput } from '../src/shared/model'

test('项目日历快捷入口保留历史并定位真实事项', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-project-calendar-'))
  const projects = path.join(root, 'projects')
  const file = path.join(root, '签收单.pdf')
  fs.mkdirSync(projects)
  fs.writeFileSync(file, 'test')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    const choose = (source: string) => app.evaluate(({ dialog }, selected) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [selected] }) })
    }, source)
    await choose(projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const today = localDateInput()
    const ids = await page.evaluate(async day => {
      const api = window.workpack
      const save = (customer: string) => api.saveProject({ name: '项目' + customer, customer, contact: '', owner: '负责人', note: '', targetDate: day })
      const a = await save('客户甲'), b = await save('客户乙'), c = await save('客户丙'), d = await save('客户丁')
      const background = await api.saveProject({ name: '背景项目', customer: '背景客户', contact: '', owner: '负责人', note: '' })
      for (let i = 0; i < 18; i++) await api.createLibraryEvent({ projectId: background, name: '今日核对背景 ' + i, date: day })
      const now = await api.createLibraryEvent({ projectId: a, name: '今日核对', date: day, deadline: day })
      await api.createLibraryEvent({ projectId: b, name: '未排期核对' })
      const done = await api.createLibraryEvent({ projectId: c, name: '已完成核对', date: day })
      await api.saveItem({ eventId: done, name: '签收单', note: '' })
      const item = (await api.snapshot()).projects.find(p => p.id === c)!.events.find(e => e.id === done)!.items[0]
      return { a, b, c, d, now, done, item: item.id }
    }, today)
    await choose(file)
    await page.evaluate(id => window.workpack.importAttachments(id), ids.item)
    await page.evaluate(async id => {
      const api = window.workpack
      const p = (await api.snapshot()).projects.find(p => p.events.some(e => e.items.some(i => i.id === id)))!
      const task = p.events.flatMap(e => e.items).find(i => i.id === id)!.tasks[0]
      await api.setDocumentTaskDone({ id: task.id, done: true })
    }, ids.item)
    // A legacy workspace can contain matching display names with distinct folders.
    const db = new DatabaseSync(path.join(root, 'data', 'workpack-v3.sqlite'))
    try {
      const rename = db.prepare('UPDATE projects SET name=? WHERE id=?')
      for (const id of [ids.a, ids.b, ids.c, ids.d]) rename.run('同名项目', id)
    } finally { db.close() }
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '日历' }).click()
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    await search.fill('今日核对')
    await page.getByLabel('只看未完成').check()
    const agenda = page.locator('.calendar-agenda-list')
    await agenda.evaluate(el => { el.scrollTop = 250 })
    await expect.poll(() => agenda.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    const scroll = await agenda.evaluate(el => el.scrollTop)
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    const card = (customer: string) => page.locator('.project-card').filter({ hasText: customer })
    const open = async (customer: string) => {
      await card(customer).locator('.project-card-main').click()
      await page.getByRole('button', { name: '项目操作' }).click()
      const action = page.getByRole('button', { name: '在日历中查看' })
      await action.focus()
      await page.keyboard.press('Enter')
    }
    await open('客户甲')
    const projectFilter = page.getByLabel('日历项目')
    const entry = (id: string) => page.locator(`.calendar-entry[data-event-id="${id}"] .calendar-entry-open`)
    await expect(projectFilter).toHaveValue(ids.a)
    await expect(projectFilter.locator('option:checked')).toHaveText('同名项目 · 客户甲')
    await expect(entry(ids.now)).toBeFocused()
    await expect(search).toHaveValue('')
    for (const [width, height] of [[1600, 1000], [1280, 800], [1050, 700]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await page.screenshot({ path: info.outputPath(`project-calendar-${width}.png`), scale: 'css' })
    }
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(page.locator('.project-heading')).toHaveText('同名项目')
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(card('客户甲')).toBeVisible()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(search).toHaveValue('今日核对')
    await expect(page.getByLabel('只看未完成')).toBeChecked()
    await expect.poll(() => agenda.evaluate(el => el.scrollTop)).toBe(scroll)
    await page.keyboard.press('Alt+ArrowRight')
    await page.keyboard.press('Alt+ArrowRight')
    await page.keyboard.press('Alt+ArrowRight')
    await expect(projectFilter).toHaveValue(ids.a)
    await page.keyboard.press('Alt+ArrowLeft')
    await page.getByRole('button', { name: '项目操作' }).click()
    await page.getByRole('button', { name: '在日历中查看' }).click()
    await expect(projectFilter).toHaveValue(ids.a)
    await page.keyboard.press('Alt+ArrowLeft')
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await open('客户乙')
    await expect(projectFilter).toHaveValue(ids.b)
    await expect(page.getByRole('button', { name: /未排期/ }).first()).toBeVisible()
    await expect(page.locator('.calendar-entry-open:focus')).toContainText('未排期核对')
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await open('客户丙')
    await expect(projectFilter).toHaveValue(ids.c)
    await expect(entry(ids.done)).toBeFocused()
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await open('客户丁')
    await expect(projectFilter).toHaveValue(ids.d)
    await expect(page.locator('.calendar-day.selected')).toBeFocused()
    await expect(page.locator('.calendar-entry[data-event-id]')).toHaveCount(0)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
