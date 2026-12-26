import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let app: ElectronApplication
let page: Page
let root: string
const defaults = ['工作台', '项目', '待处理', '日历', '草稿箱', '文件库', '客户档案', '已移除']
const rows = () => page.locator('.nav > button')
const row = (name: string) => page.locator('.nav').getByRole('button', { name, exact: true })
async function launch() {
  app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data'), WORKPACK_TEST_MOTION: 'on' } })
  page = await app.firstWindow()
  await expect(page.locator('.home-page')).toBeVisible()
}
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-nav-'))
  await launch()
})
test.afterEach(async () => {
  await app?.close()
  fs.rmSync(root, { recursive: true, force: true })
})

async function drag(from: string, to: string) {
  const start = (await row(from).boundingBox())!
  const end = (await row(to).boundingBox())!
  await page.mouse.move(start.x + 45, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(end.x + 45, end.y + end.height / 2, { steps: 8 })
  const slot = page.locator('.nav-slot')
  await expect(slot).toBeVisible()
  expect(Math.abs((await slot.boundingBox())!.y - end.y)).toBeLessThan(1)
}

test('drag keeps the current page, persists across restart, and reset is reversible', async ({}, info) => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
  // A resize during a drag deliberately cancels sorting. Wait for the resized layout first.
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1050)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await row('待处理').click()
  await drag('日历', '项目')
  await page.mouse.up()
  const sorted = ['工作台', '日历', '项目', '待处理', '草稿箱', '文件库', '客户档案', '已移除']
  await expect(rows()).toHaveText(sorted)
  await expect(row('待处理')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.nav-feedback')).toContainText('日历移至第 2 位')
  await page.locator('.sidebar').screenshot({ path: info.outputPath('sorted.png') })
  await app.close()
  await launch()
  await expect(rows()).toHaveText(sorted)
  await page.locator('.nav-feedback button').click()
  await expect(rows()).toHaveText(defaults)
  await page.locator('.nav-feedback button').click()
  await expect(rows()).toHaveText(sorted)
  await row('项目').click({ button: 'right' })
  await page.getByRole('group', { name: '侧栏排序' }).getByRole('button', { name: '恢复默认顺序' }).click()
  await expect(rows()).toHaveText(defaults)
  await page.reload()
  await expect(rows()).toHaveText(defaults)
})

test('cancel, drop outside and short clicks keep their distinct behavior', async () => {
  await drag('工作台', '已移除')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(rows()).toHaveText(defaults)
  await drag('已移除', '工作台')
  await page.mouse.move(450, 220)
  await page.mouse.up()
  await expect(rows()).toHaveText(defaults)
  await expect(page.locator('.home-page')).toBeVisible()
  await expect(page.locator('.nav-feedback button')).toHaveCount(0)
  await row('文件库').click()
  await expect(row('文件库')).toHaveAttribute('aria-current', 'page')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await drag('工作台', '已移除')
  await expect(page.locator('.nav')).not.toHaveClass(/sliding/)
  await page.mouse.up()
  await expect(rows().last()).toHaveText('工作台')
  await expect(row('文件库')).toHaveAttribute('aria-current', 'page')
})

test('grip menu and keyboard support moving, undo and focus restoration', async () => {
  await row('工作台').locator('.nav-grip').click()
  const menu = page.getByRole('group', { name: '侧栏排序' })
  await expect(menu.getByRole('button', { name: '上移' })).toBeDisabled()
  await menu.getByRole('button', { name: '下移' }).click()
  await expect(rows().first()).toHaveText('项目')
  await expect(row('工作台')).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect(rows()).toHaveText(defaults)
  await row('已移除').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(rows().nth(defaults.length - 2)).toHaveText('已移除')
  await expect(row('已移除')).toBeFocused()
  await page.keyboard.press('Shift+F10')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(row('已移除')).toBeFocused()
  await expect(row('工作台')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.nav-feedback button')).toHaveText('恢复默认顺序', { timeout: 7500 })
})

test('a new workspace starts with its own order', async () => {
  await row('日历').press('Alt+ArrowUp')
  await expect(rows().nth(2)).toHaveText('日历')
  const workspace = path.join(root, 'next')
  fs.mkdirSync(workspace)
  await app.evaluate(({ dialog }, folder) => {
    Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
  }, workspace)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').nth(2).getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').nth(2)).toContainText(workspace)
  await page.keyboard.press('Escape')
  await expect(rows()).toHaveText(defaults)
  await expect(page.locator('.nav-feedback button')).toHaveCount(0)
})

test('the badge follows the selected row without moving when the grip appears', async ({}, info) => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
  const pending = row('待处理')
  const badge = pending.locator('.nav-count')
  const grip = pending.locator('.nav-grip')
  await pending.click()
  await pending.hover()
  await expect(badge).toHaveCount(0)
  await expect(grip).toHaveCSS('opacity', '1')
  expect((await grip.boundingBox())!.x).toBe((await row('项目').locator('.nav-grip').boundingBox())!.x)
  await page.locator('.nav').screenshot({ path: info.outputPath('empty.png') })
  await page.evaluate(async () => {
    const api = window.workpack
    const projectId = await api.saveProject({ name: '侧栏测试', customer: '测试', owner: '测试', contact: '', note: '' })
    const eventId = await api.createLibraryEvent({ projectId, name: '验收' })
    await api.saveItem({ eventId, name: '清单', note: '' })
  })
  await page.reload()
  await expect(badge).toHaveText('1')
  for (const [w, h] of [[1600, 1000], [1280, 800], [1050, 700]]) {
    await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [w, h])
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w)
    await page.mouse.move(400, 300)
    const x = (await badge.boundingBox())!.x
    await pending.hover()
    expect((await badge.boundingBox())!.x).toBe(x)
    const box = (await grip.boundingBox())!
    expect(box.x + box.width).toBeLessThan(x)
  }
  await pending.click()
  await pending.hover()
  await expect(grip).toHaveCSS('opacity', '1')
  await page.locator('.nav').screenshot({ path: info.outputPath('count.png') })
  await drag('待处理', '工作台')
  await page.mouse.up()
  await expect(rows().first()).toHaveAttribute('aria-current', 'page')
  await expect(rows().first().locator('.nav-count')).toHaveText('1')
  await page.locator('.sidebar').screenshot({ path: info.outputPath('placed.png') })
  await page.keyboard.press('Control+z')
  await expect(pending).toBeFocused()
  await expect(rows().nth(2)).toHaveAttribute('aria-current', 'page')
})
