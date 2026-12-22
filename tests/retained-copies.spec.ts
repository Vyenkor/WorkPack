import { _electron, expect, test, type ElectronApplication } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

test('重启后按项目查看保留稿件并定位和反馈错误', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-retained-e2e-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const launch = () => _electron.launch({ executablePath: require('electron') as string, args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  let app: ElectronApplication = await launch()
  try {
    let page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const folders = await page.evaluate(async () => {
      const api = window.workpack
      const folders: string[] = []
      for (const name of ['甲项目', '乙项目']) {
        const id = await api.saveProject({ name, customer: '客户', owner: '负责人', contact: '', note: '' })
        folders.push((await api.snapshot()).projects.find(p => p.id === id)!.folder)
      }
      return folders
    })
    const id = randomUUID()
    const deep = path.join(folders[0], '.workpack', 'editing', id, '深层')
    fs.mkdirSync(deep, { recursive: true })
    fs.writeFileSync(path.join(deep, '另存.docx'), '保留')
    fs.writeFileSync(path.join(deep, '~$锁.docx'), '')
    const other = path.join(folders[1], '.workpack', 'editing', randomUUID())
    fs.mkdirSync(other, { recursive: true })
    fs.writeFileSync(path.join(other, '乙文件.docx'), '')
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.getByRole('button', { name: /甲项目/ }).first().click()
    await page.getByRole('button', { name: '项目操作' }).click()
    // Start both actions in one render cycle, before the menu can react to busy.
    await app.evaluate(({ shell }) => {
      Object.defineProperty(shell, 'openPath', { configurable: true, value: () => new Promise<string>(resolve => {
        Object.assign(globalThis, { finishOpenFolder: () => resolve('') })
      }) })
    })
    await page.getByRole('button', { name: '查看保留稿件' }).evaluate(button => {
      document.querySelector<HTMLButtonElement>('.project-folder')!.click()
      if (button instanceof HTMLButtonElement) button.click()
    })
    const dialog = page.getByRole('dialog', { name: '保留稿件' })
    await expect(dialog.getByRole('button', { name: '刷新' })).toBeDisabled()
    await expect(dialog.getByText('暂无保留稿件')).toHaveCount(0)
    await expect.poll(() => app.evaluate(() => 'finishOpenFolder' in globalThis)).toBe(true)
    await app.evaluate(() => (globalThis as typeof globalThis & { finishOpenFolder: () => void }).finishOpenFolder())
    await expect(dialog.getByText('另存.docx')).toBeVisible()
    await expect(dialog).toContainText('6 字节 · 深层')
    const list = await dialog.locator('.retained-copy-list').elementHandle()
    const refresh = dialog.getByRole('button', { name: '刷新' })
    await refresh.click()
    await expect(refresh).toBeEnabled()
    expect(await list.evaluate(node => node.isConnected)).toBe(true)
    await expect(dialog).not.toContainText(id)
    await expect(dialog.getByText('乙文件.docx')).toHaveCount(0)
    await expect(dialog.getByText('~$锁.docx')).toHaveCount(0)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    await page.screenshot({ path: info.outputPath('copies-1050.png'), scale: 'css' })
    await app.evaluate(({ shell }, expected) => {
      Object.defineProperty(shell, 'openPath', { configurable: true, value: async (folder: string) =>
        folder === expected ? '测试定位失败' : '定位到了错误目录' })
    }, deep)
    await dialog.getByRole('button', { name: '打开所在文件夹' }).click()
    await expect(dialog.getByRole('alert')).toContainText('测试定位失败')
    fs.rmSync(path.join(deep, '另存.docx'))
    await dialog.getByRole('button', { name: '刷新' }).click()
    await expect(dialog.getByText('暂无保留稿件')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: '项目操作' })).toBeFocused()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.getByRole('button', { name: /乙项目/ }).first().click()
    await page.getByRole('button', { name: '项目操作' }).click()
    await page.getByRole('button', { name: '查看保留稿件' }).click()
    await expect(dialog.getByText('乙文件.docx')).toBeVisible()
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    // Simulate an external navigation while the modal makes the breadcrumb inert.
    await page.locator('.breadcrumb-link').dispatchEvent('click')
    await expect(page.locator('.modal-backdrop')).toHaveCount(0)
    await expect(page.locator('main.view')).not.toHaveAttribute('inert')
  } finally {
    await app.close().catch(() => {})
    fs.rmSync(root, { recursive: true, force: true })
  }
})
