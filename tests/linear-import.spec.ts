import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exampleProject, identity } from './linear-fixtures'
import { recordMessageBoxes } from './native-dialog'

test('导入或关联 Linear 项目，保留来源精度和本地字段，可离线查看', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-project-import-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ net, dialog, BrowserWindow }, { folder, project, identity }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1050, 700)
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
      Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async () => ({ response: 1 }) })
      const batch = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } })
      Object.defineProperty(net, 'fetch', { configurable: true, value: async (_url: string, init: RequestInit) => {
        const { query, variables } = JSON.parse(String(init.body))
        if (!query.startsWith('query WorkPack')) throw new Error('Unexpected request')
        if (query.includes('WorkPackIdentity')) return Response.json({ data: identity })
        if (query.includes('WorkPackProjects')) return Response.json({ data: { ...identity, projects: batch([
          project, { ...project, id: 'project-next', name: 'Vip已有同名项目', lead: null }
        ]) } })
        if (query.includes('WorkPackProjectCustomers')) return Response.json({ data: { ...identity, customerNeeds: batch([
          { project: { id: variables.projectId }, customer: { id: 'c1', name: '培训中心', archivedAt: null } },
          { project: { id: variables.projectId }, customer: { id: 'c2', name: '教务处', archivedAt: null } }
        ]) } })
        throw new Error('Unexpected operation')
      } })
    }, { folder: projects, project: exampleProject, identity })
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    // Records native dialogs instead of popping them; the first unsaved confirm cancels, the second discards.
    const dialogs = await recordMessageBoxes(app, [0, 1])
    const saved = await page.evaluate(async () => {
      const api = window.workpack
      await api.chooseStorageLocation('project')
      await api.connectLinear({ key: 'synthetic-project-key', remember: false })
      await api.saveProject({ name: 'Vip已有同名项目', owner: '陈工', customer: '本机客户', contact: '现场联系人', note: '本地备注' })
      return (await api.snapshot()).projects[0]
    })
    await page.reload()
    const preview = page.getByRole('region', { name: 'Linear 项目' })
    async function choose(name: string) {
      await page.getByRole('button', { name: '我的工作空间' }).click()
      await page.getByRole('button', { name: '设置', exact: true }).click()
      await page.getByRole('tab', { name: 'Linear' }).click()
      await page.getByRole('button', { name: '查看项目' }).click()
      await preview.getByRole('button', { name: new RegExp(name) }).click()
      await expect(preview).toContainText('培训中心')
    }
    await choose(exampleProject.name)
    const start = preview.getByRole('button', { name: '导入项目' })
    await start.click()
    const form = preview.getByRole('form', { name: '导入 Linear 项目' })
    const confirm = form.getByRole('button', { name: '创建并关联' })
    await expect(form.getByLabel('计划开始日期')).toHaveValue('')
    await expect(form).toContainText('2026年第4季度')
    await expect(form.getByLabel('目标完成日期')).toHaveValue('2027-02-03')
    await expect(form.getByLabel('负责人')).toHaveValue('李工')
    await expect(form.getByLabel('本地客户')).toHaveValue('')
    await expect(confirm).toBeDisabled()
    await form.getByLabel('关联客户').selectOption('c2')
    await expect(form.getByLabel('本地客户')).toHaveValue('教务处')
    await page.getByRole('tab', { name: '存储' }).click()
    await expect.poll(() => dialogs.unsaved()).toHaveLength(1)
    expect((await dialogs.unsaved())[0].detail).toContain('Linear')
    await expect(form).toBeVisible()
    await expect(form.getByLabel('本地客户')).toHaveValue('教务处')
    await form.getByRole('button', { name: '取消' }).click()
    await expect.poll(() => dialogs.unsaved()).toHaveLength(2)
    expect((await dialogs.unsaved())[1].detail).toContain('导入')
    await expect(start).toBeFocused()
    expect(fs.readdirSync(projects)).toEqual(['Vip已有同名项目'])
    await start.click()
    await form.getByLabel('关联客户').selectOption('c1')
    await form.getByLabel('负责人').fill('张工')
    await page.screenshot({ path: info.outputPath('confirm-import.png'), scale: 'css' })
    await confirm.click()
    const detail = page.locator('.project-detail')
    await expect(detail.locator('h1')).toHaveText(exampleProject.name)
    await expect(detail).toContainText('张工')
    const source = detail.locator('.linear-source')
    await source.locator('summary').click()
    await expect(source).toContainText('2026年第4季度')
    await expect(source).toContainText('李工')
    await expect(source).toContainText('本地另填')
    await page.screenshot({ path: info.outputPath('source-local.png'), scale: 'css' })
    await choose(exampleProject.name)
    await expect(start).toHaveCount(0)
    await preview.getByRole('button', { name: '查看本地项目' }).click()
    await expect(detail.locator('h1')).toHaveText(exampleProject.name)
    await choose(saved.name)
    await start.click()
    await expect(form.getByRole('alert')).toContainText('已有同名')
    await form.getByLabel('项目名称').fill('ＶＩＰ项目')
    await expect(form.getByRole('alert')).toHaveCount(0)
    await form.getByLabel('项目名称').fill('ＶＩＰ已有同名项目')
    await expect(form.getByRole('alert')).toContainText('已有同名')
    await form.getByLabel('导入方式').selectOption('link')
    await form.getByRole('combobox', { name: '本地项目', exact: true }).selectOption(saved.id)
    await expect(form).toContainText(saved.folder)
    await form.getByRole('button', { name: '确认关联' }).click()
    await expect(detail.locator('h1')).toHaveText(saved.name)
    await expect(detail).toContainText('本地备注')
    const snapshot = await page.evaluate(async () => {
      await window.workpack.disconnectLinear()
      return window.workpack.snapshot()
    })
    expect(snapshot.projects).toHaveLength(2)
    const linked = snapshot.projects.find(item => item.id === saved.id)!
    expect({ ...linked, linear: undefined }).toEqual({ ...saved, linear: undefined })
    expect(linked.linear?.externalId).toBe('project-next')
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main', { hasText: saved.name }).click()
    await source.locator('summary').click()
    await expect(source).toContainText('交付组')
    await expect(source).toContainText('未关联')
    expect(fs.readdirSync(projects)).toHaveLength(2)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
