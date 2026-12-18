import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const runPowerShell = promisify(execFile)

let app: ElectronApplication
let page: Page
let root: string

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-navigation-'))
  app = await _electron.launch({
    executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') }
  })
  page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
  await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeVisible()
})

test.afterEach(async () => {
  await app?.close()
  const resolved = path.resolve(root)
  if (resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith('workpack-navigation-')) {
    fs.rmSync(resolved, { recursive: true, force: true })
  }
})

function nav(name: string) {
  return page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true })
}
function tools() { return page.getByRole('navigation', { name: '页面导航' }) }
function back() { return tools().getByRole('button', { name: '返回上一步' }) }
function forward() { return tools().getByRole('button', { name: '前进一步' }) }

test('toolbar stays available when collapsed and follows page navigation branches', async ({}, info) => {
  await expect(tools().getByRole('button')).toHaveCount(3)
  await expect(back()).toBeDisabled()
  await expect(forward()).toBeDisabled()
  const toolRow = (await tools().boundingBox())!
  const currentPage = (await page.locator('.breadcrumb').boundingBox())!
  const workspace = (await page.locator('.workspace-control').boundingBox())!
  expect(Math.abs(toolRow.y + toolRow.height / 2 - currentPage.y - currentPage.height / 2)).toBeLessThan(1)
  expect(toolRow.y + toolRow.height).toBeLessThanOrEqual(workspace.y)
  const expandedPanel = (await page.locator('.view').boundingBox())!
  const expandedFooter = (await page.locator('.app-footer').boundingBox())!
  expect(expandedPanel.y + expandedPanel.height).toBe(expandedFooter.y)
  await expect(page.locator('.footer-emblem')).toBeVisible()
  await expect(page.locator('.footer-emblem img')).toBeVisible()
  await expect.poll(() => page.locator('.footer-emblem img').evaluate(img => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0)).toBe(true)
  const expandedSidebar = (await page.locator('.sidebar').boundingBox())!
  const expandedEmblem = (await page.locator('.footer-emblem').boundingBox())!
  const expandedLogoImg = (await page.locator('.footer-emblem img').boundingBox())!
  expect(expandedEmblem.x - expandedFooter.x).toBe(24)
  expect(Math.abs(expandedEmblem.y + expandedEmblem.height / 2 - expandedFooter.y - expandedFooter.height / 2)).toBeLessThan(1)
  expect(Math.abs(expandedEmblem.width - expandedLogoImg.width)).toBeLessThan(1)
  expect(expandedEmblem.width).toBeGreaterThan(expandedEmblem.height * 3)
  expect(expandedEmblem.x + expandedEmblem.width).toBeLessThan(expandedSidebar.x + expandedSidebar.width)

  await nav('项目').click()
  await page.getByRole('searchbox', { name: '搜索项目', exact: true }).fill('保留筛选')
  await nav('文件库').click()
  await back().click()
  await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  await expect(page.getByRole('searchbox', { name: '搜索项目', exact: true })).toHaveValue('保留筛选')
  await expect(forward()).toBeEnabled()
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeVisible()
  await expect(back()).toBeDisabled()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  await nav('待处理').click()
  await expect(forward()).toBeDisabled()
  await nav('待处理').click()

  const expandedWidth = await page.locator('.view').evaluate(element => element.clientWidth)
  await expect(tools().locator('.sidebar-toggle svg')).toHaveAttribute('data-icon', 'sidebar')
  await tools().getByRole('button', { name: '折叠侧栏' }).click()
  await expect(page.locator('.sidebar')).toBeHidden()
  await expect(tools().getByRole('button', { name: '展开侧栏' })).toHaveAttribute('aria-expanded', 'false')
  await expect(tools().locator('.sidebar-toggle svg')).toHaveAttribute('data-icon', 'sidebar-collapsed')
  expect(await page.locator('.view').evaluate(element => element.clientWidth)).toBeGreaterThan(expandedWidth)
  const row = (await tools().boundingBox())!
  const breadcrumb = (await page.locator('.breadcrumb').boundingBox())!
  expect(row.y).toBe(toolRow.y)
  expect(Math.abs(row.y + row.height / 2 - breadcrumb.y - breadcrumb.height / 2)).toBeLessThan(1)
  expect(row.x + row.width).toBeLessThanOrEqual(breadcrumb.x)
  for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
    const margins = await page.locator('.view').evaluate(element => {
      const box = element.getBoundingClientRect()
      return { left: box.left, right: innerWidth - box.right, bottom: innerHeight - box.bottom }
    })
    expect(margins.left).toBe(8)
    expect(margins.right).toBe(8)
    expect(margins.bottom).toBe(40)
    await expect(page.locator('.footer-emblem')).toBeVisible()
    const footer = (await page.locator('.app-footer').boundingBox())!
    const emblem = (await page.locator('.footer-emblem').boundingBox())!
    const logoImg = (await page.locator('.footer-emblem img').boundingBox())!
    expect(emblem.x - footer.x).toBe(24)
    expect(Math.abs(emblem.y + emblem.height / 2 - footer.y - footer.height / 2)).toBeLessThan(1)
    expect(emblem.width).toBeCloseTo(24, 0)
    expect(emblem.width).toBeLessThan(logoImg.width / 2)
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
  await back().click()
  await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  await forward().click()
  await expect(page.getByRole('heading', { name: '待处理事项', exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('collapsed.png'), scale: 'css' })
  await tools().getByRole('button', { name: '展开侧栏' }).click()
  await expect(page.locator('.sidebar')).toBeVisible()
  await expect(tools().locator('.sidebar-toggle svg')).toHaveAttribute('data-icon', 'sidebar')
  await expect(nav('待处理')).toHaveAttribute('aria-current', 'page')
  await expect.poll(async () => {
    const restored = (await page.locator('.footer-emblem').boundingBox())!
    return Math.abs(restored.width - expandedEmblem.width)
  }).toBeLessThan(1)
  await page.screenshot({ path: info.outputPath('expanded.png'), scale: 'css' })
})

test('navigation restores specific projects, skips deleted projects and protects an open form', async () => {
  const parent = path.join(root, 'projects')
  fs.mkdirSync(parent)
  await app.evaluate(({ dialog }, folder) => {
    Object.defineProperty(dialog, 'showOpenDialog', {
      configurable: true, value: async () => ({ canceled: false, filePaths: [folder] })
    })
  }, parent)
  await page.evaluate(() => window.workpack.chooseStorageLocation('project'))
  for (const name of ['项目甲', '项目乙']) {
    await nav('项目').click()
    await page.getByRole('button', { name: '新建项目', exact: true }).click()
    await page.getByRole('textbox', { name: '项目名称', exact: true }).fill(name)
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(page.getByRole('textbox', { name: '项目名称', exact: true })).toHaveValue(name)
    await page.getByRole('textbox', { name: '客户名称', exact: true }).fill('演示客户')
    await page.getByRole('textbox', { name: '负责人', exact: true }).fill('测试负责人')
    await page.locator('.modal-card button[type="submit"]').click()
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  await nav('文件库').click()
  await back().click()
  await expect(page.getByRole('heading', { name: '项目乙', exact: true })).toBeVisible()
  await back().click()
  await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  await back().click()
  await expect(page.getByRole('heading', { name: '项目甲', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '项目操作', exact: true }).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '删除项目', exact: true }).click()
  await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  await expect(page.locator('.project-card')).toHaveCount(1)
  await back().click()
  await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeVisible()
  await forward().click()
  await expect(page.getByRole('heading', { name: '项目', exact: true })).toBeVisible()
  await expect(page.locator('.project-card')).toHaveCount(1)
  await expect(forward()).toBeDisabled()
})

test('integrated title bar keeps drag regions, clear control spacing, and zero overlap at minimum and maximized sizes', async ({}, info) => {
  await expect(page.locator('.topbar')).toHaveCSS('background-color', 'rgb(237, 237, 238)')
  const regions = await page.evaluate(() => {
    const read = (selector: string) => {
      const style = getComputedStyle(document.querySelector(selector)!)
      return (style as unknown as Record<string, string>).appRegion || (style as unknown as Record<string, string>).webkitAppRegion || ''
    }
    return {
      topbar: read('.topbar'),
      sidebarTools: read('.sidebar-tools'),
      topbarActions: read('.topbar-actions'),
      sidebarToggle: read('.sidebar-tools .sidebar-toggle')
    }
  })
  expect(regions.topbar).toBe('drag')
  expect(regions.sidebarTools).toBe('drag')
  expect(regions.topbarActions).toBe('no-drag')
  expect(regions.sidebarToggle).toBe('no-drag')

  const hwnd = process.platform === 'win32' ? await nativeWindowHandle() : null
  async function verifyTopbarGeometry(label: string) {
    // The native hit test runs in another process. Sample coordinates only once the toolbar stops moving.
    await page.locator('.app-shell').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    const metrics = await page.evaluate(() => {
      const overlayApi = (navigator as unknown as {
        windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect(): DOMRect }
      }).windowControlsOverlay
      const overlayRect = overlayApi?.visible ? overlayApi.getTitlebarAreaRect() : null
      const searchBox = document.querySelector('.global-search')!.getBoundingClientRect()
      const breadcrumbBox = document.querySelector('.breadcrumb')!.getBoundingClientRect()
      const toolCenters = Array.from(document.querySelectorAll('.sidebar-tools button'), button => {
        const box = button.getBoundingClientRect()
        return box.left + box.width / 2
      })
      return {
        innerWidth,
        devicePixelRatio,
        toolCenters,
        overlayVisible: Boolean(overlayApi?.visible),
        overlay: overlayRect ? { x: overlayRect.x, y: overlayRect.y, width: overlayRect.width, height: overlayRect.height } : null,
        searchBox: { x: searchBox.x, y: searchBox.y, width: searchBox.width, height: searchBox.height },
        breadcrumbBox: { x: breadcrumbBox.x, width: breadcrumbBox.width }
      }
    })
    expect(metrics.searchBox.y, label).toBeGreaterThanOrEqual(0)
    expect(metrics.searchBox.y + metrics.searchBox.height, label).toBeLessThanOrEqual(44)
    expect(metrics.searchBox.x, label).toBeGreaterThanOrEqual(metrics.breadcrumbBox.x)
    if (hwnd !== null) expect(metrics.overlayVisible, label).toBe(true)
    if (metrics.overlayVisible && metrics.overlay) {
      expect(metrics.overlay.height, label).toBe(44)
      expect(metrics.overlay.width, label).toBeLessThan(metrics.innerWidth)
      expect(metrics.searchBox.x + metrics.searchBox.width, label).toBeLessThanOrEqual(metrics.overlay.x + metrics.overlay.width - 16)
      if (hwnd !== null) {
        const [toggleX, backX, forwardX] = metrics.toolCenters
        const gap = metrics.innerWidth - metrics.overlay.x - metrics.overlay.width
        const centerY = metrics.overlay.y + metrics.overlay.height / 2
        const point = (x: number) => ({
          x: Math.round(x * metrics.devicePixelRatio),
          y: Math.round(centerY * metrics.devicePixelRatio)
        })
        expect(await inspectWin32HitTests(hwnd, {
          toggle: point(toggleX), back: point(backX), forward: point(forwardX),
          drag: point(metrics.searchBox.x - 32),
          search: point(metrics.searchBox.x + metrics.searchBox.width / 2),
          minimize: point(metrics.innerWidth - gap * 5 / 6),
          maximizeOrRestore: point(metrics.innerWidth - gap / 2),
          close: point(metrics.innerWidth - gap / 6)
        }), label).toEqual({
          // WM_NCHITTEST returns HTCLIENT for WebContents and distinct codes for window controls.
          toggle: 1, back: 1, forward: 1, drag: 2, search: 1,
          minimize: 8, maximizeOrRestore: 9, close: 20
        })
      }
    } else {
      expect(metrics.searchBox.x + metrics.searchBox.width, label).toBeLessThanOrEqual(metrics.innerWidth - 16)
    }
  }

  // Minimum window size (1050x700), both expanded and collapsed sidebar.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
  await verifyTopbarGeometry('min-width-expanded')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await expect(page.getByRole('button', { name: '新建项目' })).toHaveCSS('font-size', '13px')
  await page.getByRole('button', { name: '新建项目', exact: true }).first().click()
  const projectDialog = page.getByRole('dialog', { name: '新建项目' })
  await expect(projectDialog).toBeVisible()
  await verifyTopbarGeometry('min-width-modal')
  const searchBox = (await page.locator('.global-search').boundingBox())!
  await page.mouse.click(searchBox.x - 32, searchBox.y + searchBox.height / 2)
  await expect(projectDialog).toBeVisible()
  await page.locator('.modal-backdrop').click({ position: { x: 8, y: 8 } })
  await expect(projectDialog).toHaveCount(0)
  const searchInput = page.getByRole('searchbox', { name: '搜索项目或任意内容' })
  await searchInput.click()
  await searchInput.fill('测试搜索')
  await expect(searchInput).toHaveValue('测试搜索')
  await searchInput.fill('')
  await tools().getByRole('button', { name: '折叠侧栏' }).click()
  await verifyTopbarGeometry('min-width-collapsed')
  await page.screenshot({ path: info.outputPath('titlebar-min-width.png'), scale: 'css' })
  await tools().getByRole('button', { name: '展开侧栏' }).click()

  // Maximized state.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize())
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())).toBe(true)
  await verifyTopbarGeometry('maximized-expanded')
  await searchInput.click()
  await searchInput.fill('最大化搜索')
  await expect(searchInput).toHaveValue('最大化搜索')
  await searchInput.fill('')
  await page.screenshot({ path: info.outputPath('titlebar-maximized.png'), scale: 'css' })
  await tools().getByRole('button', { name: '折叠侧栏' }).click()
  await verifyTopbarGeometry('maximized-collapsed')
  await tools().getByRole('button', { name: '展开侧栏' }).click()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
})

async function nativeWindowHandle() {
  return app.evaluate(({ BrowserWindow }) => {
    const handle = BrowserWindow.getAllWindows()[0].getNativeWindowHandle()
    return handle.length >= 8 ? Number(handle.readBigUInt64LE(0)) : handle.readUInt32LE(0)
  })
}

async function inspectWin32HitTests(hwnd: number, points: Record<string, { x: number; y: number }>) {
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WindowHitTest {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
  [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint ms, out IntPtr result);
}
"@
[WindowHitTest]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
$hwnd = [IntPtr]${hwnd}
$points = '${JSON.stringify(points)}' | ConvertFrom-Json
$origin = New-Object WindowHitTest+Point
if (-not [WindowHitTest]::ClientToScreen($hwnd, [ref]$origin)) { throw 'ClientToScreen failed' }
$results = [ordered]@{}
foreach ($point in $points.PSObject.Properties) {
  $x = $origin.X + $point.Value.x
  $y = $origin.Y + $point.Value.y
  $position = ($x -band 65535) -bor (($y -band 65535) -shl 16)
  $hit = [IntPtr]::Zero
  if ([WindowHitTest]::SendMessageTimeout($hwnd, 0x84, [IntPtr]::Zero, [IntPtr]$position, 2, 2000, [ref]$hit) -eq [IntPtr]::Zero) {
    throw ('WM_NCHITTEST failed for ' + $point.Name)
  }
  $results[$point.Name] = $hit.ToInt32()
}
$results | ConvertTo-Json -Compress
`
  const { stdout } = await runPowerShell('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 15_000 })
  return JSON.parse(stdout) as Record<string, number>
}

async function inspectWin32WindowRgnType(hwnd: number) {
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinRgnCheck {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern int GetWindowRgnBox(IntPtr hWnd, out RECT r);
}
"@
[WinRgnCheck]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
$rgnBox = New-Object WinRgnCheck+RECT
[WinRgnCheck]::GetWindowRgnBox([IntPtr]${hwnd}, [ref]$rgnBox)
`
  return await new Promise<number>((resolve, reject) => {
    execFile('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message))
      else resolve(Number.parseInt(stdout.trim(), 10))
    })
  })
}

test('main window keeps native shadow without custom SetWindowRgn or companion windows across states', async () => {
  const windowState = () => app.evaluate(({ BaseWindow, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    return {
      browserCount: BrowserWindow.getAllWindows().length,
      baseCount: BaseWindow.getAllWindows().length,
      hasShadow: win.hasShadow()
    }
  })

  await expect.poll(windowState).toEqual({
    browserCount: 1,
    baseCount: 1,
    hasShadow: true
  })
  await expect(page.locator('.app-shell')).not.toHaveClass(/window-custom-rounded/)
  await expect(page.locator('.window-resize-handle')).toHaveCount(0)

  if (process.platform === 'win32') {
    const hwnd = await nativeWindowHandle()

    expect(await inspectWin32WindowRgnType(hwnd)).toBe(0)

    for (const [cw, ch] of [[1051, 701], [1180, 780]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [cw, ch])
      await expect.poll(async () => {
        const [actualW, actualH] = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize())
        return Math.abs(actualW - cw) <= 2 && Math.abs(actualH - ch) <= 2
      }).toBe(true)
      expect(await inspectWin32WindowRgnType(hwnd)).toBe(0)
    }

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize())
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())).toBe(true)
    expect(await inspectWin32WindowRgnType(hwnd)).toBe(0)

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize())
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())).toBe(false)
    expect(await inspectWin32WindowRgnType(hwnd)).toBe(0)
    await expect.poll(windowState).toEqual({
      browserCount: 1,
      baseCount: 1,
      hasShadow: true
    })
  }
})
