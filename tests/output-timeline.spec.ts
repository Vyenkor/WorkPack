import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('产出更新时间范围支持键盘、分组和页签切换', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-output-groups-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const file = path.join(root, '交付文件.docx')
  fs.writeFileSync(file, '交付内容')
  const app = await _electron.launch({ executablePath: require('electron') as string, args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    await expect(page.locator('.settings-modal')).toHaveCount(0)
    const items = await page.evaluate(async () => {
      const api = window.workpack
      await api.saveLibraryFile({ name: '清单', purpose: '', categoryId: null })
      const template = (await api.snapshot()).templates[0]
      const ids: string[] = []
      for (const customer of ['客户甲', '客户乙']) {
        const projectId = await api.saveProject({ name: customer + '项目', customer, contact: '', owner: '负责人', note: '' })
        await api.createLibraryEvent({ projectId, name: '同名事项', templateIds: [template.id], date: '', owner: '' })
        const project = (await api.snapshot()).projects.find(p => p.id === projectId)!
        ids.push(project.events[0].items[0].id)
      }
      return ids
    })
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, file)
    await page.evaluate(async ids => {
      for (const id of ids) await window.workpack.importOutput(id, null)
    }, items)
    await page.reload()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
    await page.getByRole('tab', { name: '产出文件' }).click()
    const panel = page.getByRole('tabpanel', { name: '产出文件' })

    const more = panel.locator('details.output-advanced-filters')
    await more.locator('summary').press('Enter')
    const from = panel.getByLabel('更新开始日期')
    const to = panel.getByLabel('更新结束日期')
    const day = await page.evaluate(() => {
      const d = new Date()
      return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
    })
    const tomorrow = await page.evaluate(() => {
      const d = new Date()
      d.setDate(d.getDate() + 1)
      return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
    })
    await from.fill(tomorrow)
    await to.fill(day)
    await expect(panel.getByRole('alert')).toContainText('开始日期不能晚于结束日期')
    await more.locator('summary').press('Enter')
    await expect(more).toHaveAttribute('open', '')
    await expect(panel.getByRole('alert')).toBeVisible()
    await panel.getByRole('button', { name: '清除更新开始日期' }).click()
    await expect(from).toBeFocused()
    await expect(to).toHaveValue(day)
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await expect(panel.getByRole('button', { name: '清除筛选' })).toHaveCount(0)
    await from.fill(day)
    await expect(panel.locator('tbody tr')).toHaveCount(2)
    await expect(panel.getByRole('columnheader', { name: '更新时间' })).toBeVisible()
    await expect(panel.locator('time')).toHaveCount(2)
    const search = panel.getByRole('searchbox', { name: '搜索产出文件' })
    await search.fill('客户甲项目')
    await expect(panel.locator('tbody tr:not(:has(th))')).toHaveCount(1)
    await search.fill('')
    await more.locator('summary').press('Enter')
    await expect(more.locator('summary')).toContainText('日期')
    await panel.getByRole('group', { name: '产出分组' }).getByRole('button', { name: '项目' }).click()
    await page.getByRole('tab', { name: '模板文件' }).click()
    await page.getByRole('tab', { name: '产出文件' }).click()
    await more.locator('summary').press('Enter')
    await expect(from).toHaveValue(day)
    await expect(to).toHaveValue(day)
    await panel.getByRole('columnheader', { name: '更新时间' }).click()
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await page.screenshot({ path: info.outputPath(`timeline-${width}.png`), scale: 'css' })
    }
    await panel.getByRole('button', { name: '清除筛选' }).click()
    await expect(from).toHaveValue('')
    await expect(to).toHaveValue('')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
