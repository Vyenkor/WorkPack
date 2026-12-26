import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('搜索产出原名定位版本并保留原页面筛选', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-search-versions-'))
  const projects = path.join(root, 'projects')
  const oldFile = path.join(root, '签字原稿.pdf'), currentFile = path.join(root, '当前交付.pdf')
  fs.mkdirSync(projects)
  fs.writeFileSync(oldFile, '签字内容')
  fs.writeFileSync(currentFile, '交付内容')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const choose = async (file: string) => app.evaluate(({ dialog }, selected) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [selected] }) })
    }, file)
    await choose(oldFile)
    await page.evaluate(async () => {
      const api = window.workpack
      for (const name of ['客户甲项目', '客户乙项目']) {
        const projectId = await api.saveProject({ name, customer: name.slice(0, 3), owner: '负责人', contact: '', note: '' })
        const eventId = await api.createLibraryEvent({ projectId, name: '同名验收' })
        await api.saveItem({ eventId, name: '交付文件', note: '' })
        const item = (await api.snapshot()).projects.find(p => p.id === projectId)!.events[0].items[0]
        await api.importOutput(item.id, null)
        const output = (await api.snapshot()).outputs.find(o => o.itemId === item.id)!
        await api.updateOutputVersionLabel({ versionId: output.versions[0].id, label: '初审定稿' })
        await api.setOutputFinal({ outputId: output.id, versionId: output.versions[0].id, expectedFinalId: null })
      }
    })
    await choose(currentFile)
    const ids = await page.evaluate(async () => {
      const api = window.workpack
      const outputs = (await api.snapshot()).outputs
      for (const output of outputs) await api.importOutput(output.itemId, output.id)
      return outputs.map(output => output.id)
    })
    await app.evaluate(({ shell }) => {
      Object.defineProperty(shell, 'openPath', { configurable: true, value: async () => { throw new Error('搜索不应打开文件') } })
    })
    await page.reload()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    // Hold the filtered list's real disk check until the second result is selected.
    await app.evaluate(({ ipcMain }) => {
      const channel = 'workpack:checkLibraryOutputContents'
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
      const check = handlers.get(channel)!
      const state = globalThis as unknown as { releaseFileCheck?: () => void }
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, async (event, scope: { outputIds: string[] }) => {
        if (scope.outputIds.length === 1 && !state.releaseFileCheck) {
          await new Promise<void>(resolve => { state.releaseFileCheck = resolve })
        }
        return check(event, scope)
      })
    })
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
    await page.getByRole('tab', { name: '产出文件' }).click()
    const panel = page.getByRole('tabpanel', { name: '产出文件' })
    await page.getByRole('searchbox', { name: '搜索产出文件' }).fill('客户甲')
    const search = page.getByRole('combobox', { name: '搜索项目或任意内容' })
    await page.keyboard.press('Control+k')
    await search.fill('签字原稿')
    const options = page.getByRole('listbox', { name: '搜索结果' }).getByRole('option')
    await expect(options).toHaveCount(2)
    await expect(options.nth(1)).toContainText('客户乙项目')
    await expect(options.nth(1)).toContainText('V1')
    await expect(options.nth(1)).toContainText('最终版')
    await page.screenshot({ path: info.outputPath('search-versions-1050.png'), scale: 'css' })
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    const before = await page.evaluate(() => window.workpack.snapshot())
    const first = before.outputs.find(o => o.id === ids[0])!
    const second = before.outputs.find(o => o.id === ids[1])!
    const original = path.join(before.projects.find(p => p.id === first.projectId)!.folder, first.path)
    const moved = path.join(root, '暂时移走.pdf')
    fs.renameSync(original, moved)
    await expect.poll(() => app.evaluate(() => Boolean((globalThis as unknown as { releaseFileCheck?: () => void }).releaseFileCheck))).toBe(true)
    await app.evaluate(() => (globalThis as unknown as { releaseFileCheck: () => void }).releaseFileCheck())
    await expect(panel).toContainText('文件失效')
    fs.renameSync(moved, original)
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    const drawer = page.locator('.event-drawer')
    await expect(drawer.getByTestId('item-' + second.itemId)).toBeVisible()
    await expect(drawer.locator('.document-attachment:focus')).toContainText('签字原稿.pdf')
    await expect(drawer.locator('.document-attachment:focus')).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(search).toBeFocused()
    await expect(page.getByRole('searchbox', { name: '搜索产出文件' })).toHaveValue('客户甲')
    await expect(panel.locator('tbody tr')).toHaveCount(1)
    const snapshot = await page.evaluate(() => window.workpack.snapshot())
    const output = snapshot.outputs.find(o => o.id === ids[0])!
    const project = snapshot.projects.find(p => p.id === output.projectId)!
    fs.unlinkSync(path.join(project.folder, output.path))
    await page.reload()
    await page.keyboard.press('Control+k')
    await search.fill('当前交付.pdf')
    await expect(options.first()).toContainText('文件失效')
    await options.first().click()
    await expect(drawer.locator('.document-attachment:focus')).toContainText('当前交付.pdf')
    await expect(drawer.locator('.document-attachment:focus')).toContainText('文件失效')
    await page.keyboard.press('Escape')
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main').filter({ hasText: '客户甲项目' }).click()
    await page.keyboard.press('Control+k')
    await search.fill('初审')
    await expect(options).toHaveCount(2)
    await expect(options.nth(1)).toContainText('匹配版本标签 · 初审定稿')
    await options.nth(1).click()
    await expect(page.locator('.project-detail h1')).toHaveText('客户甲项目')
    await expect(drawer.locator('.document-attachment:focus')).toContainText('签字原稿.pdf')
    await page.keyboard.press('Escape')
    await expect(page.locator('.project-detail h1')).toHaveText('客户甲项目')
    await expect(search).toBeFocused()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(page.locator('.project-card-main')).toHaveCount(2)
    await page.keyboard.press('Alt+ArrowRight')
    await expect(page.locator('.project-detail h1')).toHaveText('客户甲项目')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
