import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('文件库按筛选结果选择并导出指定版本', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-batch-'))
  const projects = path.join(root, 'projects')
  const destination = path.join(root, 'exports')
  fs.mkdirSync(projects)
  fs.mkdirSync(destination)
  const source = path.join(root, '交付文件.docx')
  fs.writeFileSync(source, '交付原文')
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
    const items = await page.evaluate(async () => {
      const api = window.workpack
      await api.saveLibraryFile({ name: '清单', purpose: '', categoryId: null })
      const template = (await api.snapshot()).templates[0]
      const ids: string[] = []
      for (const customer of ['客户甲', '客户乙']) {
        const projectId = await api.saveProject({ name: customer + '项目', customer, contact: '', owner: '负责人', note: '' })
        await api.createLibraryEvent({ projectId, name: '同名事项', templateIds: [template.id], date: '', owner: '' })
        ids.push((await api.snapshot()).projects.find(p => p.id === projectId)!.events[0].items[0].id)
      }
      return ids
    })
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    await page.evaluate(async ids => {
      for (const id of ids) await window.workpack.importOutput(id, null)
      const output = (await window.workpack.snapshot()).outputs[0]
      await window.workpack.setOutputFinal({ outputId: output.id, versionId: output.versions[0].id, expectedFinalId: null })
    }, items)
    await page.reload()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
    await page.getByRole('tab', { name: '产出文件' }).click()
    const panel = page.getByRole('tabpanel', { name: '产出文件' })
    const all = panel.getByRole('checkbox', { name: '全选当前结果' })
    await all.check()
    await expect(panel.getByText('已选 2 份')).toBeVisible()
    await panel.getByRole('searchbox', { name: '搜索产出文件' }).fill('客户甲')
    await expect(panel.getByText('已选 1 份')).toBeVisible()
    await panel.getByRole('searchbox', { name: '搜索产出文件' }).fill('')
    await expect(panel.getByText('已选 1 份')).toBeVisible()
    await all.check()
    await panel.getByRole('button', { name: '批量导出' }).click()
    const dialog = page.getByRole('dialog', { name: '批量导出产出' })
    await expect(dialog.getByRole('button', { name: '选择文件夹并导出' })).toBeDisabled()
    await dialog.getByRole('combobox', { name: '导出版本' }).selectOption('final')
    await expect(dialog.getByText('未指定最终版')).toBeVisible()
    fs.mkdirSync(path.resolve('.workpack-test'), { recursive: true })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    const bounds = await dialog.boundingBox()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(1050)
    await page.screenshot({ path: path.resolve('.workpack-test/output-batch-export.png') })
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, destination)
    await dialog.getByRole('button', { name: '选择文件夹并导出' }).click()
    await expect(dialog.getByText('成功 1 份，失败 1 份')).toBeVisible()
    await expect(dialog.getByText('未指定最终版。')).toBeVisible()
    const files = fs.readdirSync(destination)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/\.docx$/)
    expect(fs.readFileSync(path.join(destination, files[0]), 'utf8')).toBe('交付原文')
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await panel.getByRole('button', { name: '批量导出' }).click()
    await dialog.getByRole('combobox', { name: '导出版本' }).selectOption('current')
    await dialog.getByRole('button', { name: '选择文件夹并导出' }).click()
    await expect(dialog.getByText('成功 2 份，失败 0 份')).toBeVisible()
    expect(fs.readdirSync(destination)).toHaveLength(3)
    expect(fs.readdirSync(destination).some(name => name.endsWith(' (2).docx'))).toBe(true)
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(panel.getByRole('button', { name: '批量导出' })).toBeFocused()
    await info.attach('批量导出窗口', { path: path.resolve('.workpack-test/output-batch-export.png'), contentType: 'image/png' })
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
