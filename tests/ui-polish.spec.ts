import { header, chooseColumn } from './header-controls'
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let app: ElectronApplication
let page: Page
let root: string
test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-polish-'))
  app = await _electron.launch({ executablePath: require('electron'), args: ['.'], env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1600, 1000))
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
})
test.afterEach(async () => {
  await app?.close()
  const resolved = path.resolve(root)
  if (resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith('workpack-polish-')) fs.rmSync(resolved, { recursive: true, force: true })
})
function nav(name: string) { return page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true }) }
async function clip(selector: string, name: string, info: { outputPath: (name: string) => string }) {
  await page.waitForTimeout(250)
  await page.screenshot({ path: info.outputPath(name), clip: (await page.locator(selector).first().boundingBox())!, scale: 'css' })
}

test('empty messages, plain breadcrumbs and selection feedback stay consistent across pages', async ({}, info) => {
  const selectedFill = 'rgb(225, 225, 226)'
  const hoveringFill = 'rgb(233, 233, 237)'
  for (const name of ['工作台', '项目', '待处理', '日历', '文件库', '客户档案', '已移除']) {
    const selected = nav(name)
    await selected.click()
    await expect(page.locator('main.view')).toHaveCSS('background-color', 'rgb(248, 248, 249)')
    if (name !== '工作台') {
      await expect(page.locator('.page-heading h1')).toHaveCSS('font-size', '16px')
      if (name === '日历') {
        await expect(page.getByLabel('日历项目')).toHaveCSS('height', '34px')
      } else {
        await expect(page.locator('.filter-search input')).toHaveCSS('font-size', '13px')
        await expect(page.locator('.filter-search')).toHaveCSS('height', '34px')
      }
    }
    await selected.hover()
    await expect(selected).toHaveAttribute('aria-current', 'page')
    await expect(selected).toHaveCSS('background-color', selectedFill)
    await expect(selected).toHaveCSS('font-weight', '500')
    const messages = page.locator('.empty h3, .empty > strong')
    if (name === '工作台') await expect(page.locator('.home-page .empty')).toHaveText('暂无项目')
    else if (name === '日历') await expect(page.locator('.calendar-empty')).toHaveText('当天暂无安排')
    else expect(await messages.count()).toBeGreaterThan(0)
    for (const message of await messages.all()) {
      await expect(message).toHaveCSS('font-size', '13px')
      await expect(message).toHaveCSS('font-weight', '450')
      await expect(message).toHaveCSS('line-height', '19.5px')
    }
    await expect(page.locator('.breadcrumb')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(page.locator('.breadcrumb')).toHaveCSS('border-radius', '0px')
    await expect(page.locator('.breadcrumb-current')).toHaveText(name === '文件库' ? '模板文件' : name)
    const icon = await selected.locator('svg').getAttribute('data-icon')
    await expect(page.locator('.breadcrumb-icon').first()).toHaveAttribute('data-icon', icon!)
  }
  await expect(nav('工作台').locator('svg')).toHaveAttribute('data-icon', 'inbox')
  await expect(nav('项目').locator('svg')).toHaveAttribute('data-icon', 'cube')
  await expect(nav('文件库').locator('svg')).toHaveAttribute('data-icon', 'library')
  await nav('文件库').click()
  await expect(page.locator('.library-page .empty-icon')).toHaveAttribute('data-icon', 'library')
  const navigationFile = await nav('文件库').locator('svg path:not(.nav-fill):not(.nav-library-line)').evaluateAll(paths => paths.map(path => path.getAttribute('d')))
  const emptyFile = await page.locator('.library-page .empty-icon path').evaluateAll(paths => paths.map(path => path.getAttribute('d')))
  expect(navigationFile).toEqual(emptyFile)
  await nav('项目').hover()
  await expect(nav('项目')).toHaveCSS('background-color', hoveringFill)
  await expect(nav('文件库')).toHaveCSS('background-color', selectedFill)
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('combobox', { name: '搜索项目或任意内容' })).toBeFocused()
  await page.screenshot({ path: info.outputPath('library-empty-polish.png'), scale: 'css' })
  await nav('项目').click()
  await expect(page.locator('.projects-page .empty-icon')).toHaveAttribute('data-icon', 'cube')
  await nav('工作台').click()
  await expect(page.locator('.home-page .empty')).toHaveText('暂无项目')
  await page.screenshot({ path: info.outputPath('navigation-icons.png'), scale: 'css' })
})

test('项目、待处理、日历、草稿箱和已移除的搜索框与筛选控件对齐', async () => {
  for (const width of [1050, 1280, 1600]) {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 800), width)
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
    let origin: { x: number, y: number } | undefined
    for (const name of ['项目', '待处理', '日历', '草稿箱', '已移除']) {
      await nav(name === '草稿箱' ? '文件库' : name).click()
      if (name === '草稿箱') await page.getByRole('tab', { name }).click()
      const bar = page.locator('.filter-bar.filter-controls')
      await expect(bar).toBeVisible()
      const search = (await bar.locator('.filter-search').boundingBox())!
      origin ??= { x: search.x, y: search.y }
      expect(search.x, name).toBeCloseTo(origin.x)
      expect(search.y, name).toBeCloseTo(origin.y)
      expect(search.width, name).toBeCloseTo(width === 1050 ? 264 : 320)
      expect(search.height, name).toBeCloseTo(34)
      const controls = await bar.locator(':scope > *').evaluateAll(nodes => nodes.map(node => {
        const { left, right, y, height } = node.getBoundingClientRect()
        return { left, right, center: y + height / 2 }
      }))
      expect(controls.length).toBeGreaterThan(2)
      expect(controls[1].right - controls[1].left, name).toBeCloseTo(160)
      for (let i = 1; i < controls.length; i++) {
        expect(controls[i].left - controls[i - 1].right, name).toBeCloseTo(8, 0)
        expect(controls[i].center, name).toBeCloseTo(search.y + search.height / 2, 0)
      }
      await expect(page.locator('.page-heading .title-with-count')).toHaveCount(0)
      if (name === '日历') {
        for (const pane of ['.calendar-month-panel', '.calendar-agenda']) {
          await expect(page.locator(pane)).toHaveCSS('background-color', 'rgb(255, 255, 255)')
          await expect(page.locator(pane)).toHaveCSS('border-left-width', '0px')
        }
      }
    }
  }
})

test('search focus, aligned lists and dropdowns follow the compact desktop layout', async ({}, info) => {
  const navButtons = page.locator('.nav button')
  const navBox = await navButtons.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height))
  for (const height of navBox) expect(height).toBeLessThanOrEqual(42)
  await clip('.nav', 'nav.png', info)

  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox', { name: '搜索项目或任意内容' })
  await expect(search).toHaveAttribute('placeholder', '搜索项目或任意内容')
  await expect(search).toBeFocused()
  await expect(search).toHaveCSS('outline-style', 'none')
  await expect(page.locator('.global-search')).toHaveCSS('border-color', 'rgb(80, 91, 199)')
  await clip('.topbar', 'search-focus.png', info)

  const parent = path.join(root, 'projects'); fs.mkdirSync(parent)
  await app.evaluate(({ dialog }, file) => { Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) }) }, parent)
  await page.getByRole('button', { name: '我的工作空间' }).click(); await page.getByRole('button', { name: '设置', exact: true }).click()
  const changeBtn = page.locator('.storage-row').first().getByRole('button', { name: '更改位置' })
  await changeBtn.click()
  await expect(page.locator('.storage-row').first()).toContainText(parent)
  await expect(changeBtn).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.locator('.settings-modal')).toHaveCount(0)
  await nav('项目').click(); await page.getByRole('button', { name: '新建项目' }).click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('圆角检查')
  await page.getByRole('textbox', { name: '客户名称' }).fill('测试客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('测试负责人')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(page.locator('.project-detail .project-summary')).toHaveCount(0)
  await expect(page.locator('.event-list-section .empty')).toContainText('从第一件事项开始')
  await expect(page.getByRole('searchbox', { name: '搜索项目事项' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '新建事项' })).toBeVisible()
  await clip('.project-detail', 'project-overview.png', info)

  await nav('工作台').click()
  const card = page.locator('.home-project')
  for (const sheet of [card, ...await page.locator('.workbench-panels section').all()]) {
    await expect(sheet).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(sheet).toHaveCSS('box-shadow', /rgb\(234, 234, 237\) 0px 0px 0px 1px/)
  }
  await expect(card).toContainText('圆角检查')
  await expect(card.locator('.progress-ring')).toHaveText('—')
  await expect(card.locator('.progress-arc')).toHaveCount(0)
  await expect(card).toContainText('暂无待办')
  await card.press('Enter')
  await expect(page.locator('.project-heading')).toHaveText('圆角检查')

  await nav('项目').click()
  await expect(page.locator('.project-grid .project-card')).toHaveCSS('border-radius', '12px')
  await chooseColumn(page, '客户', '测试客户')
  await chooseColumn(page, '负责人', '测试负责人')
  await expect(page.locator('.project-card')).toHaveCount(1)
  await page.getByRole('button', { name: '列表', exact: true }).click()
  await expect(header(page, '客户')).toHaveText('测试客户')
  await expect(header(page, '负责人')).toHaveText('测试负责人')
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(header(page, '客户')).toHaveText('客户')
  await expect(header(page, '负责人')).toHaveText('负责人')
  await expect(page.locator('.project-columns')).toHaveCSS('font-size', '13px')
  await expect(page.locator('.project-title strong')).toHaveCSS('font-size', '13px')
  await page.locator('.project-card-footer').hover()
  await expect(page.locator('.project-card')).toHaveCSS('border-radius', '8px')
  const headerPositions = await page.locator('.project-columns > span').evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().left))
  const rowPositions = await page.locator('.project-card-main > span').evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().left))
  expect(rowPositions).toEqual(headerPositions.slice(0, -1))

  await nav('待处理').click()
  const filter = page.locator('.pending-filters .filter-search input')
  await filter.click()
  await expect(filter).toHaveCSS('outline-style', 'none')
  await clip('.pending-filters .filter-search', 'pending-search-focus.png', info)
  const more = header(page, '更多筛选')
  await expect(more).toHaveCSS('font-size', '13px')
  await expect(page.locator('.pending-group-by')).toHaveCSS('font-size', '13px')
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.pending-extra').getByRole('group', { name: '项目' })).toBeVisible()
  await expect(page.locator('.pending-toolbar .action-menu-panel')).toHaveCSS('border-radius', '12px')
  const view = (await page.locator('.view').boundingBox())!
  await page.waitForTimeout(250)
  await page.screenshot({ path: info.outputPath('select-open.png'), clip: { x: view.x, y: view.y, width: view.width, height: 420 }, scale: 'css' })
  await page.keyboard.press('Escape')
  for (const [width, height] of [[1600, 1000], [1280, 800], [1050, 700]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
    await nav('项目').click()
    const anchor = (await page.getByRole('button', { name: '新建项目', exact: true }).boundingBox())!
    for (const destination of ['项目', 'detail', '文件库']) {
      if (destination === 'detail') await page.locator('.project-card-main').click()
      else await nav(destination).click()
      const action = page.getByRole('button', { name: destination === 'detail' ? '编辑项目' : destination === '文件库' ? '添加文件模板' : '新建项目', exact: true })
      const box = (await action.boundingBox())!
      const detail = destination === 'detail'
      expect(box.y).toBeCloseTo(anchor.y + (detail ? 16 : 0), 3)
      expect(box.x + box.width).toBeCloseTo(anchor.x + anchor.width - (detail ? 20 : 0), 3)
      expect(box.height).toBeCloseTo(34, 3)
      if (destination === 'detail') {
        const more = page.getByRole('button', { name: '项目操作', exact: true })
        const moreBox = (await more.boundingBox())!
        expect(moreBox.height).toBeCloseTo(box.height, 3)
        expect(moreBox.y).toBeCloseTo(box.y, 3)
        await expect(more).toHaveCSS('border-radius', '8px')
        await expect(page.locator('.project-detail .progress-track')).toHaveCount(0)
        await expect(page.locator('.project-folder')).toHaveCSS('border-left-width', '0px')
        if (width === 1600) await page.screenshot({ path: info.outputPath('stable-project-header.png'), scale: 'css' })
      }
      if (destination === '文件库') {
        const controls = page.locator('.library-toolbar .filter-search, .library-page .page-heading .button')
        await expect(controls).toHaveCount(3)
        for (const control of await controls.all()) {
          expect((await control.boundingBox())!.height).toBeCloseTo(34, 3)
          await expect(control).toHaveCSS('border-radius', '8px')
        }
        await expect(page.locator('.library-table th').first()).toHaveCSS('border-bottom-color', 'rgb(238, 238, 240)')
        if (width === 1600) await page.screenshot({ path: info.outputPath('aligned-library-controls.png'), scale: 'css' })
      }
    }
  }

})
