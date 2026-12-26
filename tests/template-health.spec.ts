import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('模板文件状态组合筛选并保留页签选择', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-template-health-'))
  const projects = path.join(root, 'projects'), source = path.join(root, '签收.docx'), data = path.join(root, 'data')
  fs.mkdirSync(projects)
  fs.writeFileSync(source, '原始模板')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: data } })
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
    await app.evaluate(({ dialog, shell }, file) => {
      Object.defineProperty(shell, 'openPath', { configurable: true, value: async () => '' })
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    const templates = await page.evaluate(async () => {
      const api = window.workpack
      await api.saveLibraryCategory({ name: '验收分类' })
      const categoryId = (await api.snapshot()).categories[0].id
      for (const name of ['验收完整', '验收混合', '验收失效', '验收未导入']) {
        await api.saveLibraryFile({ name, categoryId, purpose: '' })
        const file = (await api.snapshot()).templates.find(t => t.name === name)!
        if (name !== '验收未导入') await api.importLibraryFile(file.id)
      }
      return (await api.snapshot()).templates
    })
    const missing = templates.find(t => t.name === '验收失效')!.assets[0]
    fs.unlinkSync(path.join(data, 'templates', missing.path))
    const mixed = templates.find(t => t.name === '验收混合')!
    // Legacy workspaces can contain multiple files in one template.
    await app.evaluate(({ app }, { data, id }) => {
      const require = process.getBuiltinModule('module').createRequire(`${app.getAppPath()}/package.json`)
      const db = new (require('better-sqlite3'))(`${data}/workpack-v3.sqlite`)
      try {
        db.prepare('INSERT INTO assets (id,template_id,name,path) VALUES (?,?,?,?)')
          .run(require('node:crypto').randomUUID(), id, '旧签收.docx', '旧签收.docx')
      } finally { db.close() }
    }, { data, id: mixed.id })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
    const rows = page.locator('.library-table tbody tr')
    const health = page.locator('.library-table th').nth(3).locator('.column-trigger')
    const toolbar = page.locator('.library-toolbar')
    async function selectHealth(name: string) {
      await health.click()
      await page.getByRole('group', { name: '模板文件状态' }).getByRole('button', { name }).click()
      await expect(health).toHaveText(name === '全部状态' ? '状态' : name)
      await expect(toolbar).not.toContainText(name)
    }
    const search = page.getByRole('searchbox', { name: '搜索文件模板' })
    await expect(rows).toHaveCount(4)
    await expect(health).toHaveText('状态')
    await selectHealth('全部可用')
    await expect(toolbar.getByRole('button', { name: '清除筛选' })).toHaveCount(0)
    await page.getByRole('button', { name: '清除状态筛选' }).click()
    await expect(health).toBeFocused()
    await expect(health).toHaveText('状态')
    await expect(rows).toHaveCount(4)
    await selectHealth('有失效文件')
    await expect(rows).toHaveCount(2)
    await expect(rows.filter({ hasText: '验收混合' })).toContainText('部分失效')
    await expect(rows.filter({ hasText: '验收混合' }).locator('.asset-missing')).toContainText('旧签收.docx')
    await expect(rows.filter({ hasText: '验收失效' })).toContainText('失效')
    await page.getByRole('button', { name: '分类筛选' }).click()
    await page.getByRole('button', { name: '验收分类 2' }).click()
    await search.fill('混合　旧签收 ＤＯＣＸ')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('验收混合')
    await search.fill('混合')
    await expect(rows).toHaveCount(1)
    await selectHealth('全部状态')
    await expect(page.getByRole('button', { name: '分类，当前为验收分类' })).toBeVisible()
    await expect(search).toHaveValue('混合')
    await selectHealth('有失效文件')
    await health.click()
    await page.getByRole('button', { name: '失效优先' }).click()
    for (const width of [1050, 1280, 1600]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size, 800), width)
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await health.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`template-health-${width}.png`), scale: 'css' })
      const text = await health.locator('.column-name').evaluate(el => ({ content: el.scrollWidth, available: el.clientWidth }))
      expect(text.content, `状态表头在 ${width}px 窗口应显示完整`).toBeLessThanOrEqual(text.available)
    }
    await page.getByRole('tab', { name: '产出文件' }).click()
    await page.getByRole('tab', { name: '模板文件' }).click()
    await expect(health).toHaveAccessibleName('状态，当前为有失效文件')
    await expect(health).toHaveText('有失效文件')
    await expect(toolbar).not.toContainText('有失效文件')
    await expect(search).toHaveValue('混合')
    await expect(rows).toHaveCount(1)
    await page.getByRole('button', { name: '清除筛选' }).click()
    await expect(search).toBeFocused()
    await expect(rows).toHaveCount(4)
    await selectHealth('未导入文件')
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('验收未导入')
    await selectHealth('全部可用')
    await expect(rows).toContainText('验收完整')
    const complete = templates.find(t => t.name === '验收完整')!.assets[0]
    const completePath = path.join(data, 'templates', complete.path)
    fs.renameSync(completePath, completePath + '.moved')
    await page.getByRole('tab', { name: '产出文件' }).click()
    await page.getByRole('tab', { name: '模板文件' }).click()
    await expect(page.getByText('没有符合条件的模板')).toBeVisible()
    await expect(page.getByRole('button', { name: '清除状态筛选' })).toBeVisible()
    await expect(page.getByRole('button', { name: '清除筛选' })).toHaveCount(0)
    await selectHealth('有失效文件')
    await expect(rows).toHaveCount(3)
    fs.renameSync(completePath + '.moved', completePath)
    // A running editor can report a lock change before the template check replies.
    const draft = await page.evaluate(async templateId => {
      const projectId = await window.workpack.saveProject({ name: '模板项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      const eventId = await window.workpack.createLibraryEvent({ projectId, name: '收件' })
      return window.workpack.startTemplateEdit({ eventId, templateId, editorId: 'system' })
    }, templates.find(t => t.name === '验收完整')!.id)
    await app.evaluate(({ ipcMain }, draft) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
      const original = handlers.get('workpack:listTemplates')!
      ipcMain.removeHandler('workpack:listTemplates')
      ipcMain.handle('workpack:listTemplates', (event, ...args) => {
        event.sender.send('workpack:edit-session-updated', { ...draft, locked: true })
        return original(event, ...args)
      })
    }, draft)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(rows).toHaveCount(2)
    expect(fs.readFileSync(source, 'utf8')).toBe('原始模板')
    expect(fs.readFileSync(path.join(data, 'templates', mixed.assets[0].path), 'utf8')).toBe('原始模板')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
