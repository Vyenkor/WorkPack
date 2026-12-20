import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('日历搜索从清单顶部显示结果，历史返回恢复该次滚动', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-search-scroll-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    const { day, project } = await page.evaluate(async () => {
      const api = window.workpack
      await api.chooseStorageLocation('project')
      const date = new Date()
      date.setDate(date.getDate() + 2)
      const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
      const project = await api.saveProject({ name: '测试项目', customer: '客户', owner: '经办人', contact: '', note: '' })
      for (let i = 0; i < 60; i++) await api.createLibraryEvent({ projectId: project, name: 'Event ' + i, date: day })
      return { day, project }
    })
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '日历' }).click()
    await page.getByLabel('日历项目').selectOption(project)
    await page.getByLabel('只看未完成').check()
    await page.getByRole('button', { name: '下一日程' }).click()
    const selected = page.locator('.calendar-day.selected')
    await expect(selected).toHaveAttribute('data-date', day)
    const list = page.locator('.calendar-agenda-list')
    const more = list.getByRole('button', { name: /^显示更多（剩余/ })
    await expect(list.locator('.calendar-entry')).toHaveCount(20)
    await expect(more).toContainText('剩余 40 项')
    await more.click()
    await expect(list.locator('.calendar-entry')).toHaveCount(40)
    await expect(list.locator('.calendar-entry-open').nth(20)).toBeFocused()
    await more.click()
    await expect(list.locator('.calendar-entry-open').nth(40)).toBeFocused()
    await expect(more).toHaveCount(0)
    await expect(list.locator('.calendar-entry')).toHaveCount(60)
    await list.evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(1000)
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    await search.focus()
    await search.pressSequentially('Event 1')
    await expect(search).toBeFocused()
    await expect(list.locator('.calendar-entry')).toHaveCount(15)
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(0)
    await expect(selected).toHaveAttribute('data-date', day)
    await expect(page.getByLabel('日历项目')).toHaveValue(project)
    await expect(page.getByLabel('只看未完成')).toBeChecked()

    await list.evaluate(el => { el.scrollTop = 500 })
    const position = await list.evaluate(el => el.scrollTop)
    expect(position).toBeGreaterThan(0)
    await nav.getByRole('button', { name: '项目' }).click()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(search).toHaveValue('Event 1')
    await expect(selected).toHaveAttribute('data-date', day)
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeCloseTo(position, 0)

    await page.getByRole('button', { name: '清除搜索' }).click()
    await expect(search).toBeFocused()
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(0)
    await expect(list.locator('.calendar-entry')).toHaveCount(60)
    await expect(selected).toHaveAttribute('data-date', day)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
