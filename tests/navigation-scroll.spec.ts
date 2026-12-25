import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

for (const reduced of [false, true]) test(reduced ? 'history restores scroll positions with reduced motion' : 'history restores each page and calendar agenda scroll position', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-scroll-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data'), WORKPACK_TEST_MOTION: reduced ? 'on' : 'off' } })
  try {
    const page = await app.firstWindow()
    if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' })
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true,
        value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.evaluate(() => window.workpack.chooseStorageLocation('project'))
    await page.evaluate(async () => {
      const api = window.workpack
      const common = { customer: '客户', contact: '', owner: '负责人', note: '' }
      const first = await api.saveProject({ ...common, name: '项目00' })
      for (let i = 1; i < 36; i++) await api.saveProject({ ...common, name: '项目' + String(i).padStart(2, '0') })
      const today = new Date()
      const date = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-')
      for (let i = 0; i < 36; i++) {
        const name = '事项' + String(i).padStart(2, '0')
        const eventId = await api.createLibraryEvent({ projectId: first, name, date })
        await api.saveItem({ eventId, name: '文件' + i, note: '' })
        await api.saveLibraryFile({ name: '模板' + String(i).padStart(2, '0'), purpose: '' })
      }
    })
    await page.reload()
    const nav = (name: string) => page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true })
    const back = () => page.keyboard.press('Alt+ArrowLeft')
    const forward = () => page.keyboard.press('Alt+ArrowRight')
    const position = async (selector: string, top: number) => {
      const el = page.locator(selector)
      const value = await el.evaluate((node, y) => {
        node.scrollTop = y
        return { top: node.scrollTop, max: node.scrollHeight - node.clientHeight }
      }, top)
      expect(value.max).toBeGreaterThan(top)
      expect(value.top).toBe(top)
      return value.top
    }
    const restored = (selector: string, top: number) =>
      expect.poll(() => page.locator(selector).evaluate(node => node.scrollTop)).toBeCloseTo(top, 0)
    const main = 'main.view'
    // The responsive grid changes row count. Center the target before measuring so
    // Playwright doesn't scroll a partially visible card again when clicking it.
    const openScrolledProject = async () => {
      await nav('项目').click()
      const card = page.locator('.project-card-main').filter({ hasText: '项目12' })
      await card.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }))
      const top = await page.locator(main).evaluate(node => node.scrollTop)
      expect(top).toBeGreaterThan(0)
      await card.click()
      await expect(page.getByRole('heading', { name: '项目12', exact: true })).toBeVisible()
      return top
    }
    const projectTop = await openScrolledProject()
    await back()
    await restored(main, projectTop)
    await forward()
    await restored(main, 0)
    await nav('项目').click()
    await page.locator('.project-card-main').first().click()
    await position(main, 740)
    await nav('待处理').click()
    await position(main, 600)
    await nav('文件库').click()
    await position(main, 550)
    await back()
    await restored(main, 600)
    await back()
    await restored(main, 740)
    await forward()
    await restored(main, 600)
    await forward()
    await restored(main, 550)
    await nav('日历').click()
    await position('.calendar-agenda-list', 650)
    await nav('项目').click()
    await back()
    await restored('.calendar-agenda-list', 650)
    await page.screenshot({ path: info.outputPath('calendar-scroll.png'), scale: 'css' })
    const entry = page.locator('.calendar-entry-open').nth(12)
    await entry.click()
    const agendaTop = await page.locator('.calendar-agenda-list').evaluate(node => node.scrollTop)
    await page.keyboard.press('Escape')
    await expect(entry).toBeFocused()
    await restored('.calendar-agenda-list', agendaTop)

    // Two visits to the calendar may show different dates and agenda lengths.
    const selected = await page.locator('.calendar-day.selected').getAttribute('data-date')
    await nav('工作台').click()
    await nav('日历').click()
    await page.getByRole('button', { name: '下个月', exact: true }).click()
    await page.getByLabel('只看未完成').check()
    await expect(page.locator('.calendar-entry')).toHaveCount(0)
    await back()
    await back()
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', selected!)
    await expect(page.getByLabel('只看未完成')).not.toBeChecked()
    await restored('.calendar-agenda-list', agendaTop)
    await forward()
    await forward()
    await expect(page.getByLabel('只看未完成')).toBeChecked()
    await expect(page.locator('.calendar-entry')).toHaveCount(0)
    await restored('.calendar-agenda-list', 0)

    await openScrolledProject()
    await page.evaluate(async () => {
      const api = window.workpack
      for (const project of (await api.snapshot()).projects) {
        if (project.name !== '项目12') await api.deleteProject(project.id)
      }
    })
    await page.getByRole('button', { name: '编辑项目', exact: true }).click()
    await page.locator('.modal-card button[type="submit"]').click()
    await expect(page.locator('.modal-card')).toHaveCount(0)
    await back()
    await expect(page.locator('.project-card')).toHaveCount(1)
    await restored(main, 0)
    console.log('Verified project list, detail, pending, library and calendar agenda scroll restoration')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
