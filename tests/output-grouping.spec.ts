import { header, chooseColumn } from './header-controls'
import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('产出分组保留筛选和页签选择并区分同名事项', async ({}, info) => {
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
    const grouping = panel.getByRole('group', { name: '产出分组' })
    const headings = panel.locator('th[scope="rowgroup"]')
    await grouping.getByRole('button', { name: '事项' }).press('Enter')
    const focusRing = await grouping.getByRole('button', { name: '事项' }).evaluate(button => {
      const style = getComputedStyle(button)
      return { width: parseFloat(style.outlineWidth), offset: parseFloat(style.outlineOffset) }
    })
    expect(focusRing.width).toBeGreaterThan(0)
    expect(focusRing.offset + focusRing.width).toBeLessThanOrEqual(0.01)
    await expect(headings).toHaveCount(2)
    await expect(headings.first()).toContainText('客户甲项目 · 同名事项')
    await expect(headings.first()).toContainText('1 份')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      const dimensions = await headings.first().evaluate(th => ({
        width: th.getBoundingClientRect().width,
        table: th.closest('table')!.getBoundingClientRect().width
      }))
      expect(Math.abs(dimensions.width - dimensions.table)).toBeLessThan(2)
      const tableLeft = (await panel.locator('.library-table').boundingBox())!.x
      for (const selector of ['thead th:first-child .column-name', '.output-library-group span', '.output-row-check']) {
        const position = (await panel.locator(selector).first().boundingBox())!
        expect(position.x - tableLeft, selector).toBeCloseTo(20, 0)
      }
      await page.screenshot({ path: info.outputPath(`groups-${width}.png`), scale: 'css' })
    }
    const grips = panel.getByRole('separator')
    await expect(grips).toHaveCount(6)
    const groupWidth = () => headings.first().evaluate(th => Math.round(th.getBoundingClientRect().width))
    const original = await groupWidth()
    await grips.last().press('Shift+ArrowRight')
    await expect.poll(groupWidth).toBe(original + 32)
    await grouping.getByRole('button', { name: '项目' }).click()
    await expect(headings).toHaveCount(2)
    await expect(grouping.getByRole('button', { name: '客户' })).toHaveCount(0)
    await chooseColumn(page, '项目', '客户甲项目')
    await expect(headings).toHaveCount(1)
    await page.getByRole('tab', { name: '模板文件' }).click()
    await expect(page.getByRole('button', { name: '恢复默认列宽' })).toHaveCount(0)
    await page.getByRole('tab', { name: '产出文件' }).click()
    await expect.poll(groupWidth).toBe(original + 32)
    await panel.getByRole('button', { name: '恢复默认列宽' }).click()
    await expect.poll(groupWidth).toBe(original)
    await expect(header(page, '项目')).toHaveText('客户甲项目')
    await expect(grouping.getByRole('button', { name: '项目' })).toHaveAttribute('aria-pressed', 'true')
    await grouping.getByRole('button', { name: '不分组' }).click()
    await expect(headings).toHaveCount(0)
    await expect(panel.locator('.output-library-table tbody tr')).toHaveCount(1)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
