import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('附件部分失效时各进度入口显示数量，恢复后消失', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-health-'))
  const files = ['签收单.pdf', '签收附件.pdf'].map(name => path.join(root, name))
  files.forEach(file => fs.writeFileSync(file, path.basename(file)))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, paths) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: paths }) })
    }, files)
    const data = await page.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '附件检查项目', customer: '客户', contact: '', owner: '负责人', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '签收事项' })
      await api.saveItem({ eventId, name: '签收文件', note: '' })
      const item = (await api.snapshot()).projects.find(p => p.id === projectId)!.events.find(e => e.id === eventId)!.items[0]
      await api.importAttachments(item.id)
      await api.setDocumentTaskDone({ id: item.tasks[0].id, done: true })
      const project = (await api.snapshot()).projects.find(p => p.id === projectId)!
      return { folder: project.folder, attachment: project.events.find(e => e.id === eventId)!.items[0].attachments[1].path }
    })
    const original = path.resolve(data.folder, data.attachment)
    const relative = path.relative(root, original)
    expect(relative && !relative.startsWith('..') && !path.isAbsolute(relative)).toBeTruthy()
    const moved = path.join(root, '暂移附件.pdf')
    fs.renameSync(original, moved)
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    const warning = '附件失效 1 份'
    for (const width of [1050, 1280, 1600]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size, 700), width)
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await nav.getByRole('button', { name: '工作台' }).click()
      const home = page.locator('.home-project').filter({ hasText: '附件检查项目' })
      await expect(home).toContainText('100%')
      await expect(home).toContainText(warning)
      await expect(home.locator('.progress-ring.complete')).toHaveCount(0)
      await expect(home).not.toContainText('待办已完成')
      await nav.getByRole('button', { name: '项目', exact: true }).click()
      const row = page.locator('.project-card-main').filter({ hasText: '附件检查项目' })
      await expect(row).toContainText('100%')
      await expect(row).toContainText(warning)
      await row.click()
      await expect(page.locator('.project-overview-grid')).toContainText(warning)
      const event = page.locator('.event-card').filter({ hasText: '签收事项' })
      await expect(event).toContainText(warning)
      await expect(event).toContainText('未完成')
      await event.click()
      const drawer = page.locator('.event-drawer')
      await expect(drawer.locator('.event-progress-large')).toContainText('100%')
      await expect(drawer.locator('.event-progress-large')).toContainText(warning)
      await page.screenshot({ path: info.outputPath(`attachment-health-${width}.png`), scale: 'css' })
      await page.keyboard.press('Escape')
    }
    fs.renameSync(moved, original)
    await page.reload()
    await expect(page.locator('.home-project')).toContainText('100%')
    await expect(page.locator('.home-project .progress-ring.complete')).toHaveText('100%')
    await expect(page.locator('.home-project-done')).toHaveText('待办已完成')
    await expect(page.locator('.attachment-health')).toHaveCount(0)
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main').filter({ hasText: '附件检查项目' }).click()
    await expect(page.locator('.attachment-health')).toHaveCount(0)
    await expect(page.locator('.event-card')).toContainText('已完成')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
