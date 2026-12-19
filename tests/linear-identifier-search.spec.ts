import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exampleIssue, exampleProject, identity } from './linear-fixtures'

test('离线按 Linear 编号组合搜索并定位同名文件和待办', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-identifier-'))
  const folder = path.join(root, 'projects')
  fs.mkdirSync(folder)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, folder)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(folder)
    await page.keyboard.press('Escape')
    await app.evaluate(({ net, dialog }, { project, issue, identity }) => {
      const show = dialog.showMessageBox
      Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async () => {
        Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: show })
        return { response: 1 }
      } })
      const batch = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } })
      Object.defineProperty(net, 'fetch', { configurable: true, value: async (_url: string, init: RequestInit) => {
        const { query } = JSON.parse(String(init.body))
        const data = { ...identity,
          ...(query.startsWith('query WorkPackProjects') ? { projects: batch([project]) } : {}),
          ...(query.startsWith('query WorkPackProjectIssues') ? { issues: batch([issue, { ...issue, id: 'issue2', identifier: 'WP-22' }]) } : {}) }
        return Response.json({ data })
      } })
    }, { project: exampleProject, issue: exampleIssue, identity })
    await page.evaluate(async () => {
      const api = window.workpack
      await api.connectLinear({ key: 'synthetic-readonly-key', remember: false })
      const remote = (await api.linearProjects({ search: '', after: null })).items[0]
      const projectId = await api.importLinearProject({
        workspaceId: 'work1', externalId: remote.id, updatedAt: remote.updatedAt, customerId: null, action: 'create',
        values: { name: remote.name, owner: '王工', customer: '实训中心', plannedStart: '', targetDate: '', urgency: 'high' }
      })
      const issues = await api.linearIssues({ projectId, search: '', after: null })
      const results = await api.importLinearIssues({ projectId, previewId: issues.previewId,
        selections: issues.items.map(issue => ({ externalId: issue.id, updatedAt: issue.updatedAt,
          values: { name: issue.title, owner: '', deadline: issue.dueDate ?? '', urgency: 'inherit' } })) })
      for (const result of results) {
        if (result.status !== 'created') throw new Error(result.message)
        await api.saveItem({ eventId: result.eventId, name: '签收资料', note: '' })
      }
      const project = (await api.snapshot()).projects.find(p => p.id === projectId)!
      for (const event of project.events) await api.saveDocumentTask({ itemId: event.items[0].id, name: '客户签字' })
      await api.disconnectLinear()
    })
    await page.reload()
    const input = page.getByRole('combobox', { name: '搜索项目或任意内容' })
    await page.keyboard.press('Control+k')
    await input.fill('wp-21 客户签字')
    const options = page.getByRole('listbox', { name: '搜索结果' }).getByRole('option')
    await expect(options).toHaveCount(1)
    await expect(options.first()).toContainText('WP-21')
    await page.keyboard.press('Enter')
    await expect(page.locator('.event-drawer .document-task:focus-within')).toContainText('客户签字')
    await page.keyboard.press('Escape')
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '日历' }).click()
    const calendar = page.getByRole('searchbox', { name: '搜索日历' })
    await calendar.fill('wp-21 客户签字')
    await page.getByRole('button', { name: '下一日程' }).click()
    await expect(page.locator('.calendar-match-detail').filter({ hasText: 'WP-21' }).first()).toBeVisible()
    await page.screenshot({ path: info.outputPath('calendar-identifier.png'), scale: 'css' })
    await nav.getByRole('button', { name: /待处理/ }).click()
    const pending = page.getByRole('searchbox', { name: '搜索待处理' })
    await pending.fill('wp-21 客户签字')
    await expect(page.locator('.pending-row')).toHaveCount(1)
    await expect(page.locator('.pending-row')).toContainText('Linear · WP-21')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await expect(page.locator('.pending-row')).toBeVisible()
      await page.screenshot({ path: info.outputPath('linear-search-' + width + '.png'), scale: 'css' })
    }
    await page.locator('.pending-row').click()
    await expect(page.locator('.event-drawer .document-task:focus-within')).toContainText('客户签字')
    await page.keyboard.press('Escape')
    await expect(pending).toHaveValue('wp-21 客户签字')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
