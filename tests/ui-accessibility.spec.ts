import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const electronExecutable = require('electron') as string

test('navigation, workspace menu, and storage settings follow the desktop layout', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-accessibility-'))
  const application = await _electron.launch({ executablePath: electronExecutable, args: ['.'], env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await application.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await expect(page).toHaveTitle('WorkPack')
    expect(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe('WorkPack')
    await page.evaluate(() => document.fonts.ready)
    const fontSession = await page.context().newCDPSession(page)
    await fontSession.send('DOM.enable')
    await fontSession.send('CSS.enable')
    const domDocument = await fontSession.send('DOM.getDocument')
    const latinNode = await fontSession.send('DOM.querySelector', { nodeId: domDocument.root.nodeId, selector: '.global-search kbd' })
    const platformFonts = await fontSession.send('CSS.getPlatformFontsForNode', { nodeId: latinNode.nodeId })
    expect(platformFonts.fonts.some(font => font.isCustomFont && /Inter/.test(font.familyName))).toBe(true)
    await fontSession.detach()
    await expect(page.locator('body')).toHaveCSS('font-size', '15px')
    await expect(page.getByRole('button', { name: '新建项目' })).toHaveCSS('font-size', '13px')
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(nav.locator('button')).toHaveCount(4)
    await expect(nav.getByRole('button', { name: '工作台' })).toHaveAttribute('aria-current', 'page')
    const footer = (await page.locator('.app-footer').boundingBox())!
    const emblem = (await page.locator('.footer-emblem').boundingBox())!
    expect(emblem.x - footer.x).toBe(24)
    expect(Math.abs(emblem.y + emblem.height / 2 - footer.y - footer.height / 2)).toBeLessThan(1)
    await expect(page.getByText('WorkPack', { exact: true })).toHaveCount(0)
    for (const icon of await nav.locator('svg.nav-icon').all()) {
      await expect(icon).toHaveAttribute('aria-hidden', 'true')
      await expect(icon).toHaveCSS('width', '16px')
    }
    await expect(page.locator('.workspace-avatar')).toHaveCount(0)
    const workspace = page.getByRole('button', { name: '我的工作空间' })
    await expect(workspace).toHaveCSS('font-size', '13px')
    await expect(workspace.locator('.workspace-name')).toHaveCSS('font-weight', '500')
    await expect(workspace.locator('svg')).toHaveAttribute('data-icon', 'chevrons-up-down')
    await expect(workspace).toHaveCSS('background-color', 'rgb(248, 248, 249)')
    await expect(workspace).toHaveCSS('border-top-style', 'none')
    await expect(workspace).not.toHaveCSS('box-shadow', 'none')
    await expect(nav).toHaveCSS('border-top-style', 'solid')
    expect(await nav.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth))).toBeGreaterThan(0)
    await workspace.click()
    await expect(workspace).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('.workspace-popover > button')).toHaveCount(2)
    await expect(page.getByRole('heading', { name: '更新动态' })).toHaveCount(0)
    const compactMenu = (await page.locator('.workspace-popover').boundingBox())!
    const triggerBox = (await workspace.boundingBox())!
    expect(compactMenu.x).toBeCloseTo(triggerBox.x, 3)
    expect(compactMenu.y).toBeCloseTo(triggerBox.y + triggerBox.height + 4, 3)
    expect(compactMenu.width).toBe(184)
    expect(compactMenu.height).toBeLessThanOrEqual(80)
    await page.screenshot({ path: info.outputPath('workspace-menu.png'), scale: 'css' })
    await page.keyboard.press('Tab')
    const news = page.getByRole('button', { name: 'News', exact: true })
    await expect(news).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(workspace).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.workspace-popover')).toHaveCount(0)
    const newsBackdrop = page.locator('.modal-backdrop.news-backdrop')
    const newsModal = page.locator('.modal-card.news-modal')
    await expect(newsBackdrop).toBeVisible()
    await expect(newsModal).toBeVisible()
    const titleBar = (await page.locator('.topbar').boundingBox())!
    expect((await newsBackdrop.boundingBox())!.y).toBeCloseTo(titleBar.y + titleBar.height, 2)
    await page.mouse.click(titleBar.x + 80, titleBar.y + titleBar.height / 2)
    await expect(newsModal).toBeVisible()
    await expect(newsModal.getByRole('heading', { name: '更新动态' })).toBeVisible()
    await expect(newsModal.locator('.whats-new time')).toContainText('v0.4.0')
    await expect(newsModal.locator('.whats-new')).toContainText('导出此版本')
    await expect(newsModal.locator('.whats-new')).toContainText('恢复为新版本')
    await expect(newsModal.getByText('v0.3.1', { exact: true })).toHaveCount(1)
    const backdropFilter = await newsBackdrop.evaluate(el => getComputedStyle(el).backdropFilter)
    expect(backdropFilter).toContain('blur(')
    await expect(newsModal.locator('.whats-new li')).toHaveCount(4)
    const historyItems = newsModal.locator('.news-history .news-release')
    await expect(historyItems).toHaveCount(5)
    const latestHistory = historyItems.first()
    await expect(latestHistory).not.toHaveAttribute('open', '')
    await latestHistory.locator('summary').click()
    await expect(latestHistory).toHaveAttribute('open', '')
    await expect(latestHistory.locator('.news-release-items')).toContainText('模板迁移支持中断后重试')
    await latestHistory.locator('summary').click()
    await expect(latestHistory).not.toHaveAttribute('open', '')
    const repoBtn = newsModal.getByRole('button', { name: '前往仓库', exact: true })
    const releaseBtn = newsModal.getByRole('button', { name: '查看最新版', exact: true })
    await expect(repoBtn).toBeVisible()
    await expect(releaseBtn).toBeVisible()
    await application.evaluate(({ shell }) => {
      const opened: string[] = []
      ;(globalThis as Record<string, unknown>).__workpackOpenedExternalUrls = opened
      ;(globalThis as Record<string, unknown>).__workpackOrigOpenExternalDesc = Object.getOwnPropertyDescriptor(shell, 'openExternal')
      Object.defineProperty(shell, 'openExternal', {
        configurable: true,
        value: async (url: string) => {
          opened.push(url)
        }
      })
    })
    try {
      await repoBtn.click()
      await releaseBtn.click()
      await expect.poll(async () =>
        await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedExternalUrls as string[]).length),
        { timeout: 5000 }
      ).toBe(2)
      const openedUrls = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedExternalUrls as string[])
      expect(openedUrls).toEqual([
        'https://github.com/Vyenkor/WorkPack',
        'https://github.com/Vyenkor/WorkPack/releases/latest'
      ])
    } finally {
      await application.evaluate(({ shell }) => {
        const desc = (globalThis as Record<string, unknown>).__workpackOrigOpenExternalDesc as PropertyDescriptor | undefined
        if (desc) Object.defineProperty(shell, 'openExternal', desc)
      })
    }
    await page.screenshot({ path: info.outputPath('workspace-news.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(newsModal).toHaveCount(0)
    await expect(workspace).toBeFocused()
    await expect(workspace).toHaveAttribute('aria-expanded', 'false')
    await workspace.click()
    await expect(news).toBeVisible()
    await page.getByRole('searchbox', { name: '搜索项目或任意内容' }).click()
    await expect(workspace).toHaveAttribute('aria-expanded', 'false')
    await workspace.click()
    await expect(news).toBeVisible()
    await expect(page.getByRole('heading', { name: '更新动态' })).toHaveCount(0)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
    await expect(page.locator('.storage-row')).toHaveCount(3)
    const migrationNotice = page.locator('.migration-notice')
    const noticeBox = (await migrationNotice.boundingBox())!
    const storageRowBox = (await page.locator('.storage-row').first().boundingBox())!
    expect(noticeBox.width).toBeCloseTo(storageRowBox.width, 3)
    expect(noticeBox.height).toBeLessThanOrEqual(68)
    await expect(migrationNotice.locator('strong')).toHaveCSS('font-size', '13px')
    await expect(migrationNotice.locator('p').first()).toHaveCSS('font-size', '12px')
    await expect(migrationNotice.locator('details')).toHaveCount(0)
    await expect(migrationNotice).not.toContainText('查看迁移说明')
    await page.screenshot({ path: info.outputPath('compact-migration-notice.png'), scale: 'css' })
    const popoverShadow = await page.locator('.workspace-popover').count()
    expect(popoverShadow).toBe(0)
    await nav.getByRole('button', { name: '文件库' }).click()
    await expect(nav.getByRole('button', { name: '文件库' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { name: '文件库', exact: true })).toBeVisible()
    await page.getByRole('button', { name: '添加文件模板' }).click()
    await expect(page.locator('.modal-card')).toBeVisible()
    await expect(page.getByRole('textbox', { name: '文件名称' })).toBeFocused()
    await expect(page.locator('.modal-card')).toHaveCSS('border-top-left-radius', '12px')
    await page.keyboard.press('Escape')
    await expect(page.locator('.modal-card')).toHaveCount(0)
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1050, 700))
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(1050)
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await application.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
      await workspace.click()
      const trigger = (await workspace.boundingBox())!
      const popup = (await page.locator('.workspace-popover').boundingBox())!
      expect(popup.x).toBeCloseTo(trigger.x, 3)
      expect(popup.y).toBeCloseTo(trigger.y + trigger.height + 4, 3)
      expect(popup.x).toBeGreaterThanOrEqual(0)
      expect(popup.x + popup.width).toBeLessThan(width)
      expect(popup.y + popup.height).toBeLessThan(height)
      await news.click()
      const modalBox = (await page.locator('.modal-card.news-modal').boundingBox())!
      expect(modalBox.x).toBeGreaterThanOrEqual(0)
      expect(modalBox.x + modalBox.width).toBeLessThanOrEqual(width)
      expect(modalBox.y).toBeGreaterThanOrEqual(0)
      expect(modalBox.y + modalBox.height).toBeLessThanOrEqual(height)
      await page.keyboard.press('Escape')
      await expect(page.locator('.news-modal')).toHaveCount(0)
    }
  } finally { await application.close(); fs.rmSync(root, { recursive: true, force: true }) }
})
