import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const electronExecutable = require('electron') as string
let application: ElectronApplication
let page: Page
let root: string

type Run = { target: string; property: string; duration: string }

async function launch(motion: 'on' | 'default') {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-ui-'))
  const env: Record<string, string> = { ...process.env as Record<string, string>, WORKPACK_TEST_DATA: path.join(root, 'data') }
  if (motion === 'on') env.WORKPACK_TEST_MOTION = 'on'
  else delete env.WORKPACK_TEST_MOTION
  application = await _electron.launch({ executablePath: electronExecutable, args: ['.'], env })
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
  await drawer.getByRole('button', { name: '添加文件项' }).click()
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

  await drawer.locator('.document-card').last().evaluate(card => { card.style.minHeight = '200vh' })
  const addItem = drawer.getByRole('button', { name: '添加文件项' })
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
  await page.getByRole('button', { name: '折叠侧栏' }).click()
  await expect(page.locator('.app-shell')).toHaveClass(/sidebar-collapsed/)
  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('.sidebar-toggle').click()
  await expect(page.locator('.app-shell')).not.toHaveClass(/sidebar-collapsed/)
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
    const kinds: string[] = []
    const start = document.startViewTransition.bind(document)
    document.startViewTransition = (callback => {
      const options = callback as { types?: string[] }
      kinds.push(...(options.types ?? []))
      const transition = start(callback)
      if (options.types?.includes('wp-page')) {
        const captured = transition.ready.then(() => {
          const style = (layer: string) => getComputedStyle(document.documentElement, `::view-transition-${layer}(wp-page)`)
          return [style('group').animationName, style('old').animationDuration, style('new').animationDuration,
            style('old').mixBlendMode, style('new').mixBlendMode]
        })
        Object.assign(window, { captured })
      }
      return transition
    }) as typeof document.startViewTransition
    Object.assign(window, { __viewKinds: kinds })
  })
  const kinds = () => page.evaluate(() => (window as unknown as { __viewKinds: string[] }).__viewKinds)

  const nav = page.getByRole('navigation', { name: '主导航' })
  const viewport = page.locator('main.view')
  const initialBox = await viewport.boundingBox()
  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { captured: Promise<string[]> }).captured))
    .toEqual(['none', '0.2s', '0.2s', 'plus-lighter', 'plus-lighter'])
  expect(await kinds()).toEqual(['wp-page'])
  await expect(viewport.locator(':scope > .page-section')).toHaveCount(1)
  expect(await viewport.boundingBox()).toEqual(initialBox)

  const segmented = page.getByRole('group', { name: '项目完成状态' })
  const before = await segmented.evaluate(element => getComputedStyle(element).getPropertyValue('--indicator-x'))
  await segmented.getByRole('button', { name: '进行中' }).click()
  await expect.poll(() => segmented.evaluate(element => getComputedStyle(element).getPropertyValue('--indicator-x'))).not.toBe(before)
  await expect.poll(() => segmented.evaluate(element => getComputedStyle(element, '::after').transitionDuration)).toContain('0.22')

  const count = (await kinds()).length
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  expect((await kinds()).length).toBe(count)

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
  await expect.poll(async () => (await kinds()).at(-1)).toBe('wp-sidebar')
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
