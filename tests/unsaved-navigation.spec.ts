import { answerConfirmation } from './action-confirmation'
import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exampleIssue, exampleProject, identity } from './linear-fixtures'
import { recordMessageBoxes } from './native-dialog'

const secondIssue = { ...exampleIssue, id: 'issue2', identifier: 'WP-22', title: '资料移交', dueDate: null }

async function launchApp(withSecondProject = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-unsaved-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const app = await _electron.launch({ executablePath: require('electron') as string, args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  const page = await app.firstWindow()
  await app.evaluate(({ net, dialog, BrowserWindow }, config) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1280, 800)
    Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [config.projects] }) })
    const batch = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } })
    const project = { id: config.project.id, name: config.project.name }
    const changedIssue = { ...config.issue, project, title: '签收文件复核', dueDate: '2028-02-29' }
    const changedSecond = { ...config.secondIssue, project, title: '资料移交核对' }
    const changedProject = { ...config.project, archivedAt: null, trashed: false, name: '培训室改造二期', lead: { id: 'engineer3', displayName: '宋工' } }
    Object.defineProperty(net, 'fetch', { configurable: true, value: async (_url: string, init: RequestInit) => {
      const { query, variables } = JSON.parse(String(init.body)) as { query: string; variables: { issueId?: string } }
      if (query.startsWith('query WorkPackIdentity')) return Response.json({ data: config.identity })
      if (query.startsWith('query WorkPackProjects')) return Response.json({ data: { ...config.identity, projects: batch([config.project]) } })
      if (query.startsWith('query WorkPackProjectIssues')) return Response.json({ data: { ...config.identity, issues: batch([config.issue, config.secondIssue]) } })
      if (query.startsWith('query WorkPackLinkedIssue')) {
        return Response.json({ data: { ...config.identity, issues: batch([variables.issueId === config.issue.id ? changedIssue : changedSecond]) } })
      }
      if (query.startsWith('query WorkPackLinkedProject')) return Response.json({ data: { ...config.identity, projects: batch([changedProject]) } })
      throw new Error('Unexpected request: ' + query.slice(0, 48))
    } })
  }, { projects, project: exampleProject, issue: exampleIssue, secondIssue, identity })
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  const dialogs = await recordMessageBoxes(app)
  await page.evaluate(async withSecondProject => {
    const api = window.workpack
    await api.chooseStorageLocation('project')
    await api.connectLinear({ key: 'synthetic-unsaved-guards', remember: false })
    const remote = (await api.linearProjects({ search: '', after: null })).items[0]
    const projectId = await api.importLinearProject({
      workspaceId: 'work1', externalId: remote.id, updatedAt: remote.updatedAt, customerId: null, action: 'create',
      values: { name: remote.name, owner: '李工', customer: '学校', plannedStart: '', targetDate: '', urgency: 'normal' }
    })
    const { previewId, items } = await api.linearIssues({ projectId, after: null, search: '' })
    await api.importLinearIssues({
      projectId, previewId,
      selections: items.map(item => ({
        externalId: item.id, updatedAt: item.updatedAt,
        values: { name: item.title, owner: '本地经办人', deadline: item.dueDate ?? '', urgency: item.urgency ?? 'inherit' }
      }))
    })
    await api.closeLinearIssues(previewId)
    if (withSecondProject) {
      const other = await api.saveProject({ name: '设备交付', owner: '王工', customer: '学校', contact: '', note: '' })
      await api.createLibraryEvent({ projectId: other, name: '跨项目目标事项' })
    }
  }, withSecondProject)
  await page.reload()
  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await page.locator('.project-card-main', { hasText: exampleProject.name }).click()
  await expect(page.locator('.project-detail h1')).toHaveText(exampleProject.name)
  return { app, page, dialogs, root }
}

async function openDirtyIssueDrawer(page: Awaited<ReturnType<typeof launchApp>>['page']) {
  await page.locator('.event-card', { hasText: 'WP-21' }).click()
  const drawer = page.locator('.event-drawer')
  const panel = drawer.locator('.issue-source')
  await panel.locator('summary').click()
  await panel.getByRole('button', { name: '预览更新' }).click()
  const form = panel.getByRole('form', { name: '确认 Linear 事项更新' })
  await expect(form).toBeVisible()
  const follow = (field: string) => form.getByRole('checkbox', { name: field + '跟随 Linear' })
  await expect(follow('经办人')).not.toBeChecked()
  await follow('经办人').check()
  return { drawer, form, follow }
}

test('同项目切换事项先确认未保存的来源勾选，取消保留表单，重开同一事项不提示', async () => {
  const { app, page, dialogs, root } = await launchApp()
  try {
    const { drawer, follow } = await openDirtyIssueDrawer(page)
    await expect(page.locator('#event-drawer-title')).toHaveText('验收文件确认')

    // Switch to another matter in the same project: one prompt, cancel keeps the drawer and the checkbox.
    await page.locator('.event-card', { hasText: 'WP-22' }).dispatchEvent('click')
    await expect.poll(() => dialogs.unsaved()).toHaveLength(1)
    const first = (await dialogs.unsaved())[0]
    expect(first.buttons).toEqual(['继续编辑', '放弃修改'])
    expect(first.defaultId).toBe(0)
    expect(first.cancelId).toBe(0)
    expect(first.detail).toContain('事项「验收文件确认」')
    expect(first.detail).toContain('经办人')
    expect(first.response).toBe(0)
    await expect(page.locator('#event-drawer-title')).toHaveText('验收文件确认')
    await expect(follow('经办人')).toBeChecked()

    // Re-opening the same matter keeps the form without a prompt.
    await page.locator('.event-card', { hasText: 'WP-21' }).dispatchEvent('click')
    await expect(page.locator('#event-drawer-title')).toHaveText('验收文件确认')
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
    expect(await dialogs.unsaved()).toHaveLength(1)
    await expect(follow('经办人')).toBeChecked()

    // Confirming discards the drawer edits and replaces the matter.
    await dialogs.push(1)
    await page.locator('.event-card', { hasText: 'WP-22' }).dispatchEvent('click')
    await expect.poll(() => dialogs.unsaved()).toHaveLength(2)
    expect((await dialogs.unsaved())[1].response).toBe(1)
    await expect(page.locator('#event-drawer-title')).toHaveText('资料移交')
    await expect(drawer).toBeVisible()
  } finally {
    await app.close()
    if (path.basename(root).startsWith('wp-unsaved-')) fs.rmSync(root, { recursive: true, force: true })
  }
})

test('跨项目打开事项时先保护当前抽屉，取消不会提前切换项目', async () => {
  const { app, page, dialogs, root } = await launchApp(true)
  try {
    const { follow } = await openDirtyIssueDrawer(page)
    // Exercise the navigation handler even though normal keyboard input is disabled behind the drawer.
    const search = page.locator('.topbar input[type=search]')
    await expect(search).toBeDisabled()
    const selectOther = () => search.evaluate((input: HTMLInputElement) => {
      input.value = '跨项目目标事项'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await selectOther()
    await expect.poll(() => dialogs.unsaved()).toHaveLength(1)
    await expect(page.locator('.project-heading')).toHaveText(exampleProject.name)
    await expect(follow('经办人')).toBeChecked()
    await dialogs.push(1)
    await selectOther()
    await expect(page.locator('.project-heading')).toHaveText('设备交付')
    await expect(page.locator('#event-drawer-title')).toHaveText('跨项目目标事项')
    expect(await dialogs.unsaved()).toHaveLength(2)
  } finally {
    await app.close()
    if (path.basename(root).startsWith('wp-unsaved-')) fs.rmSync(root, { recursive: true, force: true })
  }
})

test('项目来源与事项来源同时修改时只确认一次，取消保留两处勾选', async () => {
  const { app, page, dialogs, root } = await launchApp()
  try {
    // Dirty the project source compare.
    const projectPanel = page.locator('.project-detail .linear-source')
    await projectPanel.locator('summary').click()
    await projectPanel.getByRole('button', { name: '预览更新' }).click()
    const projectForm = projectPanel.getByRole('form', { name: '确认 Linear 项目更新' })
    await expect(projectForm).toBeVisible()
    const followProject = (field: string) => projectForm.getByRole('checkbox', { name: field + '跟随 Linear' })
    await expect(followProject('负责人')).toBeChecked()
    await followProject('负责人').uncheck()

    const { follow } = await openDirtyIssueDrawer(page)

    // Leaving the page asks once and lists both unsaved edits.
    await page.locator('.sidebar button').filter({hasText: '工作台'}).dispatchEvent('click')
    await expect.poll(() => dialogs.unsaved()).toHaveLength(1)
    const prompt = (await dialogs.unsaved())[0]
    expect(prompt.detail).toContain('事项「验收文件确认」')
    expect(prompt.detail).toContain('项目「培训室改造」')
    expect(prompt.response).toBe(0)
    await expect(page.locator('.project-detail h1')).toHaveText(exampleProject.name)
    await expect(follow('经办人')).toBeChecked()
    await expect(projectPanel.locator('input[aria-label="负责人跟随 Linear"]')).not.toBeChecked()

    // A native window close also covers both editors in a single prompt.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await expect.poll(dialogs.unsaved).toHaveLength(2)
    const closing = (await dialogs.unsaved())[1]
    expect(closing.detail).toContain('事项「验收文件确认」')
    expect(closing.detail).toContain('项目「培训室改造」')
    await expect(follow('经办人')).toBeChecked()
    await expect(projectPanel.locator('input[aria-label="负责人跟随 Linear"]')).not.toBeChecked()

    // Accepting navigates away.
    await dialogs.push(1)
    await page.locator('.sidebar button').filter({hasText: '工作台'}).dispatchEvent('click')
    await expect.poll(() => dialogs.unsaved()).toHaveLength(3)
    expect((await dialogs.unsaved())[2].response).toBe(1)
    await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeVisible()
  } finally {
    await app.close()
    if (path.basename(root).startsWith('wp-unsaved-')) fs.rmSync(root, { recursive: true, force: true })
  }
})

test('删除事项与删除项目时先保护脏抽屉，再走删除范围确认', async () => {
  const { app, page, dialogs, root } = await launchApp()
  try {
    const { drawer, follow } = await openDirtyIssueDrawer(page)

    // Deleting the open matter asks for the unsaved edits first; cancelling aborts the deletion.
    await drawer.getByRole('button', { name: '事项操作' }).click()
    await drawer.getByRole('button', { name: '删除事项', exact: true }).click()
    await expect.poll(() => dialogs.unsaved()).toHaveLength(1)
    expect((await dialogs.unsaved())[0].detail).toContain('事项「验收文件确认」')
    expect((await dialogs.unsaved())[0].response).toBe(0)
    await expect(drawer).toBeVisible()
    await expect(follow('经办人')).toBeChecked()
    await expect(page.locator('.event-card')).toHaveCount(2)

    // Accepting the unsaved prompt still requires the delete-scope confirmation.
    await dialogs.push(1)
    await drawer.getByRole('button', { name: '事项操作' }).click()
    await drawer.getByRole('button', { name: '删除事项', exact: true }).click()
    const business = await answerConfirmation(page)
    await expect.poll(() => dialogs.unsaved()).toHaveLength(2)
    expect((await dialogs.unsaved())[1].response).toBe(1)
    expect(business).toContain('删除事项「验收文件确认」')
    await expect(drawer).toHaveCount(0)
    await expect(page.locator('.event-card')).toHaveCount(1)

    // A dirty drawer under the project is protected when the project itself is deleted.
    await page.locator('.event-card', { hasText: 'WP-22' }).click()
    const panel = drawer.locator('.issue-source')
    await panel.locator('summary').click()
    await panel.getByRole('button', { name: '预览更新' }).click()
    const form = panel.getByRole('form', { name: '确认 Linear 事项更新' })
    await expect(form).toBeVisible()
    await form.getByRole('checkbox', { name: '经办人跟随 Linear' }).check()

    await page.locator('.heading-actions button[aria-label="项目操作"]').dispatchEvent('click')
    await page.locator('.heading-actions .danger').dispatchEvent('click')
    await expect.poll(() => dialogs.unsaved()).toHaveLength(3)
    expect((await dialogs.unsaved())[2].detail).toContain('事项「资料移交」')
    expect((await dialogs.unsaved())[2].response).toBe(0)
    await expect(drawer).toBeVisible()
    await expect(page.locator('.project-detail')).toHaveCount(1)

    await dialogs.push(1)
    await page.locator('.heading-actions button[aria-label="项目操作"]').dispatchEvent('click')
    await page.locator('.heading-actions .danger').dispatchEvent('click')
    const projectBusiness = await answerConfirmation(page)
    await expect.poll(() => dialogs.unsaved()).toHaveLength(4)
    expect((await dialogs.unsaved())[3].response).toBe(1)
    expect(projectBusiness).toContain('事项、清单及附件记录将被删除')
    await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
    await expect(page.locator('.project-card')).toHaveCount(0)
    expect(await dialogs.unsaved()).toHaveLength(4)
  } finally {
    await app.close()
    if (path.basename(root).startsWith('wp-unsaved-')) fs.rmSync(root, { recursive: true, force: true })
  }
})
