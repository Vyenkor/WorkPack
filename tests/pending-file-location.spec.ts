import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('待处理定位同名文件项，工作台分类定位具体待办和失效附件', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-locate-pending-'))
  const projects = path.join(root, 'projects')
  const source = path.join(root, '附件.docx')
  fs.mkdirSync(projects)
  fs.writeFileSync(source, 'data')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog, BrowserWindow }, files) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1050, 700)
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () =>
        ({ canceled: false, filePaths: [files.shift()] }) })
    }, [projects, source])
    const result = await page.evaluate(async () => {
      const api = window.workpack
      await api.chooseStorageLocation('project')
      const projectId = await api.saveProject({ name: '安装交付', customer: '培训中心', owner: '张工', contact: '', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '验收资料' })
      for (let i = 0; i < 20; i++) {
        await api.saveItem({ eventId, name: i === 0 || i === 17 ? '签收表' : '附件 ' + i, note: '第 ' + (i + 1) + ' 份' })
      }
      const selected = (await api.snapshot()).projects[0].events[0].items.find(row => row.note === '第 18 份')!
      await api.saveDocumentTask({ itemId: selected.id, name: '复核页码' })
      await api.importAttachments(selected.id)
      const project = (await api.snapshot()).projects[0]
      return { project, item: project.events[0].items.find(item => item.id === selected.id)! }
    })
    const file = result.item.attachments[0]
    const stored = path.join(result.project.folder, file.path)
    expect(path.relative(projects, stored).startsWith('..')).toBe(false)
    fs.unlinkSync(stored)
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '待处理' }).click()
    const search = page.getByRole('searchbox', { name: '搜索待处理' })
    await search.fill('签收表')
    await expect(page.locator('.pending-row')).toHaveCount(2)
    const row = page.locator(`.pending-row[data-flip-key="${result.item.id}"]`)
    await row.focus()
    await page.keyboard.press('Enter')
    const card = page.getByTestId('item-' + result.item.id)
    await expect(card.locator('.document-fold')).toBeFocused()
    await expect(card.locator('.document-fold')).toBeInViewport({ ratio: 1 })
    await expect(card).toContainText('第 18 份')
    await page.keyboard.press('Escape')
    await expect(row).toBeFocused()
    await expect(search).toHaveValue('签收表')
    const task = result.item.tasks.find(row => row.name === '复核页码')!
    for (const [label, key] of [['待复核页码', 'task:' + task.id], ['附件失效', 'attachment:' + file.id]]) {
      await nav.getByRole('button', { name: '工作台' }).click()
      await page.locator('.overview-row').filter({ hasText: label }).click()
      await row.click()
      const target = card.locator(`[data-search-key="${key}"]`)
      const focused = key.startsWith('task:') ? target.getByRole('checkbox') : target
      await expect(focused).toBeFocused()
      await expect(focused).toBeInViewport({ ratio: 1 })
      if (label === '待复核页码') await page.screenshot({ path: info.outputPath('pending-target-1050.png'), scale: 'css' })
      await page.keyboard.press('Escape')
      await expect(row).toBeFocused()
      await expect(page.getByRole('button', { name: '取消筛选 ' + label })).toBeVisible()
    }
    await nav.getByRole('button', { name: '工作台' }).click()
    await page.locator('.overview-row').filter({ hasText: '待复核页码' }).click()
    await row.press('Enter')
    const checkbox = card.getByRole('checkbox', { name: '复核页码' })
    await expect(checkbox).toBeFocused()
    await page.keyboard.press('Space')
    await expect(checkbox).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(row).toHaveCount(0)
    await expect(page.locator('.pending-table')).toBeFocused()
  } finally {
    await app.close()
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
