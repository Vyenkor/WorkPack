import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exampleIssue, exampleProject, identity } from './linear-fixtures'

test('更新来源事项，保留本地业务日期、模板、待办和产出，归属变化时提示核对', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-issue-refresh-'))
  const outputFile = path.join(root, '培训记录.pdf')
  const bytes = Buffer.from('example output for local tests')
  fs.writeFileSync(outputFile, bytes)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow, net, dialog }, { project, issue, identity, outputFile }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1050, 700)
      let reads = 0
      const changed = { ...issue, title: '签收文件复核', dueDate: '2028-02-29', description: '请保留两份原件',
        priority: 0, state: { id: 's2', name: '已完成', type: 'completed' }, updatedAt: '2027-01-18T03:04:05.000Z',
        project: { id: project.id, name: project.name }, assignee: { id: 'engineer3', displayName: '宋工' } }
      const batch = (nodes: unknown[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } })
      const reply = (extra: object) => Response.json({ data: { ...identity, ...extra } })
      const show = dialog.showMessageBox
      Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async () => {
        Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: show })
        return { response: 1 }
      } })
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [outputFile] }) })
      Object.defineProperty(net, 'fetch', { configurable: true, value: async (_url: string, init: RequestInit) => {
        const { query, variables } = JSON.parse(String(init.body))
        if (query.startsWith('query WorkPackIdentity')) return reply({})
        if (query.startsWith('query WorkPackProjects')) return reply({ projects: batch([project]) })
        if (query.startsWith('query WorkPackProjectIssues')) return reply({ issues: batch([issue]) })
        if (!query.startsWith('query WorkPackLinkedIssue') || variables.issueId !== issue.id) throw new Error('Unexpected request')
        reads++
        if (reads === 4) return reply({ issues: batch([{ ...changed, project: { id: 'other', name: '另一项目' } }]) })
        if (reads === 5) return reply({ issues: batch([{ ...changed, archivedAt: changed.updatedAt }]) })
        if (reads === 6) return reply({ issues: batch([]) })
        if (reads === 7) return new Response('', { status: 403 })
        if (reads === 8) return new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
        })
        return reply({ issues: batch([changed]) })
      } })
    }, { project: exampleProject, issue: exampleIssue, identity, outputFile })
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    const initial = await page.evaluate(async () => {
      const api = window.workpack
      await api.connectLinear({ key: 'synthetic-issue-refresh', remember: false })
      const remote = (await api.linearProjects({ search: '', after: null })).items[0]
      const projectId = await api.importLinearProject({
        workspaceId: 'work1', externalId: remote.id, updatedAt: remote.updatedAt, customerId: null, action: 'create',
        values: { name: remote.name, owner: '李工', customer: '学校', plannedStart: '', targetDate: '', urgency: 'normal' }
      })
      const { previewId, items } = await api.linearIssues({ projectId, after: null, search: '' })
      const issue = items[0]
      await api.importLinearIssues({ projectId, previewId, selections: [{
        externalId: issue.id, updatedAt: issue.updatedAt,
        values: { name: issue.title, owner: '本地经办人', deadline: issue.dueDate!, urgency: issue.urgency }
      }] })
      await api.closeLinearIssues(previewId)
      await api.saveLibraryFile({ name: '签收文件', purpose: '请对照清单', categoryId: null })
      const snap = await api.snapshot()
      const event = snap.projects[0].events[0]
      await api.updateEvent({ ...event, date: '2027-01-10', addTemplateIds: [snap.templates[0].id] })
      const item = (await api.snapshot()).projects[0].events[0].items[0]
      await api.saveDocumentTask({ itemId: item.id, name: '委托人签字' })
      await api.importOutput(item.id, null)
      return api.snapshot()
    })
    expect(initial.outputs).toHaveLength(1)
    const local = initial.projects[0].events[0]
    const savedFile = path.join(initial.projects[0].folder, initial.outputs[0].path)
    expect(fs.readFileSync(savedFile)).toEqual(bytes)
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main', { hasText: exampleProject.name }).click()
    await page.locator('.event-card', { hasText: 'WP-21' }).click()
    const panel = page.locator('.event-drawer .issue-source')
    await panel.locator('summary').click()
    const read = panel.getByRole('button', { name: '预览更新' })
    const form = panel.getByRole('form', { name: '确认 Linear 事项更新' })
    const update = form.getByRole('button', { name: '确认更新' })
    const follow = (field: string) => form.getByRole('checkbox', { name: field + '跟随 Linear' })
    const snapshot = () => page.evaluate(() => window.workpack.snapshot())
    await read.click()
    await expect(form).toBeFocused()
    await expect(follow('经办人')).not.toBeChecked()
    await expect(follow('资料截止日期')).toBeChecked()
    await expect(form).toContainText('跟随后继承项目')
    await form.getByText('来源说明有更新').click()
    await expect(form).toContainText('请保留两份原件')
    await form.getByRole('button', { name: '取消' }).click()
    await expect(read).toBeFocused()
    expect((await snapshot()).projects[0].events[0]).toEqual(local)
    await read.click()
    await expect(update).toBeEnabled()
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('issue-update-' + width + '.png'), scale: 'css' })
    }
    await update.click()
    await expect(panel.getByRole('status')).toContainText('更新 3 项，保留本地 1 项')
    await expect(page.locator('#event-drawer-title')).toHaveText('签收文件复核')
    expect((await snapshot()).projects[0].events[0]).toEqual({ ...local, name: '签收文件复核', deadline: '2028-02-29', urgency: 'inherit' })
    await read.click()
    await follow('经办人').check()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(follow('经办人')).toBeChecked()
    // Trigger navigation directly, even though the drawer makes the top bar inert.
    const prompts: string[] = []
    page.once('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss() })
    await page.locator('.breadcrumb-link').dispatchEvent('click')
    expect(prompts).toEqual(['有未保存修改，关闭？'])
    await expect(follow('经办人')).toBeChecked()
    page.once('dialog', dialog => dialog.dismiss())
    await page.keyboard.press('Escape')
    await expect(follow('经办人')).toBeChecked()
    await update.click()
    await expect(panel.getByRole('status')).toContainText('更新 1 项')
    const kept = await snapshot()
    expect(kept.projects[0].events[0]).toMatchObject({ owner: '宋工', date: local.date, items: local.items })
    expect(kept.outputs).toEqual(initial.outputs)
    for (const message of ['另一项目', '已归档', '暂时无法访问']) {
      await read.click()
      await expect(panel.getByRole('status')).toContainText(message)
    }
    await read.click()
    await expect(panel.getByRole('alert')).toContainText('读取权限')
    await read.click()
    await panel.getByRole('button', { name: '取消读取' }).click()
    await expect(panel.getByRole('alert')).toContainText('取消')
    await page.evaluate(() => window.workpack.disconnectLinear())
    await read.click()
    await expect(panel.getByRole('alert')).toContainText('请先连接')
    expect((await snapshot()).projects[0]).toEqual(kept.projects[0])
    expect(fs.readFileSync(savedFile)).toEqual(bytes)
    await page.keyboard.press('Escape')
    await nav.getByRole('button', { name: '日历' }).click()
    await page.getByLabel('年月', { exact: true }).fill('2028-02')
    await page.locator('[data-date="2028-02-29"]').click()
    const agenda = page.locator('.calendar-agenda')
    await expect(agenda).toContainText('签收文件复核')
    await expect(agenda).toContainText('宋工')
    await expect(agenda.getByRole('checkbox', { name: /委托人签字/ })).not.toBeChecked()
    await page.getByLabel('年月', { exact: true }).fill('2027-01')
    await page.locator('[data-date="2027-01-15"]').click()
    await expect(agenda).not.toContainText('签收文件复核')
    await page.locator('[data-date="2027-01-10"]').click()
    await expect(agenda).toContainText('签收文件复核')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
