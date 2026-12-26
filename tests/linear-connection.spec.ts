import { _electron, expect, test, type ElectronApplication } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const sample = 'sample-local-only-linear-credential'

async function setup(app: ElectronApplication, confirm: boolean, offline = false) {
  await app.evaluate(({ net, dialog }, { confirm, offline }) => {
    const target = globalThis as typeof globalThis & { linearRequests?: number }
    target.linearRequests ??= 0
    Object.defineProperty(net, 'fetch', { configurable: true, value: async () => {
      target.linearRequests!++
      if (offline) throw new Error('offline')
      return Response.json({ data: { viewer: { id: 'user1', displayName: '王工' }, organization: { id: 'work1', name: '交付组' } } })
    } })
    Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async (_window: unknown, options: Electron.MessageBoxOptions) => {
      if (options.title !== '连接 Linear' || !options.detail?.includes('交付组') || !options.detail.includes('王工') ||
          options.detail.includes('sample-local-only') || options.defaultId !== 0) throw new Error('确认信息异常')
      return { response: confirm ? 1 : 0 }
    } })
  }, { confirm, offline })
}

async function openSettings(app: ElectronApplication) {
  const page = await app.firstWindow()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '存储' }).press('End')
  await expect(page.getByRole('tab', { name: 'Linear' })).toBeFocused()
  return page
}

test('手动确认 Linear 工作空间，本机保护连接，离线重启及断开', async ({}, info) => {
  test.skip(process.platform !== 'win32', 'Windows 可使用本机保护')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-linear-ui-'))
  const data = path.join(root, 'data')
  const backup = path.join(root, 'backup')
  fs.mkdirSync(backup)
  const file = path.join(data, 'linear-connection.bin')
  const launch = () => _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: data } })
  let app = await launch()
  try {
    await setup(app, false)
    const page = await openSettings(app)
    const panel = page.getByRole('tabpanel', { name: 'Linear' })
    const key = panel.getByLabel('个人 API 密钥')
    const remember = panel.getByRole('checkbox', { name: '在此电脑上记住连接' })
    await expect(remember).not.toBeChecked()
    await expect(key).toHaveAttribute('type', 'password')
    await page.screenshot({ path: info.outputPath('linear-1050.png'), scale: 'css' })
    await remember.check()
    await key.fill(sample)
    await key.press('Enter')
    await expect(key).toBeEnabled()
    await expect(key).toHaveValue('')
    await expect(key).toBeFocused()
    expect(fs.existsSync(file)).toBe(false)
    await setup(app, true)
    await key.fill(sample)
    await panel.getByRole('button', { name: '连接 Linear' }).click()
    await expect(panel).toContainText('交付组')
    await expect(panel).toContainText('王工')
    await expect(panel.getByRole('button', { name: '检查连接' })).toBeFocused()
    expect(fs.readFileSync(file).includes(sample)).toBe(false)
    expect(JSON.stringify(await page.evaluate(() => window.workpack.linearStatus()))).not.toContain(sample)
    await panel.getByRole('button', { name: '检查连接' }).click()
    await expect(panel.getByRole('status')).toHaveText('连接正常')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`linear-connected-${width}.png`), scale: 'css' })
    }
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, backup)
    const location = await page.evaluate(async () => (await window.workpack.createWorkspaceBackup())!.folder)
    const files = fs.readdirSync(location, { recursive: true, encoding: 'utf8' })
    expect(files.length).toBeGreaterThan(0)
    for (const relative of files) {
      expect(relative).not.toContain('linear-connection')
      const entry = path.join(location, relative)
      if (fs.statSync(entry).isFile()) expect(fs.readFileSync(entry).includes(sample)).toBe(false)
    }
    await app.close()
    app = await launch()
    await setup(app, false, true)
    const again = await openSettings(app)
    const settings = again.getByRole('tabpanel', { name: 'Linear' })
    await expect(settings).toContainText('交付组')
    expect(await app.evaluate(() => (globalThis as typeof globalThis & { linearRequests?: number }).linearRequests)).toBe(0)
    await settings.getByRole('button', { name: '检查连接' }).click()
    await expect(settings.getByRole('alert')).toContainText('网络')
    await settings.getByRole('button', { name: '断开连接' }).click()
    await expect(settings.getByLabel('个人 API 密钥')).toBeFocused()
    expect(await app.evaluate(() => (globalThis as typeof globalThis & { linearRequests?: number }).linearRequests)).toBe(1)
    expect(fs.existsSync(file)).toBe(false)
    await again.keyboard.press('Escape')
    await expect(again.getByRole('heading', { name: '工作台' })).toBeVisible()
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
