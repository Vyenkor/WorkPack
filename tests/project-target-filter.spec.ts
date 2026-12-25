import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localDateInput } from '../src/shared/model'
import { chooseColumn } from './header-controls'

test('项目目标日期筛选组合、返回及跨日更新', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-project-target-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const now = new Date()
    const date = (offset: number) => { const day = new Date(now); day.setDate(day.getDate() + offset); return localDateInput(day) }
    await page.evaluate(async rows => {
      for (const [name, targetDate, urgency] of rows) {
        const projectId = await window.workpack.saveProject({ name, targetDate, urgency: urgency as 'high' | 'normal',
          customer: targetDate ? 'Vip客户甲' : '客户乙', contact: '', owner: targetDate ? '负责人' : '负责人乙', note: '' })
        const eventId = await window.workpack.createLibraryEvent({ projectId, name: '交付' })
        await window.workpack.saveItem({ eventId, name: '清单', note: '' })
      }
    }, [['项目逾期', date(-1), 'high'], ['项目今天', date(0), 'normal'], ['项目明天', date(1), 'high'],
      ['项目第七天', date(7), 'normal'], ['项目第八天', date(8), 'normal'], ['项目未设', '', 'normal']])
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    const target = page.getByLabel('目标日期', { exact: true })
    const cards = page.locator('.project-title-text strong')
    await chooseColumn(page, '客户', '客户乙')
    await expect(cards).toHaveText(['项目未设'])
    await chooseColumn(page, '负责人', '负责人')
    await expect(cards).toHaveCount(0)
    await page.getByRole('button', { name: '清除客户筛选' }).click()
    await expect(cards).toHaveCount(5)
    await page.getByRole('button', { name: '清除负责人筛选' }).click()
    await expect(cards).toHaveCount(6)
    await target.selectOption('overdue')
    await expect(cards).toHaveText(['项目逾期'])
    await target.selectOption('today')
    await expect(cards).toHaveText(['项目今天'])
    await target.selectOption('next7')
    await page.getByLabel('项目排序').selectOption('date')
    await expect(cards).toHaveText(['项目明天', '项目第七天'])
    await page.getByLabel('项目排序').selectOption('urgency')
    const search = page.getByRole('searchbox', { name: '搜索项目', exact: true })
    await search.fill('ＶＩＰ　负责人  明天')
    await expect(cards).toHaveText(['项目明天'])
    await search.fill('明天')
    await page.getByRole('group', { name: '项目完成状态' }).getByRole('button', { name: '进行中' }).click()
    await expect(cards).toHaveText(['项目明天'])
    await page.locator('.project-card-main').click()
    await expect(page.locator('.project-detail h1')).toHaveText('项目明天')
    await page.getByRole('button', { name: '项目', exact: true }).first().click()
    await expect(target).toHaveValue('next7')
    await expect(page.getByRole('searchbox', { name: '搜索项目', exact: true })).toHaveValue('明天')
    await page.getByRole('button', { name: '清除筛选' }).click()
    await expect(target).toHaveValue('all')
    await expect(cards).toHaveCount(6)
    await target.selectOption('unset')
    await expect(cards).toHaveText(['项目未设'])
    await page.getByRole('searchbox', { name: '搜索项目', exact: true }).fill('无匹配')
    await expect(page.getByRole('heading', { name: '没有符合条件的项目' })).toBeVisible()
    await page.getByRole('button', { name: '清除筛选' }).click()
    await expect(cards).toHaveCount(6)
    await expect(page.getByLabel('项目排序')).toHaveValue('urgency')
    await target.selectOption('next7')
    for (const [width, height] of [[1600, 1000], [1280, 800], [1050, 700]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await page.locator('.project-filters').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await expect(page.locator('.project-filters')).toHaveCSS('height', '34px')
      expect((await target.boundingBox())!.x).toBeLessThan((await page.getByLabel('项目排序').boundingBox())!.x)
      await page.screenshot({ path: info.outputPath(`project-target-${width}.png`), scale: 'css' })
    }
    await page.clock.install({ time: now })
    const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1)
    await page.clock.setSystemTime(tomorrow)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(cards).toHaveText(['项目第七天', '项目第八天'])
    await target.selectOption('today')
    await expect(cards).toHaveText(['项目明天'])
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
