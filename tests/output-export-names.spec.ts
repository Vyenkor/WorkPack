import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('单份导出按所选版本建议名称并支持取消和另存', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-export-names-'))
  const projects = path.join(root, 'projects')
  const first = path.join(root, '客户原稿.docx')
  const second = path.join(root, '签字扫描.pdf')
  const selections = path.join(root, 'selections.jsonl')
  const choice = path.join(root, 'choice.json')
  const custom = path.join(root, '客户留档.docx')
  fs.mkdirSync(projects)
  fs.writeFileSync(first, 'original')
  fs.writeFileSync(second, 'signed')
  fs.writeFileSync(choice, JSON.stringify(null))
  const app = await _electron.launch({ executablePath: require('electron') as string, args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await app.evaluate(({ dialog }, { projects, selections, choice }) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [projects] }) })
      Object.defineProperty(dialog, 'showSaveDialog', { configurable: true, value: async (_window: unknown, options: { defaultPath: string; filters: unknown }) => {
        fs.appendFileSync(selections, JSON.stringify(options) + '\n')
        const filePath = JSON.parse(fs.readFileSync(choice, 'utf8')) as string | null
        return { canceled: !filePath, filePath: filePath ?? undefined }
      } })
    }, { projects, selections, choice })
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const itemId = await page.evaluate(async () => {
      const api = window.workpack
      await api.saveLibraryFile({ name: '交付清单', purpose: '', categoryId: null })
      const template = (await api.snapshot()).templates[0]
      const projectId = await api.saveProject({ name: '项目甲', customer: '客户', contact: '', owner: '负责人', note: '' })
      await api.createLibraryEvent({ projectId, name: '验收', templateIds: [template.id], date: '', owner: '负责人' })
      return (await api.snapshot()).projects.find(p => p.id === projectId)!.events[0].items[0].id
    })
    const selectSource = (source: string) => app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    await selectSource(first)
    await page.evaluate(id => window.workpack.importOutput(id, null), itemId)
    const outputId = await page.evaluate(async () => {
      const output = (await window.workpack.snapshot()).outputs[0]
      await window.workpack.setOutputFinal({ outputId: output.id, versionId: output.versions[0].id, expectedFinalId: null })
      return output.id
    })
    await selectSource(second)
    await page.evaluate(({ itemId, outputId }) => window.workpack.importOutput(itemId, outputId), { itemId, outputId })
    const versions = await page.evaluate(async () => (await window.workpack.snapshot()).outputs[0].versions)
    expect(await page.evaluate(id => window.workpack.exportOutputVersion(id), versions[1].id)).toBe(false)
    fs.writeFileSync(choice, JSON.stringify(custom))
    expect(await page.evaluate(({ outputId, versionId }) => window.workpack.exportOutputFinal({ outputId, versionId }),
      { outputId, versionId: versions[0].id })).toBe(true)
    expect(fs.readFileSync(custom, 'utf8')).toBe('original')
    const dialogs = fs.readFileSync(selections, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    expect(dialogs.map(d => d.defaultPath)).toEqual(['WP_项目甲_验收_签字扫描_V2.pdf', 'WP_项目甲_验收_客户原稿_V1.docx'])
    expect(dialogs[0].filters[0].extensions).toEqual(['pdf'])
    expect(dialogs[1].filters[0].extensions).toEqual(['docx'])
    await expect(page.evaluate(({ outputId, versionId }) => window.workpack.exportOutputFinal({ outputId, versionId }),
      { outputId, versionId: versions[0].id })).rejects.toThrow(/同名/)
    expect(fs.readFileSync(custom, 'utf8')).toBe('original')
  } finally {
    await app.close()
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('workpack-export-names-')) fs.rmSync(root, { recursive: true, force: true })
  }
})
