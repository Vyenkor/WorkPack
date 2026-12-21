import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'
import { exampleIssue, exampleProject, identity } from './linear-fixtures'

for (const partial of [true, false]) test(partial
  ? 'Linear 部分导入失败时保护未保存的修改，明确完成后直接关闭'
  : '勾选跨页的 Linear 事项，核对日期和默认值，失败后重试并在日历与离线清单中查看', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-import-issues-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    const today = await page.evaluate(() => {
      const now = new Date()
      return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(number => String(number).padStart(2, '0')).join('-')
    })
    await app.evaluate(({ net, dialog, BrowserWindow }, { project, issue, identity, today }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1050, 700)
      const batch = (nodes: unknown[], next: string | null = null) => ({ nodes, pageInfo: { hasNextPage: !!next, endCursor: next } })
      const respond = (extra: object) => Response.json({ data: { ...identity, ...extra } })
      const show = dialog.showMessageBox
      Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async () => {
        Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: show })
        return { response: 1 }
      } })
      Object.defineProperty(net, 'fetch', { configurable: true, value: async (_url: string, init: RequestInit) => {
        const { query, variables } = JSON.parse(String(init.body))
        if (query.startsWith('query WorkPackIdentity')) return respond({})
        if (query.startsWith('query WorkPackProjects')) return respond({ projects: batch([project]) })
        if (!query.startsWith('query WorkPackProjectIssues') || variables.filter.project.id.eq !== project.id) throw new Error('Unexpected query')
        if (variables.after === 'more') return respond({ issues: batch([
          { ...issue, identifier: 'WP-23', id: 'later', dueDate: null, assignee: null, priority: 0 }
        ]) })
        return respond({ issues: batch([
          { ...issue, dueDate: today, state: { id: 'finished', name: '已完成', type: 'completed' } },
          { ...issue, identifier: 'WP-22', id: 'unselected', title: '暂不导入的资料' }
        ], 'more') })
      } })
    }, { project: exampleProject, issue: exampleIssue, identity, today })
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    const project = await page.evaluate(async () => {
      const api = window.workpack
      await api.connectLinear({ key: 'synthetic-readonly-key', remember: false })
      const remote = (await api.linearProjects({ search: '', after: null })).items[0]
      await api.importLinearProject({
        workspaceId: 'work1', externalId: remote.id, updatedAt: remote.updatedAt, customerId: null, action: 'create',
        values: { name: remote.name, owner: '王工', customer: '实训中心', plannedStart: '', targetDate: '', urgency: 'high' }
      })
      const local = (await api.snapshot()).projects[0]
      await api.createLibraryEvent({ projectId: local.id, name: '已有事项', date: '2025-06-01' })
      return local
    })
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main', { hasText: project.name }).click()
    const searchMatters = page.getByRole('searchbox', { name: '搜索项目事项' })
    await searchMatters.fill('已有事项')
    await expect(page.locator('.event-card')).toHaveCount(1)
    const open = page.getByRole('button', { name: 'Linear 事项', exact: true })
    await open.click()
    const panel = page.getByRole('dialog', { name: 'Linear 事项' })
    const first = panel.getByRole('checkbox', { name: /WP-21/ })
    const later = panel.getByRole('checkbox', { name: /WP-23/ })
    const review = panel.getByRole('button', { name: '核对并导入' })
    await expect(review).toBeDisabled()
    await first.check()
    page.once('dialog', dialog => dialog.dismiss())
    await page.keyboard.press('Escape')
    await expect(first).toBeChecked()
    page.once('dialog', dialog => dialog.dismiss())
    await panel.getByRole('button', { name: '搜索', exact: true }).click()
    await expect(first).toBeChecked()
    await panel.getByRole('button', { name: '加载更多事项' }).click()
    await later.check()
    await expect(first).toBeChecked()
    await expect(panel.getByRole('checkbox', { name: /WP-22/ })).not.toBeChecked()
    await review.click()
    const one = panel.getByRole('group', { name: 'WP-21' })
    const two = panel.getByRole('group', { name: 'WP-23' })
    await expect(one.getByLabel('事项名称')).toBeFocused()
    await expect(one.getByLabel('资料截止日期')).toHaveValue(today)
    await expect(one.getByLabel('经办人')).toHaveValue('陈工')
    await expect(two.getByLabel('紧急程度')).toHaveValue('inherit')
    await expect(two.getByLabel('资料截止日期')).toHaveValue('')
    await two.getByLabel('事项名称').fill('待排期签收')
    await one.getByLabel('经办人').fill('现场经办')
    await panel.getByRole('button', { name: '返回选择' }).click()
    await expect(review).toBeFocused()
    await review.click()
    await expect(one.getByLabel('经办人')).toHaveValue('现场经办')
    if (partial) {
      const db = new DatabaseSync(path.join(root, 'data', 'workpack-v3.sqlite'))
      try {
        db.exec(`CREATE TRIGGER reject_later BEFORE INSERT ON linear_issue_links
          WHEN NEW.external_id = 'later' BEGIN SELECT RAISE(ABORT, 'test failure'); END`)
      } finally { db.close() }
      await panel.getByRole('button', { name: '确认导入' }).click()
      await expect(panel.getByRole('status')).toHaveText('新增 1 项，跳过 0 项，失败 1 项')
      await expect(panel.getByText(/失败项的修改不会保留/)).toBeVisible()
      await expect(panel.getByRole('button', { name: '重试失败项' })).toBeEnabled()
      const prompts: string[] = []
      page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss() })
      await page.keyboard.press('Escape')
      await expect.poll(() => prompts).toEqual(['有未保存修改，关闭？'])
      await panel.getByRole('button', { name: '完成', exact: true }).click()
      await expect(panel).toHaveCount(0)
      expect(prompts).toHaveLength(1)
      return
    }
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await panel.evaluate(el => [el, ...Array.from(el.querySelectorAll('fieldset, .review-list'))].every(node => node.scrollWidth <= node.clientWidth))).toBe(true)
      await page.screenshot({ path: info.outputPath('issue-confirm-' + width + '.png'), scale: 'css' })
    }
    expect((await page.evaluate(() => window.workpack.snapshot())).projects[0].events.map(event => event.name)).toEqual(['已有事项'])
    // Simulate a disconnected project directory, then retry in place.
    const offline = project.folder + '-offline'
    fs.renameSync(project.folder, offline)
    await panel.getByRole('button', { name: '确认导入' }).click()
    await expect(panel.getByRole('status')).toContainText('失败 2 项')
    fs.renameSync(offline, project.folder)
    await panel.getByRole('button', { name: '重试失败项' }).click()
    await expect(panel.getByRole('status')).toHaveText('新增 2 项，跳过 0 项，失败 0 项')
    await panel.getByRole('button', { name: '完成', exact: true }).click()
    await expect(open).toBeFocused()
    await expect(searchMatters).toHaveValue('')
    await expect(page.locator('.event-card')).toHaveCount(3)
    await searchMatters.fill('ｗｐ-21 现场经办')
    await expect(page.locator('.event-card')).toHaveCount(1)
    await expect(page.locator('.event-card', { hasText: 'WP-21' })).toContainText('未完成')
    await open.click()
    await expect(first).toBeDisabled()
    await expect(panel.getByRole('checkbox', { name: /WP-22/ })).toBeEnabled()
    await page.keyboard.press('Escape')
    const events = await page.evaluate(async projectId => {
      // Reconfirm an already linked row to exercise duplicate receipts and page boundaries.
      const api = window.workpack
      const { previewId, items } = await api.linearIssues({ projectId, search: '', after: null })
      const { id: externalId, updatedAt, title } = items[0]
      for (let i = 0; i < 4; i++) {
        const [result] = await api.importLinearIssues({ projectId, previewId, selections: [
          { externalId, updatedAt, values: { name: title, owner: '', deadline: '', urgency: 'inherit' } }
        ] })
        if (result.status !== 'skipped') throw new Error('Duplicate import was not skipped')
      }
      await api.disconnectLinear()
      return (await api.snapshot()).projects[0].events
    }, project.id)
    expect(events.find(event => event.linear?.identifier === 'WP-21')).toMatchObject({ owner: '现场经办', date: '', deadline: today, items: [] })
    expect(events.find(event => event.linear?.identifier === 'WP-23')).toMatchObject({ date: '', deadline: '', urgency: 'inherit' })
    await page.reload()
    await nav.getByRole('button', { name: '日历' }).click()
    const agenda = page.locator('.calendar-agenda')
    await expect(agenda).toContainText('资料截止')
    await expect(agenda).toContainText('现场经办')
    await expect(agenda).not.toContainText('业务日期')
    await agenda.getByRole('button', { name: /验收文件确认 资料截止/ }).click()
    const source = page.locator('.event-drawer .issue-source')
    await source.locator('summary').click()
    await expect(source).toContainText('WP-21')
    await expect(source).toContainText('陈工')
    await expect(source).toContainText('已完成')
    await expect(source).toContainText('核对清单并交给客户签字')
    await page.screenshot({ path: info.outputPath('issue-offline.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await agenda.getByRole('button', { name: /未排期 1/ }).click()
    await expect(agenda).toContainText('待排期签收')
    await expect(agenda).not.toContainText('暂不导入的资料')

    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main', { hasText: project.name }).click()
    await page.locator('.linear-source > summary').click()
    const toggle = page.getByRole('button', { name: '事项导入记录' })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.focus()
    await page.keyboard.press('Enter')
    const history = page.getByRole('region', { name: '事项导入记录' })
    const batches = history.locator('summary')
    await expect(batches).toHaveCount(5)
    await expect(batches.first()).toContainText('跳过 1 项')
    await batches.first().click()
    await expect(history.getByRole('listitem')).toContainText('已导入当前项目')
    await batches.first().click()
    await history.getByRole('button', { name: '加载更早记录' }).click()
    await expect(batches).toHaveCount(6)
    await expect(batches.last()).toBeFocused()
    const retried = batches.nth(4)
    await expect(retried).toContainText('重试失败项')
    await expect(retried).toContainText('新增 2 项，跳过 0 项，失败 0 项')
    await expect(batches.last()).toContainText('确认导入')
    await expect(batches.last()).toContainText('新增 0 项，跳过 0 项，失败 2 项')
    await retried.click()
    await batches.last().click()
    const records = history.getByRole('listitem')
    await expect(records).toHaveCount(4)
    await expect(records.nth(0)).toContainText('WP-21')
    await expect(records.nth(0)).toContainText('本地另填经办人')
    await expect(records.nth(1)).toContainText('本地另填事项名称')
    await expect(records.nth(3)).toContainText('未保存')
    await expect(history).not.toContainText('WP-22')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await history.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
      expect(await records.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth))).toBe(true)
      await page.screenshot({ path: info.outputPath('import-history-' + width + '.png'), scale: 'css' })
    }
    await toggle.click()
    await expect(history).toHaveCount(0)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
