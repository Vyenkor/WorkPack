import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exampleProject, identity } from './linear-fixtures'
import { recordMessageBoxes } from './native-dialog'

test('手动预览 Linear 字段、保留本地值并恢复跟随，来源不可访问时保留资料', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-project-sync-'))
  const projects = path.join(root, '项目')
  fs.mkdirSync(projects)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ net, dialog, BrowserWindow }, { projects, project, identity }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1050, 700)
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [projects] }) })
      const batch = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } })
      const next = { ...project, name: '新项目名称', description: '保留两份原件', archivedAt: null, trashed: false,
        priority: 1, lead: { id: 'new-lead', displayName: '宋工' }, updatedAt: '2026-12-03T00:00:00.000Z',
        targetDate: '2027-03-01', targetDateResolution: 'month', status: { id: 'status', name: '已完成', type: 'completed' } }
      let read = 0
      Object.defineProperty(net, 'fetch', { configurable: true, value: async (_url: string, init: RequestInit) => {
        const { query } = JSON.parse(String(init.body))
        if (query.startsWith('query WorkPackIdentity')) return Response.json({ data: identity })
        if (query.startsWith('query WorkPackProjects')) return Response.json({ data: { ...identity, projects: batch([project]) } })
        if (query.startsWith('query WorkPackProjectCustomers')) return Response.json({ data: { ...identity, customerNeeds: batch([
          { project: { id: project.id }, customer: { id: 'c2', name: '新客户', archivedAt: null } }
        ]) } })
        if (!query.startsWith('query WorkPackLinkedProject')) throw new Error('Unexpected operation')
        ++read
        if (read === 4) return Response.json({ data: { ...identity, projects: batch([]) } })
        if (read === 5) return new Response('', { status: 403 })
        return Response.json({ data: { ...identity, projects: batch([next]) } })
      } })
    }, { projects, project: exampleProject, identity })
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    const dialogs = await recordMessageBoxes(app)
    const original = await page.evaluate(async () => {
      const api = window.workpack
      await api.chooseStorageLocation('project')
      await api.connectLinear({ key: 'synthetic-project-refresh', remember: false })
      const project = (await api.linearProjects({ search: '', after: null })).items[0]
      const id = await api.importLinearProject({
        workspaceId: 'work1', externalId: project.id, updatedAt: project.updatedAt, customerId: null, action: 'create',
        values: { name: project.name, owner: '现场负责人', customer: '本地客户', plannedStart: '', targetDate: project.targetDate!, urgency: project.urgency }
      })
      await api.createLibraryEvent({ projectId: id, name: '准备验收', date: '2027-01-10', owner: '校方', templateIds: [] })
      return (await api.snapshot()).projects[0]
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main', { hasText: original.name }).click()
    const panel = page.locator('.linear-source')
    await panel.locator('summary').click()
    const read = panel.getByRole('button', { name: '预览更新' })
    const form = panel.getByRole('form', { name: '确认 Linear 项目更新' })
    const update = form.getByRole('button', { name: '确认更新' })
    const follow = (field: string) => form.getByRole('checkbox', { name: field + '跟随 Linear' })
    const saved = () => page.evaluate(async () => (await window.workpack.snapshot()).projects[0])
    await read.click()
    await expect(follow('客户')).toBeDisabled()
    await expect(follow('负责人')).not.toBeChecked()
    await expect(follow('项目名称')).not.toBeChecked()
    await expect(follow('目标完成')).not.toBeChecked()
    await expect(follow('紧急程度')).toBeChecked()
    await expect(form).toContainText('2027年3月')
    await form.getByText('来源说明有更新').click()
    await expect(form).toContainText('保留两份原件')
    await form.getByRole('button', { name: '取消' }).click()
    await expect(read).toBeFocused()
    expect(await saved()).toEqual(original)
    await read.click()
    await expect(update).toBeEnabled()
    await page.screenshot({ path: info.outputPath('project-update.png'), scale: 'css' })
    await update.click()
    await expect(panel.getByRole('status')).toContainText('更新 1 项')
    expect(await saved()).toMatchObject({ owner: original.owner, customer: original.customer, name: original.name,
      folder: original.folder, targetDate: original.targetDate, urgency: 'urgent', events: original.events })
    await read.click()
    await expect(follow('负责人')).not.toBeChecked()
    await follow('负责人').check()
    await follow('项目名称').check()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '工作台', exact: true }).click()
    await expect(follow('项目名称')).toBeChecked()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(follow('负责人')).toBeChecked()
    await expect.poll(() => dialogs.unsaved()).toHaveLength(2)
    const unsaved = await dialogs.unsaved()
    expect(unsaved[0].detail).toContain('来源字段勾选')
    expect(unsaved[0].detail).toContain('负责人')
    expect(unsaved[0].detail).toContain('项目名称')
    expect(unsaved.every(prompt => prompt.response === 0)).toBe(true)
    await form.getByRole('button', { name: '选择关联客户' }).click()
    await form.getByRole('combobox', { name: '选择关联客户' }).selectOption('c2')
    await expect(follow('客户')).toBeChecked()
    await page.screenshot({ path: info.outputPath('change-customer.png'), scale: 'css' })
    await update.click()
    await expect(panel.getByRole('status')).toContainText('更新 3 项')
    await expect(page.locator('.project-heading')).toHaveText('新项目名称')
    const changed = await saved()
    expect(changed).toMatchObject({ owner: '宋工', customer: '新客户', folder: original.folder, events: original.events })
    await read.click()
    await expect(panel.getByRole('status')).toContainText('暂时无法访问来源')
    await read.click()
    await expect(panel.getByRole('alert')).toContainText('读取权限')
    await page.evaluate(() => window.workpack.disconnectLinear())
    await read.click()
    await expect(panel.getByRole('alert')).toContainText('请先连接')
    expect(await saved()).toEqual(changed)
    expect(fs.readdirSync(projects)).toEqual([original.name])
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
