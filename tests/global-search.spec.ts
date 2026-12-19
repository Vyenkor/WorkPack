import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('全局搜索区分同名事项，支持键盘、输入法及外部关闭', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-global-search-'))
  const projects = path.join(root, 'projects')
  const source = path.join(root, '验收附件.pdf')
  fs.mkdirSync(projects)
  fs.writeFileSync(source, 'attachment')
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
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    await page.evaluate(async () => {
      const api = window.workpack
      for (const name of ['陶瓷项目', '装配项目']) {
        const projectId = await api.saveProject({ name, customer: name + '客户', owner: '负责人', contact: '', note: '' })
        const eventId = await api.createLibraryEvent({ projectId, name: '设备验收' })
        await api.saveItem({ eventId, name: '验收资料', note: '' })
        const item = (await api.snapshot()).projects.find(p => p.id === projectId)!.events[0].items[0]
        await api.saveDocumentTask({ itemId: item.id, name: '客户签字' })
        await api.importAttachments(item.id)
      }
    })
    await page.reload()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1280)
    const input = page.getByRole('combobox', { name: '搜索项目或任意内容' })
    const options = page.getByRole('listbox', { name: '搜索结果' }).getByRole('option')
    await page.keyboard.press('Control+k')
    await expect(input).toBeFocused()
    await input.fill('设备验收')
    await expect(options).toHaveCount(2)
    await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
    await expect(options.nth(1)).toContainText('装配项目')
    await page.screenshot({ path: info.outputPath('global-search.png') })
    await input.dispatchEvent('compositionstart')
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await expect(page.locator('.event-drawer')).toHaveCount(0)
    await input.dispatchEvent('compositionend')
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(page.locator('.project-detail h1')).toHaveText('装配项目')
    await expect(page.locator('.event-drawer h2').first()).toHaveText('设备验收')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+k')
    await input.fill('陶瓷项目')
    await page.keyboard.press('Enter')
    await expect(page.locator('.project-detail h1')).toHaveText('陶瓷项目')
    await page.keyboard.press('Control+k')
    await input.fill('客户签字')
    await expect(options).toHaveCount(2)
    await expect(options.first()).toContainText('验收资料')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox', { name: '搜索结果' })).toHaveCount(0)
    await input.fill('验收附件.pdf')
    await expect(options).toHaveCount(2)
    await options.first().click()
    await expect(page.locator('.event-drawer h2').first()).toHaveText('设备验收')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+k')
    await input.fill('不存在的资料')
    await expect(page.getByText('没有匹配结果')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByText('没有找到匹配的项目或文件')).toBeVisible()
    await input.fill('验收')
    await expect(options.first()).toBeVisible()
    await page.locator('main.view').click({ position: { x: 15, y: 15 } })
    await expect(page.getByRole('listbox', { name: '搜索结果' })).toHaveCount(0)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await page.keyboard.press('Control+k')
    await input.fill('设备验收')
    const bounds = (await page.locator('.search-results').boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(1050)
  } finally {
    await app.close()
    if (path.basename(root).startsWith('workpack-global-search-')) fs.rmSync(root, { recursive: true, force: true })
  }
})
