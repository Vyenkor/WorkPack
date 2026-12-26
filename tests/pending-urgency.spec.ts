import { header, chooseColumn, setGroup, setStatus } from './header-controls'
import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localDateInput } from '../src/shared/model'

test('待处理按有效紧急程度和来源筛选，保留普通与快捷视图', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-pending-urgency-'))
  const launch = () => _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  let app = await launch()
  try {
    let page = await app.firstWindow()
    const today = localDateInput()
    await page.evaluate(async deadline => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '紧急项目', customer: '客户', owner: '负责人', contact: '', note: '', urgency: 'high' })
      const other = await api.saveProject({ name: '普通项目', customer: '客户', owner: '负责人', contact: '', note: '', urgency: 'none' })
      for (const [id, name, urgency] of [
        [projectId, '继承事项', 'inherit'], [projectId, '独立紧急事项', 'urgent'],
        [projectId, '独立未设事项', 'none'], [other, '继承未设事项', 'inherit']
      ] as const) {
        const eventId = await api.createLibraryEvent({ projectId: id, name, owner: '张工', deadline, urgency })
        await api.saveItem({ eventId, name: name + '文件', note: '' })
      }
    }, today)
    await page.reload()
    let nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: /待处理/ }).click()
    const rows = page.locator('.pending-row')
    await expect(rows).toHaveCount(4)
    await chooseColumn(page, '更多筛选', '未设置')
    await expect(rows).toHaveCount(2)
    await chooseColumn(page, '更多筛选', '继承项目')
    await expect(rows).toHaveCount(2)
    await chooseColumn(page, '更多筛选', '独立设置')
    await expect(rows).toHaveCount(2)
    await chooseColumn(page, '更多筛选', '高')
    await chooseColumn(page, '资料截止', '今天到期')
    await setGroup(page, 'deadline')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('继承事项文件')
    await expect.poll(() => page.evaluate(async () => (await window.workpack.snapshot()).pendingView.filter.urgency)).toBe('high')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await header(page, '更多筛选').click()
      const box = await page.locator('.pending-more .action-menu-panel').boundingBox()
      expect(box!.x + box!.width).toBeLessThanOrEqual(width)
      expect(await page.locator('.pending-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`pending-urgency-${width}.png`), scale: 'css' })
      await page.keyboard.press('Escape')
    }
    const source = path.join(root, '准备文件.docx')
    fs.writeFileSync(source, '测试文件')
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    await page.evaluate(async () => {
      const project = (await window.workpack.snapshot()).projects.find(p => p.name === '紧急项目')!
      const item = project.events.find(e => e.name === '继承事项')!.items[0]
      await window.workpack.importAttachments(item.id)
    })
    await page.reload()
    await nav.getByRole('button', { name: /待处理/ }).click()
    await expect(header(page, '更多筛选')).toHaveText('今天到期、高')
    await setStatus(page, '未完成')
    await rows.first().click()
    const prep = page.locator('.event-drawer').getByRole('checkbox', { name: '准备文件' })
    await prep.check()
    await expect(rows).toHaveCount(0)
    await prep.uncheck()
    await expect(rows).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(header(page, '更多筛选')).toHaveText('今天到期、高')
    await nav.getByRole('button', { name: '工作台' }).click()
    await page.locator('.overview-row').filter({ hasText: '待准备文件' }).click()
    await expect(header(page, '更多筛选')).toHaveText('更多筛选')
    await expect(rows).toHaveCount(4)
    await chooseColumn(page, '更多筛选', '紧急')
    await expect(rows).toHaveCount(1)
    await nav.getByRole('button', { name: '文件库' }).click()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(header(page, '更多筛选')).toHaveText('紧急')
    await page.getByRole('button', { name: '取消筛选 待准备文件' }).click()
    await expect(header(page, '更多筛选')).toHaveText('今天到期、高')
    await expect(header(page, '资料截止')).toHaveCount(0)
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: /待处理/ }).click()
    await expect(header(page, '更多筛选')).toHaveText('今天到期、高')
    await page.getByRole('button', { name: '清除筛选', exact: true }).click()
    await expect(header(page, '更多筛选')).toHaveText('更多筛选')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
