import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('草稿箱项目筛选组合搜索并在定位后恢复焦点', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-draft-scope-'))
  const projects = path.join(root, 'projects'), source = path.join(root, '签收.docx')
  fs.mkdirSync(projects)
  fs.writeFileSync(source, '模板内容')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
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
      await api.saveLibraryFile({ name: '签收模板', purpose: '' })
      const template = (await api.snapshot()).templates[0]
      await api.importLibraryFile(template.id)
      const result = []
      for (const name of ['陶瓷项目', '装配项目']) {
        const projectId = await api.saveProject({ name, customer: '客户', contact: '', owner: '负责人', note: '' })
        const eventId = await api.createLibraryEvent({ projectId, name: '验收事项' })
        await api.saveItem({ eventId, name: '签收文件', note: '' })
        const itemId = (await api.snapshot()).projects.find(p => p.id === projectId)!.events[0].items[0].id
        result.push(await api.startTemplateEdit({ itemId, templateId: template.id, editorId: 'system' }))
      }
      return result
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: /^草稿箱，/ }).click()
    const project = page.getByRole('combobox', { name: '草稿项目' })
    const search = page.getByRole('searchbox', { name: '搜索草稿' })
    const rows = page.locator('.draft-row')
    await expect(rows).toHaveCount(2)
    await project.selectOption(sessions[0].projectId)
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('陶瓷项目')
    await search.fill('陶瓷　验收  ＤＯＣＸ')
    await expect(rows).toHaveCount(1)
    await search.fill('装配项目')
    await expect(page.getByText('没有符合条件的草稿')).toBeVisible()
    await page.getByRole('button', { name: '查看全部草稿' }).click()
    await expect(project).toHaveValue('')
    await expect(search).toHaveValue('')
    await expect(rows).toHaveCount(2)
    await project.selectOption(sessions[0].projectId)
    await expect(page.getByRole('button', { name: '清除筛选' })).toHaveCount(0)
    await page.getByRole('button', { name: '清除草稿项目筛选' }).click()
    await expect(project).toBeFocused()
    await expect(rows).toHaveCount(2)
    await project.selectOption(sessions[0].projectId)
    await expect(rows).toHaveCount(1)
    await page.getByRole('tab', { name: '模板文件' }).click()
    await page.getByRole('tab', { name: '草稿箱' }).click()
    await expect(project).toHaveValue(sessions[0].projectId)
    await expect(rows).toHaveCount(1)
    for (const width of [1050, 1280, 1600]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size, 800), width)
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      const tabs = (await page.getByRole('tablist', { name: '文件库视图' }).boundingBox())!
      const box = (await project.boundingBox())!
      expect(box.x + box.width).toBeLessThan(tabs.x)
      expect(box.y + box.height / 2).toBeCloseTo(tabs.y + tabs.height / 2, 0)
      expect(await page.locator('main.view').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await rows.first().evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`draft-project-scope-${width}.png`), scale: 'css' })
    }
    const more = rows.getByRole('button', { name: '更多操作' })
    await more.press('Enter')
    const locate = page.getByRole('button', { name: /定位事项中的草稿/ })
    await expect(locate).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('edit-session-' + sessions[0].id)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await expect(project).toHaveValue(sessions[0].projectId)
    await project.selectOption('')
    await expect(rows).toHaveCount(2)
    await project.selectOption(sessions[1].projectId)
    await expect(rows).toContainText('装配项目')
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
    await expect(project).toHaveValue('')
    await expect(rows).toHaveCount(2)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
