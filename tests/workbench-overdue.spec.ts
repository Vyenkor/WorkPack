import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('工作台逾期文件跳转保留普通待处理筛选与历史', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-overdue-'))
  const projects = path.join(root, 'projects'), file = path.join(root, '附件.pdf')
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
      const d = new Date(); d.setDate(d.getDate() - 1)
      const yesterday = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
      const projectId = await api.saveProject({ name: '设备项目', customer: '客户', contact: '', owner: '李工', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '逾期验收', deadline: yesterday })
      for (const name of ['缺失文件', '已完成文件', '失效附件']) await api.saveItem({ eventId, name, note: '' })
      const items = (await api.snapshot()).projects.find(p => p.id === projectId)!.events.find(e => e.id === eventId)!.items
      for (const item of items.slice(1)) {
        await api.importAttachments(item.id)
        await api.setDocumentTaskDone({ id: item.tasks[0].id, done: true })
      }
      const future = await api.createLibraryEvent({ projectId, name: '无截止事项', date: yesterday })
      await api.saveItem({ eventId: future, name: '无截止文件', note: '' })
      const project = (await api.snapshot()).projects.find(p => p.id === projectId)!
      const invalid = project.events.find(e => e.id === eventId)!.items[2].attachments[0]
      return { folder: project.folder, invalidPath: invalid.path }
    })
    const target = path.resolve(data.folder, data.invalidPath)
    const relative = path.relative(projects, target)
    expect(relative && !relative.startsWith('..') && !path.isAbsolute(relative)).toBeTruthy()
    fs.unlinkSync(target)
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '待处理' }).click()
    const search = page.getByRole('searchbox', { name: '搜索待处理' })
    await search.fill('原有搜索')
    await page.getByLabel('资料截止', { exact: true }).selectOption('unset')
    await expect.poll(() => page.evaluate(async () => (await window.workpack.snapshot()).pendingView.filter.keyword)).toBe('原有搜索')
    await nav.getByRole('button', { name: '工作台' }).click()
    const link = page.getByRole('button', { name: '已逾期 2 份' })
    await expect(link).toBeVisible()
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await page.mouse.move(1, 1)
      await page.screenshot({ path: info.outputPath(`home-overdue-${width}.png`), scale: 'css' })
    }
    await link.focus()
    await page.keyboard.press('Enter')
    const exit = page.getByRole('button', { name: '取消筛选 已逾期' })
    await expect(exit).toBeVisible()
    const deadline = page.getByLabel('资料截止', { exact: true })
    await expect(deadline).toBeDisabled()
    await expect(deadline).toHaveValue('overdue')
    await expect(search).toHaveValue('')
    await expect(page.locator('.pending-row')).toHaveCount(2)
    await expect(page.locator('.pending-row').filter({ hasText: '失效附件' })).toBeVisible()
    await search.fill('失效附件')
    await expect(page.locator('.pending-row')).toHaveCount(1)
    await nav.getByRole('button', { name: '文件库' }).click()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(exit).toBeVisible()
    await expect(search).toHaveValue('失效附件')
    await page.keyboard.press('Alt+ArrowRight')
    await page.keyboard.press('Alt+ArrowLeft')
    await exit.click()
    await expect(deadline).toBeEnabled()
    await expect(search).toHaveValue('原有搜索')
    await expect(page.getByLabel('资料截止', { exact: true })).toHaveValue('unset')
    await expect.poll(() => page.evaluate(async () => (await window.workpack.snapshot()).pendingView.filter.keyword)).toBe('原有搜索')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
