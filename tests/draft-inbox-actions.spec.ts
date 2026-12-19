import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('草稿箱快捷操作按会话定位并保留搜索与焦点', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-draft-actions-'))
  const projects = path.join(root, 'projects'), source = path.join(root, '交付方案.docx')
  const calls = path.join(root, 'opened.txt'), fail = path.join(root, 'fail')
  fs.mkdirSync(projects)
  fs.writeFileSync(source, '模板内容')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await app.evaluate(({ dialog, shell }, { folder, calls, fail }) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
      Object.defineProperty(shell, 'openPath', { configurable: true, value: async (file: string) => {
        const fs = process.getBuiltinModule('node:fs')
        fs.appendFileSync(calls, file + '\n')
        return fs.existsSync(fail) ? '测试打开失败' : ''
      } })
    }, { folder: projects, calls, fail })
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
        const eventId = await api.createLibraryEvent({ projectId, name: '同名事项' })
        await api.saveItem({ eventId, name: '同名文件项', note: '' })
        const itemId = (await api.snapshot()).projects.find(p => p.id === projectId)!.events[0].items[0].id
        result.push(await api.startTemplateEdit({ itemId, templateId: template.id, editorId: 'system' }))
      }
      return result
    })
    fs.writeFileSync(calls, '')
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '草稿箱' }).click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    const search = page.getByRole('searchbox', { name: '搜索草稿' })
    await search.fill('陶瓷项目')
    const row = page.locator('.draft-row').filter({ hasText: '陶瓷项目' })
    await expect(row).toHaveCount(1)
    expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    fs.mkdirSync(path.resolve('.workpack-test'), { recursive: true })
    await page.screenshot({ path: path.resolve('.workpack-test/draft-inbox-actions.png') })
    const reopen = row.getByRole('button', { name: '继续编辑' })
    await reopen.focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => fs.readFileSync(calls, 'utf8')).toContain(sessions[0].draftFullPath)
    await expect(reopen).toBeFocused()
    const folder = row.getByRole('button', { name: '打开草稿文件夹' })
    await folder.focus()
    await page.keyboard.press('Space')
    await expect.poll(() => fs.readFileSync(calls, 'utf8')).toContain(path.dirname(sessions[0].draftFullPath))
    await expect(folder).toBeFocused()
    fs.writeFileSync(sessions[0].draftFullPath, '修改内容')
    const refresh = row.getByRole('button', { name: '刷新状态' })
    await refresh.focus()
    await page.keyboard.press('Enter')
    await expect(row).toContainText('草稿已修改')
    await expect(refresh).toBeFocused()
    await expect(search).toHaveValue('陶瓷项目')
    fs.writeFileSync(fail, '')
    await folder.click()
    await expect(page.getByText(/测试打开失败/)).toBeVisible()
    fs.unlinkSync(fail)
    fs.unlinkSync(sessions[0].draftFullPath)
    await refresh.click()
    await expect(row).toContainText('找不到草稿')
    await expect(reopen).toBeDisabled()
    await search.fill('装配项目')
    await expect(page.locator('.draft-row')).toHaveCount(1)
    const other = page.locator('.draft-row').filter({ hasText: '装配项目' })
    await other.getByRole('button', { name: '继续编辑' }).click()
    await expect.poll(() => fs.readFileSync(calls, 'utf8')).toContain(sessions[1].draftFullPath)
    await other.getByRole('button', { name: /定位事项/ }).click()
    await expect(page.getByTestId('edit-session-' + sessions[1].id)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(other.getByRole('button', { name: /定位事项/ })).toBeFocused()
    await expect(search).toHaveValue('装配项目')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
