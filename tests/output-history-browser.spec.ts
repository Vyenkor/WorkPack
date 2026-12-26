import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('文件库查看历史版本并只读打开和导出匹配版本', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-history-'))
  const projects = path.join(root, 'projects')
  const first = path.join(root, '客户签字原稿.docx')
  const second = path.join(root, '最新交付稿.docx')
  const exported = path.join(root, '导出历史.docx')
  const previewMarker = path.join(root, 'preview.txt')
  fs.mkdirSync(projects)
  fs.writeFileSync(first, '第一版内容')
  fs.writeFileSync(second, '第二版内容')
  const app = await _electron.launch({ executablePath: require('electron') as string, args: ['.'],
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
    const itemId = await page.evaluate(async () => {
      const api = window.workpack
      await api.saveLibraryFile({ name: '交付清单', purpose: '', categoryId: null })
      const template = (await api.snapshot()).templates[0]
      const projectId = await api.saveProject({ name: '交付项目', customer: '客户甲', contact: '', owner: '负责人', note: '' })
      await api.createLibraryEvent({ projectId, name: '验收', templateIds: [template.id], date: '', owner: '' })
      return (await api.snapshot()).projects.find(p => p.id === projectId)!.events[0].items[0].id
    })
    const choose = async (file: string) => app.evaluate(({ dialog }, source) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [source] }) })
    }, file)
    await choose(first)
    await page.evaluate(id => window.workpack.importOutput(id, null), itemId)
    const outputId = await page.evaluate(async () => {
      const output = (await window.workpack.snapshot()).outputs[0]
      await window.workpack.setOutputFinal({ outputId: output.id, versionId: output.versions[0].id, expectedFinalId: null })
      return output.id
    })
    await choose(second)
    await page.evaluate(({ itemId, outputId }) => window.workpack.importOutput(itemId, outputId), { itemId, outputId })
    await page.reload()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
    await page.getByRole('tab', { name: '产出文件' }).click()
    const panel = page.getByRole('tabpanel', { name: '产出文件' })
    await panel.getByRole('checkbox', { name: '全选当前结果' }).check()
    await page.getByRole('searchbox', { name: '搜索产出文件' }).fill('客户签字原稿')
    const toggle = panel.getByRole('button', { name: /版本历史/ })
    await toggle.press('Enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const history = panel.getByRole('region', { name: /的版本历史/ })
    await expect(history.locator('li')).toHaveCount(2)
    const old = history.locator('li').filter({ hasText: '客户签字原稿.docx' })
    await expect(old).toContainText('最终版')
    await expect(old).not.toContainText('已签字')
    await expect(old).toContainText('搜索匹配')
    await expect(history.locator('li').first()).toContainText('当前版')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    const columns = await panel.locator('thead th').evaluateAll(cells => cells.map(cell => ({
      width: cell.getBoundingClientRect().width, text: cell.textContent
    })))
    expect(columns[0].width, JSON.stringify(columns)).toBeGreaterThan(100)
    const geometry = await history.evaluate(element => {
      const cell = element.closest('td')!
      const table = element.closest('table')!
      return { section: element.getBoundingClientRect().width, cell: cell.getBoundingClientRect().width,
        span: cell.colSpan, table: table.getBoundingClientRect().width, cells: table.rows[0].cells.length }
    })
    expect(geometry.span).toBe(6)
    expect(geometry.cell, JSON.stringify(geometry)).toBeGreaterThan(700)
    await history.scrollIntoViewIfNeeded()
    await panel.locator('.table-wrap').evaluate(element => { element.scrollLeft = 0 })
    const action = old.getByRole('button', { name: /导出 V1/ })
    const actionBounds = await action.boundingBox()
    expect(actionBounds!.x + actionBounds!.width).toBeLessThanOrEqual(1050)
    const wrapper = panel.locator('.table-wrap')
    expect(await wrapper.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath('output-history-browser.png'), scale: 'css' })
    const query = page.getByRole('searchbox', { name: '搜索产出文件' })
    await query.fill('交付项目　验收  原稿 ＤＯＣＸ')
    await expect(panel.locator('.output-filename-match')).toHaveText('匹配 V1 · 客户签字原稿.docx')
    await expect(history.getByText('搜索匹配')).toHaveCount(1)
    await expect(old).toContainText('搜索匹配')
    await query.fill('.docx')
    await expect(history.getByText('搜索匹配')).toHaveCount(2)
    await query.fill('客户签字原稿')
    await app.evaluate(({ shell, dialog }, { marker, destination }) => {
      Object.defineProperty(shell, 'openPath', { configurable: true, value: async (file: string) => {
        process.getBuiltinModule('node:fs').writeFileSync(marker, file)
        return ''
      } })
      Object.defineProperty(dialog, 'showSaveDialog', { configurable: true, value: async () => ({ canceled: false, filePath: destination }) })
    }, { marker: previewMarker, destination: exported })
    await old.getByRole('button', { name: /只读打开/ }).click()
    await expect.poll(() => fs.existsSync(previewMarker)).toBe(true)
    const preview = fs.readFileSync(previewMarker, 'utf8')
    expect(fs.readFileSync(preview, 'utf8')).toBe('第一版内容')
    expect(fs.statSync(preview).mode & 0o222).toBe(0)
    await old.getByRole('button', { name: /导出 V1/ }).click()
    await expect(old.getByRole('button', { name: /导出 V1/ })).toBeEnabled()
    await expect(page.getByRole('status').filter({ hasText: '已导出此版本' })).toBeVisible()
    expect(fs.readFileSync(exported, 'utf8')).toBe('第一版内容')
    const after = await page.evaluate(async () => (await window.workpack.snapshot()).outputs[0])
    expect(after.currentVersion).toBe(2)
    expect(after.finalVersionId).toBe(after.versions.find(v => v.version === 1)!.id)
    await toggle.press('Space')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(panel.getByText('已选 1 份')).toBeVisible()
    // The current working copy and the immutable export have different availability.
    const activeFile = path.resolve(projects, '交付项目', after.path)
    const relative = path.relative(projects, activeFile)
    expect(relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative)).toBeTruthy()
    expect(fs.readFileSync(activeFile, 'utf8')).toBe('第二版内容')
    fs.writeFileSync(activeFile, '外部修改的内容')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(panel.locator('.output-library-table')).toContainText('内容不一致')
    await toggle.locator('xpath=ancestor::tr[1]').locator('.menu-trigger').click()
    await page.locator('.action-menu-panel').getByRole('button', { name: '查看事项' }).click()
    await expect(page.getByRole('dialog', { name: /验收/ })).toBeVisible()
    await page.getByRole('button', { name: '返回事项' }).click()
    await expect(page.getByRole('dialog', { name: /验收/ })).toHaveCount(0)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
    await page.getByRole('tab', { name: '产出文件' }).click()
    await expect(panel.locator('.output-library-table')).toContainText('内容不一致')
    await expect(panel.getByText('已选 1 份')).toBeVisible()
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const current = history.locator('li').first()
    await expect(current.getByRole('button', { name: /只读打开 V2/ })).toBeDisabled()
    await expect(current.getByRole('button', { name: /导出 V2/ })).toBeEnabled()
    const secondExport = path.join(root, '导出登记版.docx')
    await app.evaluate(({ dialog }, filePath) => {
      Object.defineProperty(dialog, 'showSaveDialog', { configurable: true, value: async () => ({ canceled: false, filePath }) })
    }, secondExport)
    await current.getByRole('button', { name: /导出 V2/ }).click()
    await expect(current.getByRole('button', { name: /导出 V2/ })).toBeEnabled()
    await expect(page.getByRole('status').filter({ hasText: '已导出此版本' })).toBeVisible()
    expect(fs.readFileSync(secondExport, 'utf8')).toBe('第二版内容')
    expect(fs.readFileSync(activeFile, 'utf8')).toBe('外部修改的内容')
  } finally {
    await app.close()
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('workpack-history-')) fs.rmSync(root, { recursive: true, force: true })
  }
})
