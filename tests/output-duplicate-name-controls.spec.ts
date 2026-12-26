import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('同一事项中的同名产出选择框和菜单名称可区分具体文件', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-duplicate-output-'))
  const projects = path.join(root, 'projects')
  const exports = path.join(root, 'exports')
  const first = path.join(root, '来源甲.docx')
  const second = path.join(root, '来源乙.docx')
  fs.mkdirSync(projects)
  fs.writeFileSync(first, '甲稿')
  fs.writeFileSync(second, '乙稿')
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

    const outputIds = await page.evaluate(async () => {
      const api = window.workpack
      await api.saveLibraryFile({ name: '合同', purpose: '', categoryId: null })
      const template = (await api.snapshot()).templates[0]
      const projectId = await api.saveProject({ name: '交付项目', customer: '客户甲', contact: '', owner: '负责人', note: '' })
      await api.createLibraryEvent({ projectId, name: '验收', templateIds: [template.id], date: '', owner: '' })
      return (await api.snapshot()).projects.find(project => project.id === projectId)!.events[0].items[0].id
    })
    const choose = async (file: string) => app.evaluate(({ dialog }, source) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [source] }) })
    }, file)
    await choose(first)
    await page.evaluate(itemId => window.workpack.importOutput(itemId, null), outputIds)
    await choose(second)
    await page.evaluate(itemId => window.workpack.importOutput(itemId, null), outputIds)
    await choose(second)
    await page.evaluate(itemId => window.workpack.importOutput(itemId, null), outputIds)
    await page.evaluate(async () => {
      for (const output of (await window.workpack.snapshot()).outputs) {
        await window.workpack.renameOutput({ outputId: output.id, name: '同名交付件' })
      }
    })
    await page.reload()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
    await page.getByRole('tab', { name: '产出文件' }).click()
    const panel = page.getByRole('tabpanel', { name: '产出文件' })
    const selectionLabels = await panel.locator('.output-row-check').evaluateAll(inputs =>
      inputs.map(input => (input as HTMLInputElement).getAttribute('aria-label') ?? ''))
    const menuLabels = await panel.locator('tbody .action-menu > button').evaluateAll(buttons =>
      buttons.map(button => button.getAttribute('aria-label') ?? ''))
    expect(selectionLabels).toHaveLength(3)
    expect(menuLabels).toHaveLength(3)
    expect(new Set(selectionLabels).size).toBe(3)
    expect(new Set(menuLabels).size).toBe(3)
    expect(selectionLabels.join(' ')).toContain('来源甲.docx')
    expect(selectionLabels.join(' ')).toContain('来源乙.docx')
    expect(menuLabels.join(' ')).toContain('来源甲.docx')
    expect(menuLabels.join(' ')).toContain('来源乙.docx')
    expect(menuLabels.filter(label => label.includes('来源乙.docx')).join(' ')).toContain('第 1 份')
    expect(menuLabels.filter(label => label.includes('来源乙.docx')).join(' ')).toContain('第 2 份')

    for (const fileName of ['来源甲.docx', '来源乙.docx']) {
      const label = menuLabels.find(name => name.includes(fileName))
      expect(label).toBeTruthy()
      await panel.getByRole('button', { name: label!, exact: true }).click()
      await page.locator('.action-menu-panel').getByRole('button', { name: '修改显示名称' }).click()
      const dialog = page.getByRole('dialog', { name: '修改产出显示名称' })
      await expect(dialog.locator('#output-original')).toContainText(fileName)
      await dialog.getByRole('button', { name: '取消' }).click()
    }

    for (const label of selectionLabels) await panel.getByRole('checkbox', { name: label, exact: true }).check()
    await expect(panel.getByText('已选 3 份')).toBeVisible()
    await panel.getByRole('button', { name: '批量导出' }).click()
    const batch = page.getByRole('dialog', { name: '批量导出产出' })
    await expect(batch).toContainText('来源甲.docx')
    await expect(batch).toContainText('来源乙.docx')
    await batch.getByLabel('导出版本').selectOption('current')
    fs.mkdirSync(exports)
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, exports)
    await batch.getByRole('button', { name: '选择文件夹并导出' }).click()
    await expect(batch).toContainText('成功 3 份，失败 0 份')
    const copied = fs.readdirSync(exports).map(name => fs.readFileSync(path.join(exports, name), 'utf8'))
    expect(copied).toContain('甲稿')
    expect(copied).toContain('乙稿')
    expect(copied.filter(content => content === '乙稿')).toHaveLength(2)
  } finally {
    await app.close()
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('workpack-duplicate-output-')) fs.rmSync(root, { recursive: true, force: true })
  }
})
