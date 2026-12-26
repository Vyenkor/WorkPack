import { chooseColumn, header, setStatus } from './header-controls'
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isolateClipboard } from './clipboard'

const electronExecutable = require('electron') as string
let application: ElectronApplication
let page: Page
let root: string

type Run = { target: string; property: string; duration: string }

async function launch(motion: 'on' | 'default', flags: string[] = []) {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-ui-'))
  const env: Record<string, string> = { ...process.env as Record<string, string>, WORKPACK_TEST_DATA: path.join(root, 'data') }
  if (motion === 'on') env.WORKPACK_TEST_MOTION = 'on'
  else delete env.WORKPACK_TEST_MOTION
  application = await _electron.launch({ executablePath: electronExecutable, args: [...flags, '.'], env })
  await isolateClipboard(application)
  page = await application.firstWindow()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}

async function recordRuns() {
  await page.evaluate(() => {
    const runs: Run[] = []
    Object.assign(window, { __motionRuns: runs })
    document.addEventListener('transitionrun', event => {
      const target = event.target as HTMLElement
      runs.push({ target: target.getAttribute('class') ?? '', property: event.propertyName, duration: getComputedStyle(target).transitionDuration })
    }, true)
  })
}

async function takeRuns() {
  return page.evaluate(() => (window as unknown as { __motionRuns: Run[] }).__motionRuns.splice(0))
}

function ranOn(runs: Run[], target: string, property: string) {
  return runs.some(run => run.target.split(' ').includes(target) && run.property === property)
}

test.afterEach(async () => {
  await application?.close()
  if (root && path.basename(root).startsWith('workpack-ui-')) fs.rmSync(root, { recursive: true, force: true })
})

test('end-to-end runs settle motion immediately by default', async () => {
  await launch('default')
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off')
  const duration = await page.evaluate(() => getComputedStyle(document.querySelector('.button, .workspace-switch')!).transitionDuration)
  expect(duration.split(',').every(value => Number.parseFloat(value) === 0)).toBe(true)
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '待处理' }).click()
  await expect(page.locator('.nav .nav-clock-minute')).toHaveCSS('animation-name', 'none')
})

test('表头平时隐藏列宽手柄，靠近边界、拖动或键盘聚焦时只显示当前手柄', async ({}, info) => {
  await launch('on')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
  const head = page.locator('.library-table thead')
  const header = head.locator('.column-trigger').nth(1)
  const grips = head.getByRole('separator')
  const category = grips.nth(1)
  const visible = () => grips.evaluateAll(nodes => nodes.flatMap((el, i) =>
    Number(getComputedStyle(el, '::after').opacity) > 0 ? [i] : []))
  await expect(grips).toHaveCount(5)
  await head.screenshot({ path: info.outputPath('header-idle.png') })
  await header.hover()
  await expect.poll(visible).toEqual([])
  await category.hover()
  await expect(category).toHaveCSS('cursor', 'col-resize')
  const opacity = () => category.evaluate(el => Number(getComputedStyle(el, '::after').opacity))
  await expect.poll(opacity).toBe(.6)
  await expect.poll(visible).toEqual([1])
  await head.screenshot({ path: info.outputPath('header-hover.png') })
  const box = (await category.boundingBox())!
  await page.mouse.down()
  await expect(category).toHaveAttribute('data-dragging', '')
  await page.mouse.move(box.x + 60, box.y + 80)
  expect(await category.evaluate(el => getComputedStyle(el, '::after').transitionDuration)).toBe('0s')
  expect(await opacity()).toBe(1)
  expect(await visible()).toEqual([1])
  await head.screenshot({ path: info.outputPath('header-drag.png') })
  await page.mouse.up()
  await expect(category).not.toHaveAttribute('data-dragging')
  await expect.poll(visible).toEqual([])
  await header.focus()
  await page.keyboard.press('Tab')
  await expect(category).toBeFocused()
  expect(await visible()).toEqual([1])
  await page.keyboard.press('Tab')
  await expect(grips.nth(2)).toBeFocused()
  await expect.poll(visible).toEqual([2])
  await page.keyboard.press('Tab')
  await expect.poll(visible).toEqual([])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await category.hover()
  expect(await category.evaluate(el => getComputedStyle(el, '::after').transitionDuration)).toBe('0s')
  expect(await visible()).toEqual([1])
})

test('template actions stay clickable after classifying files and switching filters with motion on', async () => {
  await launch('on')
  await page.evaluate(async () => {
    const api = window.workpack
    await api.saveLibraryCategory({ name: '交付' })
    for (let i = 1; i <= 10; i++) await api.saveLibraryFile({ name: '模板' + i, purpose: '', categoryId: null })
  })
  await page.reload()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
  const header = page.locator('.library-table th').nth(1).locator('.column-trigger')
  const filters = page.getByRole('group', { name: '文件分类' })
  await header.click()
  await filters.getByRole('button', { name: '未分类 10' }).click()
  const rows = page.locator('.library-table tbody tr')
  const more = rows.first().getByRole('button', { name: /操作$/ })
  const edit = page.getByRole('button', { name: '编辑模板', exact: true })
  const dialog = page.getByRole('dialog')
  const waitForFilter = () => page.locator('#library-panel-templates .table-wrap').evaluate(async table => {
    await Promise.all(table.getAnimations().map(animation => animation.finished))
  })
  await waitForFilter()
  for (let remaining = 10; remaining > 0; remaining--) {
    await expect(rows).toHaveCount(remaining)
    await more.click()
    await edit.click()
    await dialog.getByRole('combobox', { name: '分类' }).selectOption({ label: '交付' })
    await dialog.locator('button[type="submit"]').click()
    await expect(dialog).toHaveCount(0)
  }
  await expect(rows).toHaveCount(0)
  for (const filter of ['交付 10', '全部分类 10']) {
    await header.click()
    await filters.getByRole('button', { name: filter }).click()
    await expect(rows).toHaveCount(10)
    await waitForFilter()
    expect(await more.evaluate(button => {
      const box = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
    })).toBe(true)
    await more.click()
    await edit.click()
    await expect(dialog.getByRole('textbox', { name: '文件名称' })).toBeEditable()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  await rows.first().locator('.title-button').click()
  await dialog.getByRole('textbox', { name: '文件名称' }).fill('已归类模板')
  await dialog.locator('button[type="submit"]').click()
  await expect(rows.getByText('已归类模板', { exact: true })).toBeVisible()
})

test('menus, modals, drawer and toast animate in and out with motion on', async () => {
  await launch('on')
  await expect(page.locator('html')).not.toHaveAttribute('data-motion', 'off')
  await recordRuns()

  const workspace = page.getByRole('button', { name: '我的工作空间' })
  await workspace.click()
  await expect(page.locator('#workspace-menu')).toBeVisible()
  await expect.poll(async () => ranOn(await takeRuns(), 'workspace-popover', 'transform')).toBe(true)

  await page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(page.locator('.settings-modal')).toBeVisible()
  let runs = await takeRuns()
  await expect.poll(async () => { runs = runs.concat(await takeRuns()); return ranOn(runs, 'modal-card', 'transform') && ranOn(runs, 'modal-backdrop', 'opacity') }).toBe(true)
  expect(runs.find(run => run.target.includes('modal-card') && run.property === 'transform')?.duration).toContain('0.22s')

  await page.keyboard.press('Escape')
  await expect(page.locator('.modal-backdrop')).toHaveAttribute('inert', '')
  await expect(page.locator('.modal-backdrop')).toHaveCount(0)
  await expect(workspace).toBeFocused()

  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  await page.evaluate(async () => { await window.workpack.saveLibraryFile({ name: '发货清单', purpose: '核对货物', categoryId: null }) })
  await application.evaluate(({ dialog }, folder) => {
    Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
  }, projects)
  await workspace.click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await takeRuns()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').first()).toContainText(projects)
  await expect(page.locator('.toast.success')).toBeVisible()
  await expect.poll(async () => ranOn(await takeRuns(), 'toast', 'transform')).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.locator('.modal-backdrop')).toHaveCount(0)

  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('动效项目')
  await page.getByRole('textbox', { name: '客户名称' }).fill('测试客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('测试负责人')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(page.locator('.project-detail h1')).toHaveText('动效项目')

  await page.getByRole('button', { name: '新建事项' }).first().click()
  await page.getByRole('textbox', { name: '事项名称' }).fill('第一批')
  await page.getByRole('checkbox', { name: /发货清单/ }).check()
  await takeRuns()
  await page.locator('.modal-card button[type="submit"]').click()
  const drawer = page.locator('.event-drawer')
  await expect(drawer).toBeVisible()
  await expect.poll(async () => { runs = await takeRuns(); return ranOn(runs, 'event-drawer', 'transform') }).toBe(true)

  const fold = drawer.locator('.document-fold')
  const body = drawer.locator('.document-card-body')
  const fullHeight = (await body.boundingBox())!.height
  await fold.click()
  await expect.poll(async () => ranOn(await takeRuns(), 'document-card-body', 'height')).toBe(true)
  await expect(body).toHaveCSS('height', '0px')
  await fold.click()
  await expect.poll(async () => ranOn(await takeRuns(), 'document-card-body', 'height')).toBe(true)
  await expect.poll(async () => (await body.boundingBox())!.height).toBe(fullHeight)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await fold.click()
  await expect(body).toHaveCSS('transition-duration', '0s')
  await fold.click()
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  const menuTrigger = drawer.getByRole('button', { name: '事项操作' })
  await menuTrigger.click()
  await expect(page.locator('.action-menu-panel')).toBeVisible()
  await expect.poll(async () => ranOn(await takeRuns(), 'action-menu-panel', 'transform')).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.locator('.action-menu-panel')).toHaveCount(0)
  await expect(menuTrigger).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(page.locator('.drawer-scrim')).toHaveCount(0)

  await nav.getByRole('button', { name: '待处理' }).click()
  await page.locator('.pending-row').first().click()
  // Leave room for the new card and its focus anchor even at the minimum window height.
  await fold.click()
  await expect(body).toHaveCSS('height', '0px')
  const addItem = drawer.getByRole('button', { name: '添加文件项' })
  await addItem.click()
  await page.getByRole('textbox', { name: '文件名称' }).fill('随货附件')
  await page.evaluate(() => {
    const scroll = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (options) {
      if (this.hasAttribute('data-flip-key')) this.setAttribute('data-scrolled', '')
      scroll.call(this, options)
    }
  })
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(drawer.locator('[data-scrolled]')).toContainText('随货附件')
  await expect(page.locator('.pending-row[data-scrolled]')).toHaveCount(0)
  await expect(addItem).toBeFocused()
  await expect(addItem).toBeInViewport({ ratio: 1 })

  await drawer.locator('.document-card').last().evaluate(card => { card.style.minHeight = '200vh' })
  const drawerBox = await drawer.boundingBox()
  await addItem.click()
  await page.getByRole('textbox', { name: '文件名称' }).fill('屏外附件')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(drawer.locator('.document-card', { hasText: '屏外附件' })).toHaveCount(1)
  await expect(addItem).toBeFocused()
  const button = await addItem.boundingBox()
  expect(button!.y).toBeGreaterThanOrEqual(drawerBox!.y - 1)
  expect(button!.y + button!.height).toBeLessThanOrEqual(drawerBox!.y + drawerBox!.height + 1)
  await expect(drawer.locator('[data-scrolled]', { hasText: '屏外附件' })).toHaveCount(0)
})

test('sidebar icons open on the current page and close when left', async () => {
  await launch('on')
  const nav = page.getByRole('navigation', { name: '主导航' })
  const fill = (name: string) => nav.getByRole('button', { name, exact: true }).locator('.nav-fill')
  await expect(fill('工作台')).toHaveCSS('opacity', '0.18')
  await expect(fill('项目')).toHaveCSS('opacity', '0')
  await recordRuns()
  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await expect(fill('项目')).toHaveCSS('opacity', '0.18')
  await expect(fill('工作台')).toHaveCSS('opacity', '0')
  await expect(nav.getByRole('button', { name: '项目', exact: true }).locator('svg')).toHaveCSS('color', 'rgb(80, 91, 199)')
  const runs = await takeRuns()
  expect(ranOn(runs, 'nav-cube-flap-left', 'd')).toBe(true)
  expect(ranOn(runs, 'nav-inbox-letter', 'transform')).toBe(true)
  await expect(nav.getByRole('button', { name: '项目', exact: true }).locator('.nav-cube-flap-left')).toHaveCSS('d', 'path("M 3.75 7.35 L 1.15 6.35 L 9.4 1.75 L 12 2.75")')
  await nav.getByRole('button', { name: '日历' }).click()
  await expect(fill('日历')).toHaveCSS('opacity', '0.18')
  await expect(nav.locator('.nav-calendar-check')).toHaveCSS('stroke-dashoffset', '0px')
  await expect(fill('项目')).toHaveCSS('opacity', '0')
})

test('the pending hand sweeps clockwise once on pointer entry and resets without rewinding', async () => {
  await launch('on')
  const nav = page.getByRole('navigation', { name: '主导航' })
  const pending = nav.getByRole('button', { name: '待处理' })
  const projects = nav.getByRole('button', { name: '项目', exact: true })
  const hand = pending.locator('.nav-clock-minute')
  // Hold the animation so even a slow machine samples the same points on the dial.
  await page.addStyleTag({ content: '.nav-clock-minute { animation-play-state: paused !important; }' })
  await pending.click()
  const sweep = await hand.evaluate(element => {
    const animation = element.getAnimations()[0]
    if (!animation?.effect) return null
    const timing = animation.effect.getComputedTiming()
    const sample = (ms: number) => {
      animation.currentTime = ms
      return new DOMMatrix(getComputedStyle(element).transform)
    }
    const start = sample(20).b
    const middle = sample(Number(timing.duration) / 2).b
    return { duration: timing.duration, iterations: timing.iterations, start, middle }
  })
  expect(sweep).toMatchObject({ duration: 280, iterations: 1 })
  expect(sweep!.start).toBeGreaterThan(0)
  expect(sweep!.middle).toBeLessThan(0)
  await projects.click()
  const idle = () => hand.evaluate(element => [getComputedStyle(element).transform, element.getAnimations().length])
  expect(await idle()).toEqual(['none', 0])
  await pending.press('Enter')
  await expect(pending).toHaveAttribute('aria-current', 'page')
  expect(await idle()).toEqual(['none', 0])
  await pending.click()
  expect(await idle()).toEqual(['none', 0])
  await projects.click()
  await pending.click()
  expect(await hand.evaluate(element => element.getAnimations().length)).toBe(1)
  // Measure in the same task, before the preference observer can remove the entry class.
  const switched = await hand.evaluate(element => {
    document.documentElement.dataset.motion = 'reduce'
    return [getComputedStyle(element).transform, element.getAnimations().length]
  })
  expect(switched).toEqual(['none', 0])
  await expect(pending).not.toHaveClass(/sweep-clock/)
  await page.evaluate(() => { delete document.documentElement.dataset.motion })
  await projects.click()
  await pending.click()
  expect(await hand.evaluate(element => element.getAnimations().length)).toBe(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  expect(await idle()).toEqual(['none', 0])
  await expect(pending).not.toHaveClass(/sweep-clock/)
  await projects.click()
  await pending.click()
  expect(await idle()).toEqual(['none', 0])
  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await projects.click()
  await pending.click()
  expect(await idle()).toEqual(['none', 0])
})

test('产出列表只在切换筛选时淡入，输入和清除搜索词不重复淡入', async () => {
  await launch('on')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
  await page.getByRole('tab', { name: '产出文件' }).click()
  const table = page.getByRole('tabpanel', { name: '产出文件' }).locator('.table-wrap')
  await table.evaluate(element => {
    const animate = element.animate.bind(element)
    let fades = 0
    element.animate = (frames, options) => {
      if (frames && 'opacity' in frames) element.dataset.fadeCount = String(++fades)
      return animate(frames, options)
    }
  })
  const search = page.getByRole('searchbox', { name: '搜索产出文件' })
  await search.fill('签收')
  await chooseColumn(page, '当前版本', '已指定最终版')
  await expect(table).toHaveAttribute('data-fade-count', '1')
  await expect(search).toHaveValue('签收')
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await expect(header(page, '当前版本')).toHaveText('已指定最终版')
  await expect(table).toHaveAttribute('data-fade-count', '1')
})

test('reduced motion keeps fades but removes movement', async () => {
  await launch('on')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const tokens = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement)
    return ['--motion-shift-md', '--motion-scale-pop', '--motion-duration-moderate-2', '--motion-drawer-offset'].map(name => style.getPropertyValue(name).trim())
  })
  expect(tokens).toEqual(['0px', '1', '120ms', '0px'])
  const spinnerMotion = () => page.evaluate(() => {
    const button = document.createElement('button')
    button.className = 'button is-busy'
    const spinner = document.createElement('span')
    spinner.className = 'spinner'
    document.body.append(button, spinner)
    const names = { busy: getComputedStyle(button, '::before').animationName, spinner: getComputedStyle(spinner).animationName }
    button.remove()
    spinner.remove()
    return names
  })
  expect(await spinnerMotion()).toEqual({ busy: 'wp-pulse', spinner: 'wp-pulse' })
  await page.evaluate(() => {
    document.startViewTransition = () => { throw new Error('Unexpected sidebar animation') }
  })
  const icon = page.locator('.sidebar-toggle svg')
  const initialIcon = await icon.boundingBox()
  await page.getByRole('button', { name: '折叠侧栏' }).click()
  await expect(page.locator('.app-shell')).toHaveClass(/sidebar-collapsed/)
  expect(await icon.boundingBox()).toEqual(initialIcon)
  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('.sidebar-toggle').click()
  await expect(page.locator('.app-shell')).not.toHaveClass(/sidebar-collapsed/)
  expect(await icon.boundingBox()).toEqual(initialIcon)
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).focus()
  await page.keyboard.press('Enter')
  const options = page.getByRole('group', { name: '项目完成状态' })
  await options.getByRole('button', { name: '进行中' }).click()
  await expect.poll(() => options.evaluate(element => getComputedStyle(element, '::after').transitionDuration)).toBe('0s')
  expect(await spinnerMotion()).toEqual({ busy: 'wp-pulse', spinner: 'wp-pulse' })
})

test('pointer navigation, tabs and the motion setting animate; keyboard navigation does not', async () => {
  await launch('on')
  await page.evaluate(() => {
    const fades: number[] = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options)
      if (this.matches('.page-section')) fades.push(Number(animation.effect?.getTiming().duration))
      return animation
    }
    Object.assign(window, { fades })
  })
  const fades = () => page.evaluate(() => (window as unknown as { fades: number[] }).fades)

  const nav = page.getByRole('navigation', { name: '主导航' })
  const viewport = page.locator('main.view')
  const initialBox = await viewport.boundingBox()
  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  expect(await fades()).toEqual([200])
  await expect(viewport.locator(':scope > .page-section')).toHaveCount(1)
  expect(await viewport.boundingBox()).toEqual(initialBox)

  const segmented = page.getByRole('group', { name: '项目完成状态' })
  const before = await segmented.evaluate(element => getComputedStyle(element).getPropertyValue('--indicator-x'))
  await segmented.getByRole('button', { name: '进行中' }).click()
  await expect.poll(() => segmented.evaluate(element => getComputedStyle(element).getPropertyValue('--indicator-x'))).not.toBe(before)
  await expect.poll(() => segmented.evaluate(element => getComputedStyle(element, '::after').transitionDuration)).toContain('0.22')

  await page.keyboard.press('Alt+ArrowLeft')
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  expect(await fades()).toEqual([200])

  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const copy = page.getByRole('button', { name: '复制项目存储位置' })
  await copy.click()
  await expect(copy.locator('path')).toHaveAttribute('d', 'm4.5 12 5 5 10-10')
  await page.getByRole('tab', { name: '界面' }).click()
  await page.getByRole('group', { name: '界面动效' }).getByRole('button', { name: '减少' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce')
  await page.getByRole('button', { name: '跟随系统' }).click()
  await expect(page.locator('html')).not.toHaveAttribute('data-motion')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: '折叠侧栏' }).click()
  await expect(page.locator('.app-shell')).toHaveClass(/sidebar-collapsed/)
  await expect(page.locator('.sidebar')).toBeHidden()
})

test('restoring system motion slides both selections between their endpoints after restart', async () => {
  await launch('on')
  await page.evaluate(() => localStorage.setItem('workpack.motion', 'reduce'))
  await page.reload()
  await page.locator('.workspace-switch').click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '界面' }).click()
  await expect(page.locator('.motion-setting-row')).toContainText('不会滑动')
  await page.getByRole('button', { name: '跟随系统', exact: true }).click()
  await expect(page.locator('.motion-setting-row')).toContainText('会滑到新选项')
  await page.reload()
  await expect(page.locator('html')).not.toHaveAttribute('data-motion')

  for (const [view, name, role] of [['项目', '项目完成状态', 'group'], ['文件库', '文件库视图', 'tablist']] as const) {
    await page.locator('.nav').getByRole('button', { name: view, exact: true }).click()
    const group = page.getByRole(role, { name, exact: true })
    await expect(group).toHaveAttribute('data-indicator', 'ready')
    const edges = await group.evaluate(el => {
      const position = () => getComputedStyle(el, '::after').clipPath
      const from = position()
      el.querySelector<HTMLButtonElement>('button:last-child')!.click()
      return new Promise<string[]>(resolve => requestAnimationFrame(() => {
        const slide = el.getAnimations({ subtree: true }).find(a => a instanceof CSSTransition && a.transitionProperty === 'clip-path')
        if (!slide) return resolve([from, position(), position()])
        slide.pause()
        slide.currentTime = Number(slide.effect!.getTiming().duration) / 2
        const middle = position()
        slide.finish()
        resolve([from, middle, position()])
      }))
    })
    expect(new Set(edges).size, name).toBe(3)
  }
})

test('sidebar slides linearly without blocking the toggle or search', async () => {
  await launch('on')
  const button = page.locator('.sidebar-toggle')
  const box = (await button.boundingBox())!
  const toggle = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  // Pause on the class change. A round trip to the test process can outlast the entire transition.
  const shell = page.locator('.app-shell')
  const holdNextCollapse = () => shell.evaluate(el => {
    const observer = new MutationObserver(() => {
      if (!el.classList.contains('sidebar-collapsed')) return
      observer.disconnect()
      el.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === '--sidebar-fold')?.pause()
    })
    observer.observe(el, { attributes: true, attributeFilter: ['class'] })
  })
  const sample = () => shell.evaluate(async shell => {
    const slide = shell.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === '--sidebar-fold')
    if (!slide) throw new Error('Missing sidebar collapse transition')
    await slide.ready
    if (slide.playState !== 'paused') throw new Error('Sidebar transition was not paused')
    const duration = Number(slide.effect!.getTiming().duration)
    return [0, .5, .9].map(progress => {
      slide.currentTime = duration * progress
      const icon = shell.querySelector('.sidebar-toggle svg')!
      const panel = shell.querySelector('.sidebar')!.getBoundingClientRect()
      const rect = icon.getBoundingClientRect()
      return { x: rect.x, width: panel.right, live: icon.contains(document.elementFromPoint(rect.x + 5, rect.y + 5)) }
    })
  })
  // Locator.click() would wait for stability and mask dropped clicks.
  await holdNextCollapse()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await expect(button.locator('svg')).toHaveCSS('scale', 'none')
  await page.mouse.up()
  const [start, mid, end] = await sample()
  expect(start.x).toBeGreaterThan(mid.x)
  expect(mid.x).toBeGreaterThan(end.x)
  expect(mid.width / start.width).toBeCloseTo(.5, 2)
  expect((start.x - mid.x) / (start.x - end.x)).toBeCloseTo(.5 / .9, 2)
  expect([start, mid, end].every(frame => frame.live)).toBe(true)
  await toggle()
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  await shell.evaluate(el => el.getAnimations().forEach(a => a.finish()))
  await holdNextCollapse()
  await toggle()
  await sample()
  const search = page.locator('.global-search input')
  const field = (await search.boundingBox())!
  await page.mouse.click(field.x + 10, field.y + field.height / 2)
  await expect(search).toBeFocused()
})

test('the project page accepts a mouse click during its entrance', async () => {
  await launch('on')
  // Pause at creation. The 200 ms fade can finish before a Playwright
  // round trip returns on a busy desktop.
  await page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options)
      if (this.matches('.page-section.projects-page')) {
        Element.prototype.animate = animate
        animation.pause()
        animation.currentTime = 100
      }
      return animation
    }
  })
  await page.locator('.nav').getByRole('button', { name: '项目', exact: true }).click()
  const action = page.getByRole('button', { name: '新建项目', exact: true })
  const position = await action.evaluate(async el => {
    const fade = el.closest('.page-section')!.getAnimations()[0]
    if (!fade) throw new Error('Missing project page entrance')
    await fade.ready
    const { x, y, width, height } = el.getBoundingClientRect()
    return {
      x: x + width / 2, y: y + height / 2,
      time: fade.currentTime, state: fade.playState, duration: fade.effect?.getTiming().duration
    }
  })
  expect(position).toMatchObject({ time: 100, duration: 200, state: 'paused' })
  await page.mouse.click(position.x, position.y)
  await expect(page.locator('.modal-card')).toBeVisible()
})

test('pressing the edge of the workspace switch keeps the original hit box', async () => {
  await launch('on')
  const button = page.locator('.workspace-switch')
  for (const mode of ['system', 'off']) {
    if (mode === 'off') await page.evaluate(() => { document.documentElement.dataset.motion = 'off' })
    const bounds = (await button.boundingBox())!
    await page.mouse.move(bounds.x + 2, bounds.y + bounds.height / 2)
    await page.mouse.down()
    await button.evaluate(el => el.getAnimations({ subtree: true }).forEach(a => a.finish()))
    expect(await button.boundingBox()).toEqual(bounds)
    await page.mouse.up()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(button).toHaveAttribute('aria-expanded', 'false')
  }
})

test('selected backgrounds and underlines end at the button edges at 150% DPI', async ({}, info) => {
  await launch('on', ['--force-device-scale-factor=1.5'])
  async function check(groupName: string, label: string, underline = false) {
    const group = page.getByRole('group', { name: groupName, exact: true })
    const button = group.getByRole('button', { name: label, exact: true })
    await button.click()
    await expect(button).toHaveClass(/active/)
    const bounds = (await group.boundingBox())!
    const active = (await button.boundingBox())!
    // Sample the painted strip away from text. CSS geometry alone misses pixel snapping.
    const png = await group.screenshot({ path: info.outputPath(label + '.png'), animations: 'disabled' })
    const [left, right, width] = await application.evaluate(({ nativeImage }, { data, underline }) => {
      const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
      const { width, height } = image.getSize()
      const pixels = image.toBitmap()
      // At 150% scale the screenshot may include a fractional row below the border.
      const start = underline ? height - 6 : Math.floor(height * .16)
      const end = underline ? height : start + 1
      const selected = []
      for (let x = 0; x < width; x++) {
        for (let y = start; y < end; y++) {
          const i = (y * width + x) * 4
          if (Math.abs(pixels[i] - pixels[i + 2]) > (underline ? 60 : 14)) {
            selected.push(x)
            break
          }
        }
      }
      if (!selected.length) throw new Error('Missing painted selection indicator')
      return [selected[0], selected[selected.length - 1] + 1, width]
    }, { data: png.toString('base64'), underline })
    const scale = width / bounds.width
    expect(Math.abs(left / scale - (active.x - bounds.x))).toBeLessThan(2)
    expect(Math.abs(right / scale - (active.x + active.width - bounds.x))).toBeLessThan(2)
  }
  await page.locator('.nav button').nth(1).click()
  await check('项目完成状态', '进行中')
  await page.locator('.nav button').nth(2).click()
  await setStatus(page, '已完成')
  await expect(header(page, '待办状态')).toHaveText('已完成')
  await page.locator('.workspace-switch').click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '界面' }).click()
  await expect(page.locator('.settings-modal')).toHaveCSS('transform', 'none')
  await check('界面动效', '跟随系统')
  await check('界面动效', '减少')
})

test('rapid page switches keep the last destination and reset the scrolled viewport', async () => {
  await launch('on')
  const viewport = page.locator('main.view')
  await viewport.evaluate(element => {
    const home = element.querySelector<HTMLElement>('.home-page')!
    home.style.minHeight = '300vh'
    element.scrollTop = 400
  })
  await expect(viewport).toHaveJSProperty('scrollTop', 400)
  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.evaluate(element => {
    const buttons = element.querySelectorAll('button')
    for (const index of [1, 2, 3, 1, 0, 2]) buttons[index].click()
  })
  await expect(viewport.locator('.pending-page')).toBeVisible()
  await expect(viewport).toHaveJSProperty('scrollTop', 0)
  await expect(viewport.locator('.page-section')).toHaveCount(1)
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(viewport.locator('.home-page')).toBeVisible()
  await expect(page.locator(':root:active-view-transition-type(wp-page)')).toHaveCount(0)
})
