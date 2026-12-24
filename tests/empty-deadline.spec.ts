import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localDateInput } from '../src/shared/model'
import { offsetDay } from '../src/renderer/src/calendar'

test('过期且没有文件项的事项从日历继续添加文件', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-empty-deadline-'))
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
    const today = localDateInput(), yesterday = offsetDay(today, -1)
    const ids = await page.evaluate(async day => {
      const api = window.workpack
      const project = await api.saveProject({ name: '逾期项目', customer: '客户', owner: '负责人', contact: '', note: '', targetDate: day })
      const event = await api.createLibraryEvent({ projectId: project, name: '逾期事项', deadline: day })
      return { project, event }
    }, yesterday)
    await page.reload()
    await expect(page.locator('.home-project-name')).toHaveText('逾期项目')
    await expect(page.locator('.home-deadline')).toHaveCount(0)
    await expect(page.locator('.overview-overdue')).toHaveCount(0)
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '日历' }).click()
    await page.locator('.calendar-day.selected').focus()
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', yesterday)
    const agenda = page.getByRole('complementary', { name: '日历清单' })
    const entry = agenda.locator(`.calendar-entry[data-event-id="${ids.event}"]`)
    const project = agenda.locator(`.calendar-entry[data-entry-id="${ids.project}"]`)
    await expect(entry).toContainText('已过截止日，尚未添加文件项')
    await expect(entry).not.toContainText('已逾期')
    const kind = page.getByLabel('日期类型', { exact: true })
    await expect(project).toHaveCount(0)
    await kind.selectOption('target')
    await expect(project).toBeVisible()
    await expect(project).not.toContainText('已逾期')
    await kind.selectOption('all')
    await page.getByLabel('只看未完成').check()
    await expect(entry).toContainText('已过截止日，尚未添加文件项')
    await page.screenshot({ path: info.outputPath('empty-deadline.png'), scale: 'css' })
    const add = entry.getByRole('button', { name: '添加文件项：逾期事项' })
    await add.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '添加文件项' })
    await dialog.getByLabel('文件名称').fill('验收文件')
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(entry.getByRole('button', { name: /定位文件项.*验收文件/ })).toBeFocused()
    await expect(entry).toContainText('已逾期')
    await expect(project).toHaveCount(0)
    await expect(entry).not.toContainText('尚未添加文件项')
    await kind.selectOption('target')
    await expect(project).toContainText('已逾期')
    const saved = await page.evaluate(() => window.workpack.snapshot())
    expect(saved.projects[0].events[0].items).toHaveLength(1)
    await nav.getByRole('button', { name: '工作台' }).click()
    await expect(page.getByRole('button', { name: '已逾期 1 份' })).toBeVisible()
    await expect(page.locator('.home-deadline')).toContainText('逾期事项')
    await expect(page.locator('.home-deadline')).toContainText('已逾期')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
