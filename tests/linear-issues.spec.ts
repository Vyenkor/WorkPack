import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exampleIssue, exampleProject, identity } from './linear-fixtures'

test('查看项目关联的 Linear 事项，按编号区分同名、翻页重试和取消，预览期间不建事项', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-preview-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ net, dialog, BrowserWindow }, { project, issue, identity }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1050, 700)
      const batch = (nodes: unknown[], next: string | null = null) => ({ nodes, pageInfo: { hasNextPage: Boolean(next), endCursor: next } })
      const respond = (extra: object) => Response.json({ data: { ...identity, ...extra } })
      let failed = false
      let cancelled = false
      Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async () => ({ response: 1 }) })
      Object.defineProperty(net, 'fetch', { configurable: true, value: async (_url: string, init: RequestInit) => {
        const { query, variables } = JSON.parse(String(init.body))
        if (query.startsWith('query WorkPackIdentity')) return respond({})
        if (query.startsWith('query WorkPackProjects')) return respond({ projects: batch([project]) })
        if (!query.startsWith('query WorkPackProjectIssues') || variables.filter.project.id.eq !== project.id) {
          throw new Error('Unexpected query')
        }
        const term = variables.filter?.title?.containsIgnoreCase
        if (term === '不存在') return respond({ issues: batch([]) })
        if (term === '取消') {
          if (cancelled) return respond({ issues: batch([issue]) })
          return new Promise((_resolve, reject) => {
            init.signal!.addEventListener('abort', () => {
              cancelled = true
              reject(new Error('aborted'))
            }, { once: true })
          })
        }
        if (variables.after === 'more') {
          if (!failed) { failed = true; return new Response('', { status: 503 }) }
          return respond({ issues: batch([issue, { ...issue, id: 'issue2', identifier: 'WP-22', priority: 0,
            dueDate: null, assignee: null, description: null }]) })
        }
        return respond({ issues: batch([issue, { ...issue, id: 'other', project: { id: 'unrelated' } }], 'more') })
      } })
    }, { project: exampleProject, issue: exampleIssue, identity })
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    const project = await page.evaluate(async () => {
      const api = window.workpack
      await api.connectLinear({ key: 'synthetic-readonly-key', remember: false })
      const remote = (await api.linearProjects({ search: '', after: null })).items[0]
      await api.importLinearProject({
        workspaceId: 'work1', externalId: remote.id, updatedAt: remote.updatedAt, customerId: null, action: 'create',
        values: { name: remote.name, owner: '王工', customer: '实训中心', plannedStart: '', targetDate: '', urgency: 'high' }
      })
      return (await api.snapshot()).projects[0]
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main', { hasText: project.name }).click()
    const open = page.getByRole('button', { name: 'Linear 事项', exact: true })
    await open.click()
    const panel = page.getByRole('dialog', { name: 'Linear 事项' })
    const search = panel.getByRole('searchbox')
    const first = panel.getByRole('button', { name: /WP-21/ })
    const second = panel.getByRole('button', { name: /WP-22/ })
    await expect(search).toBeFocused()
    await expect(first).toHaveCount(1)
    await expect(panel).toContainText('已读取 1 项')
    await panel.getByRole('button', { name: '加载更多事项' }).click()
    await expect(panel.getByRole('alert')).toContainText('稍后重试')
    await expect(first).toHaveCount(1)
    await panel.getByRole('button', { name: '重试' }).click()
    await expect(second).toBeFocused()
    await expect(panel).toContainText('已读取 2 项')
    await second.press('Enter')
    await expect(panel.locator('dt', { hasText: '紧急程度' }).locator('+ dd')).toHaveText('未设置')
    await expect(panel).not.toContainText('继承项目')
    await expect(panel).toContainText('未设截止')
    await first.click()
    await expect(first).toHaveAttribute('aria-expanded', 'true')
    await expect(panel).toContainText('陈工')
    await expect(panel).toContainText('核对清单并交给客户签字')
    await expect(panel).toContainText('2027年1月15日')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w,h]) => BrowserWindow.getAllWindows()[0].setContentSize(w,h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('issue-preview-' + width + '.png'), scale: 'css' })
    }
    await search.fill('不存在')
    await search.press('Enter')
    await expect(panel.getByRole('status')).toHaveText('没有匹配的事项')
    await search.fill('取消')
    await search.press('Enter')
    await panel.getByRole('button', { name: '取消读取' }).click()
    await expect(panel.getByRole('alert')).toContainText('已取消')
    await panel.getByRole('button', { name: '重试' }).click()
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await expect(first).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()
    expect(await page.evaluate(async () => (await window.workpack.snapshot()).projects[0])).toEqual(project)
    expect(fs.readdirSync(project.folder)).toEqual(['.workpack-project.json'])
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
