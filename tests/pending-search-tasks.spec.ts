import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('待处理搜索定位本文件的待办和附件并保留筛选', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-pending-search-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const source = (name: string) => {
    const file = path.join(root, name)
    fs.writeFileSync(file, 'test')
    return file
  }
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    const choose = (file: string) => app.evaluate(({ dialog }, selected) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [selected] }) })
    }, file)
    await choose(projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const ids = await page.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '项目甲', customer: '客户甲', contact: '', owner: '负责人', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '交付事项', date: '2020-01-01', deadline: '2020-01-01', owner: '经办人' })
      await api.saveItem({ eventId, name: '第一文件项', note: '' })
      await api.saveItem({ eventId, name: '第二文件项', note: '' })
      const items = (await api.snapshot()).projects.find(p => p.id === projectId)!.events.find(e => e.id === eventId)!.items
      const first = items.find(i => i.name === '第一文件项')!
      const second = items.find(i => i.name === '第二文件项')!
      await api.saveDocumentTask({ itemId: first.id, name: '签字复核' })
      await api.saveDocumentTask({ itemId: second.id, name: '盖章审核' })
      return { first: first.id, second: second.id }
    })
    await choose(source('客户报告.pdf'))
    await page.evaluate(id => window.workpack.importAttachments(id), ids.first)
    await choose(source('合同附件.pdf'))
    await page.evaluate(id => window.workpack.importAttachments(id), ids.second)
    await page.reload()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: /待处理/ }).click()
    const search = page.getByRole('searchbox', { name: '搜索待处理' })
    await page.getByLabel('资料截止').selectOption('overdue')
    await search.fill('项目甲 交付 签字')
    await expect(page.locator('.pending-file')).toHaveText(['第一文件项'])
    await page.screenshot({ path: info.outputPath('pending-search-1050.png'), scale: 'css' })
    await page.locator('.pending-row').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.event-drawer [data-search-key^="task:"] input:focus')).toBeVisible()
    await expect(page.locator('.event-drawer .document-task:focus-within')).toContainText('签字复核')
    await page.keyboard.press('Escape')
    await expect(page.locator('.pending-row')).toBeFocused()
    await expect(search).toHaveValue('项目甲 交付 签字')
    await expect(page.getByLabel('资料截止')).toHaveValue('overdue')
    await search.fill('项目甲 签字 客户报告')
    await expect(page.locator('.pending-file')).toHaveText(['第一文件项'])
    await search.fill('项目甲 签字 合同附件')
    await expect(page.locator('.pending-row')).toHaveCount(0)
    await search.fill('交付　合同附件 ＰＤＦ')
    await expect(page.locator('.pending-file')).toHaveText(['第二文件项'])
    await page.locator('.pending-row').click()
    await expect(page.locator('.event-drawer [data-search-key^="attachment:"]:focus')).toContainText('合同附件.pdf')
    await page.keyboard.press('Escape')
    await search.fill('签字 盖章')
    await expect(page.locator('.pending-row')).toHaveCount(0)
    await search.fill('客户报告')
    await expect(page.locator('.pending-file')).toHaveText(['第一文件项'])
    await page.getByRole('button', { name: '不分组' }).click()
    await expect(page.locator('.pending-file')).toHaveText(['第一文件项'])
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '工作台' }).click()
    await page.locator('.overview-row').filter({ hasText: '待签字复核' }).click()
    await search.fill('盖章')
    await expect(page.locator('.pending-row')).toHaveCount(0)
    await search.fill('签字')
    await expect(page.locator('.pending-file')).toHaveText(['第一文件项'])
    await page.getByRole('button', { name: '取消筛选 待签字复核' }).click()
    await expect(search).toHaveValue('客户报告')
    await expect(page.getByRole('button', { name: '不分组' })).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
