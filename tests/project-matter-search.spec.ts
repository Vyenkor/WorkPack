import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('项目事项搜索组合排序，定位和新建解除隐藏', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-matter-search-'))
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
    await page.evaluate(async () => {
      const api = window.workpack
      for (const name of ['陶瓷项目', '装配项目']) {
        const projectId = await api.saveProject({ name, customer: '客户', owner: '负责人', contact: '', note: '' })
        const first = await api.createLibraryEvent({ projectId, name: '设备验收', owner: '张三', deadline: '2030-01-01' })
        await api.createLibraryEvent({ projectId, name: '现场交付', owner: '李四', deadline: '2029-01-01' })
        await api.saveItem({ eventId: first, name: '签收单', note: '' })
        const item = (await api.snapshot()).projects.find(p => p.id === projectId)!.events.find(e => e.id === first)!.items[0]
        await api.saveDocumentTask({ itemId: item.id, name: '客户签字' })
      }
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main').filter({ hasText: '陶瓷项目' }).click()
    const search = page.getByRole('searchbox', { name: '搜索项目事项' })
    const cards = page.locator('.event-card')
    await expect(cards).toHaveCount(2)
    await page.getByRole('combobox', { name: '事项排序' }).selectOption('date')
    await expect(cards.first()).toContainText('现场交付')
    for (const query of ['张三', '签收单', '客户签字', '设备 张三']) {
      await search.fill(query)
      await expect(cards).toHaveCount(1)
      await expect(cards).toContainText('设备验收')
    }
    for (const width of [1050, 1280, 1600]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size, 800), width)
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await search.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`project-matter-search-${width}.png`), scale: 'css' })
    }
    await search.fill('不存在')
    await expect(page.getByText('没有符合条件的事项')).toBeVisible()
    await page.getByRole('button', { name: '清除搜索' }).first().click()
    await expect(search).toBeFocused()
    await expect(cards).toHaveCount(2)
    await search.fill('设备验收')
    await page.getByRole('button', { name: '新建事项' }).click()
    await page.getByLabel('事项名称').fill('新增巡检')
    await page.locator('.modal-card button[type=submit]').click()
    await expect(page.locator('.event-drawer h2').first()).toHaveText('新增巡检')
    await page.keyboard.press('Escape')
    await expect(search).toHaveValue('')
    await expect(cards).toHaveCount(3)
    await search.fill('设备验收')
    await page.keyboard.press('Control+k')
    const global = page.getByRole('combobox', { name: '搜索项目或任意内容' })
    await global.fill('现场交付')
    await page.getByRole('option').filter({ hasText: '陶瓷项目' }).click()
    await expect(page.locator('.event-drawer h2').first()).toHaveText('现场交付')
    await page.keyboard.press('Escape')
    await expect(search).toHaveValue('')
    await expect(cards).toHaveCount(3)
    await search.fill('签收单')
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main').filter({ hasText: '装配项目' }).click()
    await expect(search).toHaveValue('')
    await expect(cards).toHaveCount(2)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
