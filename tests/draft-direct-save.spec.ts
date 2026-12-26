import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('草稿箱保存单份草稿并恢复焦点，失败与另存件保留', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-draft-direct-'))
  const source = path.join(root, '模板.docx')
  fs.writeFileSync(source, '模板原稿')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog, shell }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
      Object.defineProperty(shell, 'openPath', { configurable: true, value: async () => '' })
    }, source)
    const { projectId, sessions } = await page.evaluate(async () => {
      const api = window.workpack
      await api.saveLibraryFile({ name: '交付模板', purpose: '' })
      const template = (await api.snapshot()).templates[0]
      await api.importLibraryFile(template.id)
      const projectId = await api.saveProject({ name: '交付项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      const sessions = []
      for (const name of ['甲文件', '乙文件', '另存文件']) {
        const eventId = await api.createLibraryEvent({ projectId, name: name + '事项' })
        await api.saveItem({ eventId, name, note: '' })
        const project = (await api.snapshot()).projects.find(p => p.id === projectId)!
        const item = project.events.find(event => event.id === eventId)!.items[0]
        sessions.push(await api.startTemplateEdit({ itemId: item.id, templateId: template.id, editorId: 'system' }))
      }
      return { projectId, sessions }
    })
    for (const session of sessions) fs.writeFileSync(session.draftFullPath, '修改内容 ' + session.itemId)
    fs.writeFileSync(path.join(path.dirname(sessions[2].draftFullPath), '另存.docx'), '另存内容')
    await page.evaluate(async ids => { for (const id of ids) await window.workpack.refreshEditSession(id) }, sessions.map(s => s.id))
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: /^草稿箱，/ }).click()
    const search = page.getByRole('searchbox', { name: '搜索草稿' })
    await search.fill('交付项目')
    await page.getByRole('combobox', { name: '草稿项目' }).selectOption(projectId)
    const row = (id: string) => page.locator(`[data-draft-id="${id}"]`)
    await expect(row(sessions[2].id)).toContainText('有另存件')
    await expect(row(sessions[2].id).getByRole('button', { name: '保存到项目' })).toHaveCount(0)
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await row(sessions[0].id).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`draft-direct-save-${width}.png`), scale: 'css' })
    }
    const save = row(sessions[0].id).getByRole('button', { name: '保存到项目' })
    await expect(save).toBeVisible()
    // Revert after the renderer accepts the click so the file watcher cannot
    // hide the button before the real commit handler rechecks the draft.
    await app.evaluate(({ ipcMain }, file) => {
      const channel = 'workpack:commitEditSession'
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
      const commit = handlers.get(channel)!
      ipcMain.removeHandler(channel)
      ipcMain.handleOnce(channel, (event, input) => {
        ipcMain.handle(channel, commit)
        process.getBuiltinModule('node:fs').writeFileSync(file, '模板原稿')
        return commit(event, input)
      })
    }, sessions[0].draftFullPath)
    await save.click()
    await expect(page.getByText(/草稿内容未变/)).toBeVisible()
    expect(fs.readFileSync(sessions[0].draftFullPath, 'utf8')).toBe('模板原稿')
    expect(await page.evaluate(async () => (await window.workpack.snapshot()).outputs)).toHaveLength(0)
    await expect(row(sessions[0].id)).toBeVisible()
    await expect(save).toHaveCount(0)
    fs.writeFileSync(sessions[0].draftFullPath, '最终修改内容')
    await row(sessions[0].id).getByRole('button', { name: '刷新状态' }).click()
    await expect(save).toBeVisible()
    await save.focus()
    await page.keyboard.press('Enter')
    await expect(row(sessions[0].id)).toHaveCount(0)
    await expect(page.locator('.draft-row [data-draft-focus]:focus')).toHaveCount(1)
    await expect(search).toHaveValue('交付项目')
    await expect(page.getByRole('combobox', { name: '草稿项目' })).toHaveValue(projectId)
    const output = await page.evaluate(async itemId => (await window.workpack.snapshot()).outputs.find(o => o.itemId === itemId), sessions[0].itemId)
    expect(output).toBeTruthy()
    const project = await page.evaluate(async id => (await window.workpack.snapshot()).projects.find(p => p.id === id)!, projectId)
    expect(fs.readFileSync(path.join(project.folder, output!.path), 'utf8')).toBe('最终修改内容')
    expect(fs.existsSync(sessions[0].draftFullPath)).toBe(false)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
