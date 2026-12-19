import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('设置中创建本地备份，取消或失败不会替换已有备份', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-backup-ui-'))
  const projects = path.join(root, 'projects'), destination = path.join(root, 'backups')
  fs.mkdirSync(projects)
  fs.mkdirSync(destination)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    const pick = (folder: string) => app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () =>
        ({ canceled: !file, filePaths: file ? [file] : [] }) })
    }, folder)
    const settings = async () => {
      await page.getByRole('button', { name: '我的工作空间' }).click()
      await page.getByRole('button', { name: '设置', exact: true }).click()
    }
    await pick(projects)
    await settings()
    const firstStorage = page.locator('.storage-row').first()
    await firstStorage.getByRole('button', { name: '更改位置' }).click()
    await expect(firstStorage).toContainText(projects)
    await page.keyboard.press('Escape')
    const project = await page.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '交付验收', customer: '培训中心', owner: '林工', contact: '', note: '' })
      await api.createLibraryEvent({ projectId, name: '设备到货' })
      return (await api.snapshot()).projects[0]
    })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await page.reload()
    await settings()
    const panel = page.getByRole('region', { name: '工作空间备份' })
    const create = panel.getByRole('button', { name: '创建备份' })
    await expect(panel).toContainText('备份未加密')
    await pick('')
    await create.click()
    await expect(create).toBeEnabled()
    await expect(panel.getByRole('status')).toHaveCount(0)
    await pick(project.folder)
    await create.click()
    await expect(panel.getByRole('alert')).toContainText('之外')
    await pick(destination)
    await create.click()
    await expect(panel.getByRole('status')).toContainText('已备份 1 个项目')
    await expect(panel.getByRole('alert')).toHaveCount(0)
    const [name] = fs.readdirSync(destination)
    // The CI temp directory may be a short Windows alias of the displayed destination.
    const folder = await fs.promises.realpath(path.join(destination, name))
    const manifest = fs.readFileSync(path.join(folder, 'workpack-backup.json'), 'utf8')
    expect(JSON.parse(manifest).projects[0].id).toBe(project.id)
    await expect(panel).toContainText(folder)
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await panel.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('backup-1050.png'), scale: 'css' })

    // Hold the first copy so cancellation and the busy lock can be tested without timing assumptions.
    await app.evaluate(() => {
      const io = process.getBuiltinModule('node:fs').promises
      const copy = io.copyFile
      io.copyFile = async (...args: Parameters<typeof copy>) => {
        io.copyFile = copy
        await new Promise<void>(resolve => { Object.assign(globalThis, { finishTestCopy: resolve }) })
        return copy(...args)
      }
    })
    await create.click()
    const cancel = panel.getByRole('button', { name: '取消备份' })
    await expect(cancel).toBeEnabled()
    await expect(firstStorage.getByRole('button', { name: '更改位置' })).toBeDisabled()
    const blocked = await page.evaluate(async () => {
      try { await window.workpack.saveLibraryFile({ name: '不应写入', purpose: '' }); return false }
      catch (error) { return String(error).includes('正在创建备份') }
    })
    expect(blocked).toBe(true)
    await expect.poll(() => app.evaluate(() => 'finishTestCopy' in globalThis)).toBe(true)
    await cancel.click()
    await expect(cancel).toBeDisabled()
    await app.evaluate(() => (globalThis as unknown as { finishTestCopy: () => void }).finishTestCopy())
    await expect(panel).toContainText('已取消备份')
    await expect(create).toBeEnabled()
    expect(fs.readdirSync(destination)).toEqual([name])
    expect(fs.readFileSync(path.join(folder, 'workpack-backup.json'), 'utf8')).toBe(manifest)
    await create.click()
    await expect.poll(() => fs.readdirSync(destination).filter(item => item.startsWith('WorkPack-')).length).toBe(2)
    await expect(create).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(page.locator('.settings-modal')).toHaveCount(0)
    expect(await page.evaluate(async () => (await window.workpack.snapshot()).templates.length)).toBe(0)
  } finally {
    await app.close()
    if (path.basename(root).startsWith('workpack-backup-ui-')) fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
