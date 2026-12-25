import { header, chooseColumn, setStatus, setGroup } from './header-controls'
import { answerConfirmation } from './action-confirmation'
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
    await page.locator('.pending-row').last().scrollIntoViewIfNeeded()
    const head = page.locator('.pending-group-head')
    await expect(head).toBeInViewport({ ratio: 1 })
    const top = (await head.boundingBox())!.y
    await page.locator('main.view').evaluate(el => { el.scrollTop -= 120 })
    await expect(head).toBeInViewport({ ratio: 1 })
    expect((await head.boundingBox())!.y).toBeCloseTo(top, 0)
    await setGroup(page, 'deadline')
    await expect(page.locator('.pending-group-head').filter({ hasText: '未设截止' }).getByRole('button')).toHaveCount(0)
    await chooseColumn(page, '项目', '范围项目')
    await page.getByRole('searchbox', { name: '搜索待处理' }).fill('签收')
    await nav.getByRole('button', { name: '工作台' }).click()
    await page.getByRole('button', { name: /已逾期 \d+ 份/ }).click()
    const exit = page.getByRole('button', { name: '取消筛选 已逾期' })
    await expect(exit).toBeVisible()
    await chooseColumn(page, '项目', '范围项目')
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

test('同一事项已完成和未完成文件分开定位，保留原序号并可展开同日其他清单', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-pending-day-filter-'))
  const attachment = path.join(root, '验收回执.docx')
  fs.writeFileSync(attachment, '回执')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, attachment)
    const current = new Date(2029, 5, 15, 10)
    await page.clock.install({ time: current })
    const day = localDateInput(current)
    await page.evaluate(async deadline => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '资料交付', customer: '客户', owner: '负责人', note: '', contact: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '验收交付', deadline })
      await api.saveItem({ eventId, name: '待移交清单', note: '' })
      await api.saveItem({ eventId, name: '已签回执', note: '' })
      const item = (await api.snapshot()).projects[0].events[0].items.find(item => item.name === '已签回执')!
      await api.importAttachments(item.id)
      await api.setDocumentTaskDone({ id: item.tasks[0].id, done: true })
      const other = await api.createLibraryEvent({ projectId, name: '安装资料', deadline })
      await api.saveItem({ eventId: other, name: '安装记录', note: '' })
    }, day)
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: /待处理/ }).click()
    await setStatus(page, '已完成')
    await setGroup(page, 'deadline')
    const group = page.getByRole('button', { name: '在日历查看资料截止：' + day })
    await group.click()
    const agenda = page.getByRole('complementary', { name: '日历清单' })
    const files = agenda.locator('.calendar-file-name')
    await expect(files).toHaveCount(1)
    await expect(agenda.getByRole('button', { name: '定位文件项 2：已签回执' })).toBeVisible()
    await expect(agenda).not.toContainText('安装资料')
    await expect(page.getByLabel('只看未完成')).not.toBeChecked()
    current.setDate(current.getDate() + 1)
    await page.clock.setSystemTime(current)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', day)
    await page.getByRole('button', { name: '周视图' }).click()
    await expect(files).toHaveCount(1)
    await page.screenshot({ path: info.outputPath('pending-calendar-done.png'), scale: 'css' })
    const all = agenda.getByRole('button', { name: '查看同日截止' })
    await all.focus()
    await page.keyboard.press('Enter')
    await expect(agenda.locator('.calendar-agenda-list')).toBeFocused()
    await expect(files).toHaveCount(3)
    await expect(agenda).toContainText('安装资料')
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(group).toBeFocused()
    await group.click()
    await expect(files).toHaveCount(1)
    await page.getByRole('searchbox', { name: '搜索日历' }).fill('安装')
    await expect(all).toHaveCount(0)
    await expect(files).toHaveText('安装记录')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

for (const withEvent of [false, true]) test(`普通待处理返回时清除已删除的${withEvent ? '项目和事项' : '项目'}条件，保留其余筛选`, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-pending-deleted-filter-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await page.evaluate(async () => {
      const api = window.workpack
      for (const name of ['待删项目', '保留项目']) {
        const projectId = await api.saveProject({ name, customer: '甲方', owner: '小张', note: '', contact: '' })
        const eventId = await api.createLibraryEvent({ projectId, name: name + '验收', deadline: '2030-08-02' })
        await api.saveItem({ eventId, name: name + '资料', note: '' })
      }
    })
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '待处理' }).click()
    const project = header(page, '项目')
    const event = header(page, '事项')
    await chooseColumn(page, '更多筛选', '待删项目')
    if (withEvent) await chooseColumn(page, '事项', '待删项目验收')
    await page.getByRole('searchbox', { name: '搜索待处理' }).fill('资料')
    await setGroup(page, 'deadline')
    await page.getByRole('button', { name: '在日历查看资料截止：2030-08-02' }).click()
    await expect(page.getByLabel('日历项目')).toBeVisible()
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await page.getByRole('button', { name: /待删项目/ }).first().click()
    await page.getByRole('button', { name: '项目操作' }).click()
    await page.getByRole('button', { name: '删除项目', exact: true }).click()
    await answerConfirmation(page)
    await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(page.getByLabel('日历项目')).toBeVisible()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(project).toHaveText('项目')
    await expect(event).toHaveText('事项')
    await expect(page.getByRole('searchbox', { name: '搜索待处理' })).toHaveValue('资料')
    await expect(page.getByText('保留项目资料', { exact: true })).toBeVisible()
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
