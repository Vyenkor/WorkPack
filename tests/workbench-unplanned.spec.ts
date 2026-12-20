import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('工作台未排期入口跳转、返回及完成状态', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-unplanned-'))
  const projects = path.join(root, 'projects'), file = path.join(root, '记录.pdf')
  fs.mkdirSync(projects)
  fs.writeFileSync(file, 'test')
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
    await app.evaluate(({ dialog }, source) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [source] }) })
    }, file)
    const data = await page.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '设备项目', customer: '客户', contact: '', owner: '李工', note: '' })
      const items: string[] = []
      for (let i = 0; i < 3; i++) {
        const eventId = await api.createLibraryEvent({ projectId, name: '未排期事项 ' + i, urgency: i === 2 ? 'urgent' : 'normal' })
        await api.saveItem({ eventId, name: '资料 ' + i, note: '' })
        const event = (await api.snapshot()).projects.find(p => p.id === projectId)!.events.find(e => e.id === eventId)!
        items.push(event.items[0].id)
      }
      return { projectId, items }
    })
    await page.reload()
    const unplanned = page.getByRole('region', { name: '未排期安排' })
    const dated = page.getByRole('region', { name: '近期安排' })
    await expect(unplanned).toContainText('3 项未完成')
    await expect(unplanned.locator('.home-unplanned-preview')).toHaveCount(2)
    await expect(dated).toHaveCount(0)
    const urgent = unplanned.getByRole('button', { name: /未排期事项 2/ })
    await urgent.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('#event-drawer-title')).toHaveText('未排期事项 2')
    await page.keyboard.press('Escape')
    await expect(urgent).toBeFocused()
    const link = unplanned.getByRole('button', { name: /未排期 3 项未完成/ })
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('只看未完成')).toBeChecked()
    await expect(page.getByRole('button', { name: /未排期 3/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.calendar-entry')).toHaveCount(3)
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(unplanned).toBeVisible()
    await page.evaluate(async projectId => {
      const d = new Date()
      const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
      await window.workpack.createLibraryEvent({ projectId, name: '今日验收', date: today, deadline: today })
    }, data.projectId)
    await page.reload()
    await expect(dated).toContainText('1 项未完成')
    await expect(unplanned).toContainText('3 项未完成')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await unplanned.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.mouse.move(1, 1)
      await page.screenshot({ path: info.outputPath(`workbench-unplanned-${width}.png`), scale: 'css' })
    }
    await dated.locator('.home-agenda-date').click()
    await expect(page.getByLabel('只看未完成')).toBeChecked()
    await expect(page.locator('.calendar-entry')).toHaveCount(1)
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(unplanned).toBeVisible()
    await page.evaluate(async ids => {
      const api = window.workpack
      for (const id of ids) {
        await api.importAttachments(id)
        const item = (await api.snapshot()).projects.flatMap(p => p.events).flatMap(e => e.items).find(i => i.id === id)!
        await api.setDocumentTaskDone({ id: item.tasks[0].id, done: true })
      }
    }, data.items)
    await page.reload()
    await expect(unplanned).toHaveCount(0)
    await expect(dated).toBeVisible()
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
