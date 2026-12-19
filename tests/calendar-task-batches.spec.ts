import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('日历分批查看长清单，在原位置勾选、添加和搜索末尾待办', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-calendar-tasks-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: root } })
  try {
    const page = await app.firstWindow()
    await page.evaluate(async () => {
      const api = window.workpack
      const d = new Date()
      const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
      const projectId = await api.saveProject({ name: '交付', customer: '客户', owner: '陈工', contact: '', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '现场验收', deadline: today })
      await api.saveItem({ eventId, name: '清点表', note: '' })
      const itemId = (await api.snapshot()).projects[0].events[0].items[0].id
      for (let i = 1; i <= 1000; i++) await api.saveDocumentTask({ itemId, name: '核对设备 ' + i })
    })
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '日历' }).click()
    const agenda = page.getByRole('complementary', { name: '日历清单' })
    const tasks = agenda.getByRole('group', { name: '清点表' }).getByRole('checkbox')
    await expect(tasks).toHaveCount(12)
    await expect(tasks.first()).toBeDisabled()
    const more = agenda.getByRole('button', { name: /显示更多待办/ })
    await expect(more).toContainText('989')
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(tasks).toHaveCount(24)
    await expect(tasks.nth(12)).toBeFocused()
    await expect(tasks.nth(12)).toBeInViewport()
    await page.keyboard.press('Space')
    await expect(tasks.nth(12)).toBeChecked()
    await expect(tasks.nth(12)).toBeEnabled()
    await page.getByRole('button', { name: '周视图' }).click()
    await expect(tasks).toHaveCount(24)
    await nav.getByRole('button', { name: '工作台' }).click()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(tasks).toHaveCount(24)
    await expect(tasks.nth(12)).toBeChecked()
    const add = agenda.getByRole('button', { name: /添加待办：清点表/ })
    await add.click()
    const dialog = page.getByRole('dialog', { name: '添加待办' })
    await dialog.getByLabel('待办名称').fill('交接签字')
    await dialog.getByRole('button', { name: '添加', exact: true }).click()
    await expect(add).toBeFocused()
    await expect(tasks.nth(1)).toHaveAccessibleName('清点表 · 交接签字')
    await expect(tasks).toHaveCount(24)
    await page.getByRole('button', { name: '列表视图' }).click()
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    await search.fill('设备 １０００')
    await expect(tasks).toHaveCount(12)
    await expect(tasks.nth(1)).toHaveAccessibleName('清点表 · 核对设备 1000')
    await expect(agenda.locator('.calendar-match-detail').first()).toHaveText('待办 · 核对设备 1000')
    await tasks.nth(1).check()
    await expect(tasks.nth(1)).toBeChecked()
    await expect(tasks.nth(1)).toBeEnabled()
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await agenda.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('calendar-tasks-' + width + '.png'), scale: 'css' })
    }
    const saved = (await page.evaluate(() => window.workpack.snapshot())).projects[0].events[0].items[0].tasks
    expect(saved).toHaveLength(1002)
    expect(saved[12]).toMatchObject({ name: '核对设备 12', done: true })
    expect(saved[1000]).toMatchObject({ name: '核对设备 1000', done: true })
    expect(saved[1001]).toMatchObject({ name: '交接签字', done: false })
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
