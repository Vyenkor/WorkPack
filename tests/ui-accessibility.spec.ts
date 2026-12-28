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
    const deferredScripts: string[] = []
    page.on('request', request => {
      if (request.resourceType() === 'script') deferredScripts.push(path.basename(new URL(request.url()).pathname))
    })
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
    await expect(page.locator('body')).toHaveCSS('font-size', '14px')
    await expect(page.locator('.home-page .empty')).toHaveText('暂无项目')
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(nav.getByRole('button')).toHaveText(['工作台', '项目', '待处理', '日历', '文件库', '客户档案', '已移除'])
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
    await expect(page.locator('.workspace-popover > button')).toHaveCount(3)
    await expect(page.getByRole('heading', { name: '更新动态' })).toHaveCount(0)
    await expect(page.locator('.workspace-popover')).toHaveCSS('transform', 'none')
    const compactMenu = (await page.locator('.workspace-popover').boundingBox())!
    const triggerBox = (await workspace.boundingBox())!
    expect(compactMenu.x).toBeCloseTo(triggerBox.x, 3)
    expect(compactMenu.y).toBeCloseTo(triggerBox.y + triggerBox.height + 4, 3)
    expect(compactMenu.width).toBe(184)
    expect(compactMenu.height).toBeLessThanOrEqual(120)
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
    await expect(newsModal.getByRole('button', { name: '关闭弹窗' })).toBeFocused()
    await expect(newsModal).toHaveCSS('transform', 'none')
    const newsModalBox = (await newsModal.boundingBox())!
    const titleBar = (await page.locator('.topbar').boundingBox())!
    expect((await newsBackdrop.boundingBox())!.y).toBeCloseTo(titleBar.y + titleBar.height, 2)
    await page.mouse.click(titleBar.x + 80, titleBar.y + titleBar.height / 2)
    await expect(newsModal).toBeVisible()
    await expect(newsModal.getByRole('heading', { name: '更新动态' })).toBeVisible()
    await expect(newsModal.locator('.whats-new time')).toContainText('v0.7.7')
    expect(deferredScripts.some(file => file.startsWith('ReleaseNotes-'))).toBe(true)
    expect(deferredScripts.some(file => file.startsWith('LicenseDetails-'))).toBe(false)
    await expect(newsModal.locator('.whats-new li')).toContainText(['客户档案', '项目归档', '数据保护'])
    await expect(newsModal.getByText('v0.3.1', { exact: true })).toHaveCount(1)
    const backdropFilter = await newsBackdrop.evaluate(el => getComputedStyle(el).backdropFilter)
    expect(backdropFilter).toContain('blur(')
    await expect(newsModal.locator('.whats-new li')).toHaveCount(3)
    const historyItems = newsModal.locator('.news-history .news-release')
    await expect(historyItems).toHaveCount(15)
    const latestHistory = historyItems.first()
    await expect(latestHistory.locator('summary')).toContainText('v0.7.6')
    await expect(latestHistory).not.toHaveAttribute('open', '')
    await latestHistory.locator('summary').click()
    await expect(latestHistory).toHaveAttribute('open', '')
    await expect(latestHistory.locator('li')).toContainText(['表头', '待处理默认显示全部文件', '月历日期格'])
    const history = (version: string) => historyItems.filter({ hasText: version }).locator('.news-release-items')
    await expect(history('v0.7.5').locator('li')).toContainText(['拖动侧栏', '工作台', '表单无法输入'])
    await expect(history('v0.7.4').locator('li')).toContainText(['工作台', '日历优先显示当天的事项', '改期'])
    await expect(history('v0.7.3').locator('li')).toContainText(['全局搜索', '日历列表'])
    await expect(history('v0.7.2').locator('li')).toContainText(['软件更新', '重启并更新', '签名'])
    await expect(history('v0.7.1').locator('li')).toContainText(['继续编辑', '标签', '编辑器'])
    await expect(history('v0.7.0').locator('li')).toContainText(['日历', '草稿箱', '最终版', '备份', 'Linear'])
    await expect(history('v0.6.0').locator('li')).toContainText(['侧栏开关', '下划线', '短暂高亮', '界面动效'])
    await expect(history('v0.5.0')).toContainText('客户确认稿')
    await expect(history('v0.5.0')).toContainText('删除附件会一并删除项目中的文件')
    await expect(history('v0.5.0')).toContainText('许可说明')
    await expect(history('v0.4.0')).toContainText('导出此版本')
    await expect(history('v0.4.0')).toContainText('恢复为新版本')
    await expect(history('v0.3.1')).toContainText('模板迁移支持中断后重试')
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
    const newsBody = newsModal.locator('.news-modal-body')
    for (const card of await newsModal.locator('.news-card').all()) {
      const cardMetrics = await card.evaluate(el => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }))
      expect(cardMetrics.scrollHeight).toBeLessThanOrEqual(cardMetrics.clientHeight + 2)
    }
    const newsBodyMetrics = await newsBody.evaluate(el => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }))
    expect(newsBodyMetrics.scrollHeight).toBeGreaterThan(newsBodyMetrics.clientHeight)
    const newsBodyBox = (await newsBody.boundingBox())!
    await page.mouse.move(newsBodyBox.x + newsBodyBox.width / 2, newsBodyBox.y + newsBodyBox.height / 2)
    await page.mouse.wheel(0, 400)
    await expect.poll(async () => await newsBody.evaluate(el => el.scrollTop), { timeout: 5000 }).toBeGreaterThan(0)
    await newsBody.evaluate(el => { el.scrollTop = 0 })
    await page.screenshot({ path: info.outputPath('workspace-news.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(newsModal).toHaveCount(0)
    await expect(workspace).toBeFocused()
    await expect(workspace).toHaveAttribute('aria-expanded', 'false')
    await workspace.click()
    await page.getByRole('button', { name: '许可说明', exact: true }).click()
    await expect(workspace).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.workspace-popover')).toHaveCount(0)
    const licenseBackdrop = page.locator('.modal-backdrop.news-backdrop')
    const licenseModal = page.locator('.modal-card.news-modal.license-modal')
    await expect(licenseBackdrop).toBeVisible()
    await expect(licenseModal).toBeVisible()
    await expect(licenseModal).toHaveCSS('transform', 'none')
    const licenseModalBox = (await licenseModal.boundingBox())!
    expect(licenseModalBox.height).toBeCloseTo(newsModalBox.height, 0)
    expect(await licenseBackdrop.evaluate(el => getComputedStyle(el).backdropFilter)).toContain('blur(')
    await expect(licenseModal.getByRole('heading', { name: '许可说明' })).toBeVisible()
    await expect(licenseModal).toContainText('PolyForm Noncommercial License 1.0.0')
    await expect(licenseModal).toContainText('Required Notice: Copyright 2026 Vyenkor (https://github.com/Vyenkor/WorkPack)')
    expect(deferredScripts.some(file => file.startsWith('LicenseDetails-'))).toBe(true)
    await expect(licenseModal.getByRole('button', { name: '关闭弹窗' })).toBeFocused()
    await expect(licenseModal.getByRole('heading', { name: 'Acceptance', exact: true })).toBeVisible()
    await expect(licenseModal.getByRole('heading', { name: 'Definitions', exact: true })).toBeVisible()
    await expect(licenseModal.getByRole('heading', { name: 'PolyForm 非商业许可证 1.0.0', exact: true })).toBeVisible()
    await expect(licenseModal.getByRole('heading', { name: '接受条款', exact: true })).toBeVisible()
    await expect(licenseModal.getByRole('heading', { name: '定义', exact: true })).toBeVisible()
    const blocks = licenseModal.locator('.license-block')
    await expect(blocks).toHaveCount(2)
    const enBox = (await blocks.nth(0).boundingBox())!
    const zhBox = (await blocks.nth(1).boundingBox())!
    expect(enBox.y).toBeLessThan(zhBox.y)
    const licenseText = await licenseModal.innerText()
    for (const label of ['英文版', '中文版', '英文原文', '中文译文']) {
      expect(licenseText).not.toContain(label)
    }
    const licenseLinkBtn = licenseModal.getByRole('button', { name: '查看协议', exact: true })
    await expect(licenseLinkBtn).toBeVisible()
    const brandLogo = licenseModal.locator('.license-brand-logo')
    await expect(brandLogo).toBeVisible()
    await expect(brandLogo).toHaveAttribute('alt', 'PolyForm')
    const logoImageState = await brandLogo.evaluate(el => {
      const img = el as HTMLImageElement
      return { complete: img.complete, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight }
    })
    expect(logoImageState).toEqual({ complete: true, naturalWidth: 1792, naturalHeight: 408 })
    const logoBox = (await brandLogo.boundingBox())!
    const licenseBtnBox = (await licenseLinkBtn.boundingBox())!
    const overviewMetaBox = (await licenseModal.locator('.license-overview-top .news-link-meta').boundingBox())!
    expect(logoBox.height).toBeCloseTo(26, 1)
    expect(logoBox.width / logoBox.height).toBeCloseTo(1792 / 408, 1)
    expect(logoBox.x + logoBox.width).toBeLessThanOrEqual(licenseBtnBox.x - 8)
    expect(logoBox.y + logoBox.height).toBeLessThanOrEqual(overviewMetaBox.y)
    await application.evaluate(({ shell }) => {
      const opened: string[] = []
      ;(globalThis as Record<string, unknown>).__workpackOpenedLicenseUrls = opened
      ;(globalThis as Record<string, unknown>).__workpackOrigLicenseOpenExternalDesc = Object.getOwnPropertyDescriptor(shell, 'openExternal')
      Object.defineProperty(shell, 'openExternal', {
        configurable: true,
        value: async (url: string) => {
          opened.push(url)
        }
      })
    })
    try {
      await licenseLinkBtn.click()
      await expect.poll(async () =>
        await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedLicenseUrls as string[]).length),
        { timeout: 5000 }
      ).toBe(1)
      const openedLicenseUrls = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedLicenseUrls as string[])
      expect(openedLicenseUrls).toEqual(['https://polyformproject.org/licenses/noncommercial/1.0.0'])
    } finally {
      await application.evaluate(({ shell }) => {
        const desc = (globalThis as Record<string, unknown>).__workpackOrigLicenseOpenExternalDesc as PropertyDescriptor | undefined
        if (desc) Object.defineProperty(shell, 'openExternal', desc)
      })
    }
    await page.screenshot({ path: info.outputPath('workspace-license.png'), scale: 'css' })
    const docMetrics = await licenseModal.locator('.license-document').evaluate(el => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight
    }))
    expect(docMetrics.scrollHeight).toBeLessThanOrEqual(docMetrics.clientHeight + 2)
    const licenseBody = licenseModal.locator('.news-modal-body')
    const licenseBodyMetrics = await licenseBody.evaluate(el => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight
    }))
    expect(licenseBodyMetrics.scrollHeight).toBeGreaterThan(licenseBodyMetrics.clientHeight + 1000)
    const licenseBodyBox = (await licenseBody.boundingBox())!
    await page.mouse.move(licenseBodyBox.x + licenseBodyBox.width / 2, licenseBodyBox.y + licenseBodyBox.height / 2)
    await page.mouse.wheel(0, 800)
    await expect.poll(async () => await licenseBody.evaluate(el => el.scrollTop), { timeout: 5000 }).toBeGreaterThan(0)
    const zhHeading = licenseModal.getByRole('heading', { name: 'PolyForm 非商业许可证 1.0.0', exact: true })
    await zhHeading.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await expect.poll(async () => {
      const box = await zhHeading.boundingBox()
      return Boolean(box && box.y >= licenseBodyBox.y - 1 && box.y + box.height <= licenseBodyBox.y + licenseBodyBox.height + 1)
    }, { timeout: 5000 }).toBe(true)
    await page.screenshot({ path: info.outputPath('workspace-license-zh.png'), scale: 'css' })
    const definitionsSection = blocks.nth(1).locator('.license-clause').last()
    await expect(definitionsSection.getByRole('heading', { name: '定义', exact: true })).toBeVisible()
    await definitionsSection.scrollIntoViewIfNeeded()
    await expect.poll(async () => {
      const box = await definitionsSection.boundingBox()
      return Boolean(box && box.y >= licenseBodyBox.y - 1 && box.y + box.height <= licenseBodyBox.y + licenseBodyBox.height + 1)
    }, { timeout: 5000 }).toBe(true)
    await page.keyboard.press('Escape')
    await expect(licenseModal).toHaveCount(0)
    await expect(workspace).toBeFocused()
    await expect(workspace).toHaveAttribute('aria-expanded', 'false')
    await workspace.click()
    await expect(news).toBeVisible()
    await page.getByRole('combobox', { name: '搜索项目或任意内容' }).click()
    await expect(workspace).toHaveAttribute('aria-expanded', 'false')
    await workspace.click()
    await expect(news).toBeVisible()
    await expect(page.getByRole('heading', { name: '更新动态' })).toHaveCount(0)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await expect(workspace).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.workspace-popover')).toHaveCount(0)
    const settingsBackdrop = page.locator('.modal-backdrop.news-backdrop')
    const settingsModal = page.locator('.modal-card.news-modal.settings-modal')
    await expect(settingsBackdrop).toBeVisible()
    await expect(settingsModal).toBeVisible()
    await expect(settingsModal).toHaveCSS('transform', 'none')
    const settingsStorageModalBox = (await settingsModal.boundingBox())!
    expect(settingsStorageModalBox.height).toBeCloseTo(newsModalBox.height, 0)
    expect(await settingsBackdrop.evaluate(el => getComputedStyle(el).backdropFilter)).toContain('blur(')
    await expect(settingsModal.getByRole('heading', { name: '设置' })).toBeVisible()
    await expect(settingsModal.locator('.storage-row')).toHaveCount(3)
    const migrationNotice = settingsModal.locator('.migration-notice')
    const noticeBox = (await migrationNotice.boundingBox())!
    const storageCardBox = (await settingsModal.locator('.settings-storage-card').boundingBox())!
    expect(noticeBox.width).toBeCloseTo(storageCardBox.width, 3)
    expect(noticeBox.height).toBeLessThanOrEqual(68)
    await expect(migrationNotice.locator('summary')).toHaveCSS('font-size', '13px')
    await expect(migrationNotice.locator('p').first()).toHaveCSS('font-size', '12px')
    await expect(migrationNotice.locator('details')).toHaveJSProperty('open', false)
    await expect(migrationNotice).not.toContainText('查看迁移说明')
    await page.screenshot({ path: info.outputPath('workspace-settings-storage.png'), scale: 'css' })
    await settingsModal.getByRole('tab', { name: '文档编辑器', exact: true }).click()
    await expect(settingsModal.getByRole('heading', { name: '默认文档编辑器' })).toBeVisible()
    const settingsEditorsModalBox = (await settingsModal.boundingBox())!
    expect(settingsEditorsModalBox.height).toBeCloseTo(newsModalBox.height, 0)
    await page.screenshot({ path: info.outputPath('workspace-settings-editors.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(settingsModal).toHaveCount(0)
    await expect(workspace).toBeFocused()
    await expect(workspace).toHaveAttribute('aria-expanded', 'false')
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
      await expect(page.locator('.workspace-popover')).toHaveCSS('transform', 'none')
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
