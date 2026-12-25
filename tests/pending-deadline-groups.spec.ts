import { setStatus, setGroup } from './header-controls'
import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localDateInput } from '../src/shared/model'
import { formatDate } from '../src/renderer/src/date-format'
import { offsetDay } from '../src/renderer/src/calendar'

test('待处理按资料截止日分组并在重启后恢复', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-deadline-groups-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const attachment = path.join(root, '完成资料.pdf')
  fs.writeFileSync(attachment, 'test')
  const launch = () => _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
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
    const today = localDateInput(), past = offsetDay(today, -1), future = offsetDay(today, 1)
    const completedItem = await page.evaluate(async ({ today, past, future }) => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '分组项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      for (const [name, deadline] of [['无截止', ''], ['未来', future], ['今天', today], ['逾期', past], ['同日', future]]) {
        const eventId = await api.createLibraryEvent({ projectId, name, date: '2020-01-01', deadline })
        await api.saveItem({ eventId, name: name + '文件', note: '' })
      }
      const eventId = await api.createLibraryEvent({ projectId, name: '完成', deadline: past })
      await api.saveItem({ eventId, name: '完成文件', note: '' })
      return (await api.snapshot()).projects[0].events.find(event => event.id === eventId)!.items[0].id
    }, { today, past, future })
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, attachment)
    await page.evaluate(async id => {
      const api = window.workpack
      await api.importAttachments(id)
      const item = (await api.snapshot()).projects[0].events.flatMap(event => event.items).find(item => item.id === id)!
      await api.setDocumentTaskDone({ id: item.tasks[0].id, done: true })
    }, completedItem)
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: /待处理/ }).click()
    await setGroup(page, 'deadline')
    await expect(page.locator('.pending-group-by')).toHaveValue('deadline')
    const heads = page.locator('.pending-group-head')
    await expect(heads).toHaveCount(4)
    await expect(heads.nth(0)).toContainText(formatDate(past, today))
    await expect(heads.nth(0)).toContainText('已逾期')
    await expect(heads.nth(1)).toContainText('今天到期')
    await expect(heads.nth(2)).toContainText(formatDate(future, today))
    await expect(heads.nth(2)).toContainText('2 项')
    await expect(heads.nth(3)).toContainText('未设截止')
    await setStatus(page, '已完成')
    await expect(heads).toHaveCount(1)
    await expect(heads.first()).toContainText(formatDate(past, today))
    await expect(heads.first()).not.toContainText('已逾期')
    await setStatus(page, '未完成')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await page.locator('.pending-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      const heading = (await page.locator('.pending-page .page-heading').boundingBox())!
      const group = (await page.locator('.pending-group-by').boundingBox())!
      const more = (await page.locator('.pending-more').boundingBox())!
      const search = (await page.locator('.pending-filters .filter-search').boundingBox())!
      expect(group.y).toBeGreaterThanOrEqual(heading.y + heading.height)
      expect(search.x).toBeCloseTo(heading.x)
      expect(group.x - search.x - search.width).toBeCloseTo(8, 0)
      expect(more.x - group.x - group.width).toBeCloseTo(8, 0)
      expect(more.y).toBeCloseTo(group.y, 0)
      expect(search.y).toBeCloseTo(group.y, 0)
      await page.screenshot({ path: info.outputPath('deadline-groups-' + width + '.png'), scale: 'css' })
    }
    const search = page.getByRole('searchbox', { name: '搜索待处理' })
    await search.fill('未来文件')
    await expect(page.locator('.pending-row')).toHaveCount(1)
    await expect.poll(() => page.evaluate(async () => (await window.workpack.snapshot()).pendingView))
      .toMatchObject({ groupBy: 'deadline', filter: { keyword: '未来文件' } })
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    const navAfter = page.getByRole('navigation', { name: '主导航' })
    await navAfter.getByRole('button', { name: /待处理/ }).click()
    await expect(page.locator('.pending-group-by')).toHaveValue('deadline')
    await expect(page.getByRole('searchbox', { name: '搜索待处理' })).toHaveValue('未来文件')
    await navAfter.getByRole('button', { name: '工作台' }).click()
    await page.locator('.overview-row').filter({ hasText: '待准备文件' }).click()
    await expect(page.locator('.pending-group-by')).toHaveValue('deadline')
    await page.getByRole('button', { name: '取消筛选 待准备文件' }).click()
    await expect(page.getByRole('searchbox', { name: '搜索待处理' })).toHaveValue('未来文件')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
