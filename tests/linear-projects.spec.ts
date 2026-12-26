import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exampleProject, identity } from './linear-fixtures'

test('分批查看 Linear 项目和关联客户，保留同名、日期精度、失败重试和取消', async ({}, info) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-project-preview-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: directory } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ net, dialog, BrowserWindow }, { project, identity }) => {
      BrowserWindow.getAllWindows()[0].setContentSize(1050, 700)
      let failed = false
      const respond = (data: object) => Response.json({ data: { ...identity, ...data } })
      const batch = (nodes: unknown[], endCursor: string | null) => ({ nodes, pageInfo: { hasNextPage: !!endCursor, endCursor } })
      Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async () => ({ response: 1 }) })
      Object.defineProperty(net, 'fetch', { configurable: true, value: async (_url: string, init: RequestInit) => {
        const { query, variables } = JSON.parse(String(init.body))
        if (query.startsWith('query WorkPackIdentity')) return respond({})
        if (query.startsWith('query WorkPackProjects')) {
          const target = variables.filter?.name?.containsIgnoreCase
          if (target === '取消') return new Promise((_resolve, reject) => {
            init.signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })
          if (target === '不存在') return respond({ projects: batch([], null) })
          if (variables.after === 'next') {
            if (!failed) { failed = true; return new Response('', { status: 503 }) }
            return respond({ projects: batch([project, { ...project, id: 'project-two', lead: null }], null) })
          }
          return respond({ projects: batch([project], 'next') })
        }
        if (query.startsWith('query WorkPackProjectCustomers')) {
          if (variables.projectId !== project.id) return new Response('', { status: 403 })
          const customer = { id: 'cust-001', name: '培训中心', archivedAt: null }
          const first = { project: { id: project.id }, customer }
          const second = { ...first, customer: { ...customer, id: 'cust-002' } }
          return respond({ customerNeeds: variables.after ? batch([first, second], null) : batch([first], 'more') })
        }
        throw new Error('Unexpected request')
      } })
    }, { project: exampleProject, identity })
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await page.evaluate(() => window.workpack.connectLinear({ key: 'synthetic-preview-key', remember: false }))
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('tab', { name: 'Linear' }).click()
    await page.getByRole('button', { name: '查看项目' }).click()
    const panel = page.getByRole('region', { name: 'Linear 项目' })
    const rows = panel.getByRole('button', { name: /培训室改造/ })
    const search = panel.getByRole('searchbox')
    await expect(rows).toHaveCount(1)
    await panel.getByRole('button', { name: '加载更多项目' }).click()
    await expect(panel.getByRole('alert')).toContainText('稍后重试')
    await expect(rows).toHaveCount(1)
    await panel.getByRole('button', { name: '重试' }).click()
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(1)).toBeFocused()
    await rows.nth(1).click()
    await expect(panel.getByRole('alert')).toContainText('读取权限')
    await expect(panel.getByRole('heading', { name: '培训室改造' })).toBeVisible()
    const back = panel.getByRole('button', { name: '返回项目列表' })
    await back.click()
    await expect(rows.nth(1)).toBeFocused()
    await rows.first().click()
    await expect(panel).toContainText('2026年第4季度')
    await expect(panel).not.toContainText('10月1日')
    await expect(panel).toContainText('2027年2月3日')
    await panel.getByRole('button', { name: '加载更多客户' }).click()
    await expect(panel.getByText(/培训中心/)).toHaveCount(2)
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('projects-' + width + '.png'), scale: 'css' })
    }
    await back.click()
    await search.fill('不存在')
    const allowed = await search.evaluate(input => input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })
    ))
    expect(allowed).toBe(true)
    await expect(rows).toHaveCount(2)
    await search.press('Enter')
    await expect(panel.getByRole('status')).toContainText('没有找到')
    await search.fill('取消')
    await search.press('Enter')
    await panel.getByRole('button', { name: '取消读取' }).click()
    await expect(panel.getByRole('alert')).toContainText('已取消')
    await panel.getByRole('button', { name: '返回连接' }).click()
    await expect(page.getByRole('button', { name: '查看项目' })).toBeFocused()
    expect((await page.evaluate(() => window.workpack.snapshot())).projects).toHaveLength(0)
  } finally {
    await app.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
