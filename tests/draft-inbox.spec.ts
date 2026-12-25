import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('草稿箱跨项目定位草稿，搜索、返回及保存后更新', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-draft-inbox-'))
  const projects = path.join(root, 'projects')
  const source = path.join(root, '交付方案.docx')
  fs.mkdirSync(projects)
  fs.writeFileSync(source, 'TEMPLATE')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    const nav = page.getByRole('navigation', { name: '主导航' })
    const drafts = nav.getByRole('button', { name: '草稿箱', exact: true })
    await expect(nav.getByRole('button')).toHaveCount(7)
    await drafts.click()
    await expect(page.getByText('暂无草稿')).toBeVisible()
    await app.evaluate(({ dialog, shell }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
      Object.defineProperty(shell, 'openPath', { configurable: true, value: async () => '' })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    const sessions = await page.evaluate(async () => {
      const api = window.workpack
      await api.saveLibraryFile({ name: '交付模板', purpose: '' })
      const template = (await api.snapshot()).templates[0]
      await api.importLibraryFile(template.id)
      const result = []
      for (const name of ['陶瓷项目', '装配项目']) {
        const projectId = await api.saveProject({ name, customer: '客户', contact: '', owner: '负责人', note: '' })
        const eventId = await api.createLibraryEvent({ projectId, name: name + '验收' })
        await api.saveItem({ eventId, name: name + '文件项', note: '' })
        const project = (await api.snapshot()).projects.find(p => p.id === projectId)!
        const itemId = project.events.find(e => e.id === eventId)!.items[0].id
        result.push(await api.startTemplateEdit({ itemId, templateId: template.id, editorId: 'system' }))
      }
      return result
    })
    fs.writeFileSync(sessions[0].draftFullPath, 'EDITED')
    await page.evaluate(async id => { await window.workpack.refreshEditSession(id) }, sessions[0].id)
    await page.reload()
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await drafts.click()
    await expect(page.locator('.draft-row')).toHaveCount(2)
    await expect(page.locator('.draft-row').first()).toHaveCSS('padding-inline', '20px')
    await expect(page.locator('.draft-row').filter({ hasText: '陶瓷项目' })).toContainText('草稿已修改')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1280)
    await page.screenshot({ path: info.outputPath('draft-inbox.png'), scale: 'css' })
    const search = page.getByRole('searchbox', { name: '搜索草稿' })
    await search.fill('装配项目')
    await expect(page.locator('.draft-row')).toHaveCount(1)
    await search.fill('不存在')
    await expect(page.getByText('没有符合条件的草稿')).toBeVisible()
    await page.getByRole('button', { name: '清除搜索' }).click()
    await search.fill('陶瓷项目')
    const workspace = path.join(root, 'other-workspace')
    fs.mkdirSync(workspace)
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, workspace)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').nth(2).getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').nth(2)).toContainText(workspace)
    await page.keyboard.press('Escape')
    await expect(search).toHaveValue('')
    await expect(page.locator('.draft-row')).toHaveCount(2)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    expect(await page.locator('.draft-row').first().evaluate(row => row.scrollWidth <= row.clientWidth)).toBe(true)
    const more = page.locator('.draft-row').filter({ hasText: '陶瓷项目' }).getByRole('button', { name: '更多操作' })
    await more.press('Enter')
    const locate = page.getByRole('button', { name: /定位事项中的草稿/ })
    await expect(locate).toBeFocused()
    await page.keyboard.press('Enter')
    const banner = page.getByTestId('edit-session-' + sessions[0].id)
    await expect(banner).toBeFocused()
    await expect(page.locator('.event-drawer h2').first()).toHaveText('陶瓷项目验收')
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await more.click()
    await locate.click()
    await banner.getByRole('button', { name: '保存到项目' }).click()
    await expect(banner).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('.draft-row')).toHaveCount(1)
    await expect(page.locator('.draft-row')).toContainText('装配项目')
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeVisible()
    await page.keyboard.press('Alt+ArrowRight')
    await expect(page.getByRole('heading', { name: '草稿箱', exact: true })).toBeVisible()
  } finally {
    await app.close()
    if (path.basename(root).startsWith('workpack-draft-inbox-')) fs.rmSync(root, { recursive: true, force: true })
  }
})
