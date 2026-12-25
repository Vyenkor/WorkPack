import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('日历搜索保留焦点和日期，组合筛选并跳转匹配日', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-calendar-search-'))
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
    const days = await page.evaluate(() => {
      const key = (offset: number) => {
        const date = new Date()
        date.setDate(date.getDate() + offset)
        return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
      }
      return [key(0), key(2), key(9)]
    })
    const ids = await page.evaluate(async dates => {
      const api = window.workpack
      const basic = { customer: '客户', contact: '', owner: '李工', note: '' }
      const one = await api.saveProject({ ...basic, name: '陶瓷生产线' })
      const two = await api.saveProject({ ...basic, name: '装配生产线' })
      const first = await api.createLibraryEvent({ projectId: one, name: '现场验收', date: dates[1], owner: '王工' })
      await api.saveItem({ eventId: first, name: '验收记录', note: '' })
      const item = (await api.snapshot()).projects.find(p => p.id === one)!.events.find(e => e.id === first)!.items[0]
      await api.saveDocumentTask({ itemId: item.id, name: '客户签字' })
      const second = await api.createLibraryEvent({ projectId: two, name: '交付核对', deadline: dates[2], owner: '赵工' })
      await api.saveItem({ eventId: second, name: '客户签字表', note: '' })
      const undated = await api.createLibraryEvent({ projectId: one, name: '资料归档' })
      await api.saveItem({ eventId: undated, name: '客户签字清单', note: '' })
      return { one, two }
    }, days)
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日历' }).click()
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    await search.focus()
    await search.pressSequentially('客户签字')
    await expect(search).toBeFocused()
    await expect(page.getByRole('status')).toContainText('匹配 2 个日期 · 未排期 1 项')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', days[0])
    await page.getByRole('button', { name: '周视图' }).click()
    await expect(search).toHaveValue('客户签字')
    await page.getByRole('button', { name: '下一日程' }).click()
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', days[1])
    await expect(page.locator('.calendar-agenda')).toContainText('待办 · 客户签字')
    await page.getByLabel('日历项目').selectOption(ids.one)
    await page.getByLabel('只看未完成').check()
    await expect(page.getByRole('status')).toContainText('匹配 1 个日期 · 未排期 1 项')
    await page.getByRole('button', { name: /未排期 1/ }).click()
    await expect(page.locator('.calendar-agenda')).toContainText('资料归档')
    await page.getByRole('button', { name: '月视图' }).click()
    await expect(search).toHaveValue('客户签字')
    await page.getByRole('button', { name: /当日安排/ }).click()
    await search.fill('不存在的词')
    await expect(page.getByRole('status')).toContainText('没有匹配的安排')
    await expect(search).toBeFocused()
    await page.getByRole('button', { name: '清除搜索' }).click()
    await expect(search).toHaveValue('')
    await expect(search).toBeFocused()
    await expect(page.getByLabel('日历项目')).toHaveValue(ids.one)
    await expect(page.getByLabel('只看未完成')).toBeChecked()
    const searchBounds = await search.boundingBox()
    await page.getByRole('button', { name: '清除筛选' }).click()
    expect(await search.boundingBox()).toEqual(searchBounds)
    await expect(search).toBeFocused()
    await expect(page.getByLabel('日历项目')).toHaveValue('')
    await expect(page.getByLabel('只看未完成')).not.toBeChecked()
    await expect(page.getByRole('button', { name: '月视图' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', days[1])
    await page.getByLabel('只看未完成').check()
    await search.fill('客户签字')
    await page.getByRole('button', { name: '今天' }).click()
    await page.getByRole('button', { name: '下一日程' }).click()
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', days[1])
    for (const [width, height] of [[1600, 1000], [1280, 800], [1050, 700]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await page.locator('.calendar-page').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      const create = (await page.getByRole('button', { name: '新建事项' }).boundingBox())!
      const field = (await page.locator('.calendar-search .filter-search').boundingBox())!
      const kind = (await page.getByLabel('日期类型').boundingBox())!
      const project = (await page.getByLabel('日历项目').boundingBox())!
      const pending = (await page.getByLabel('只看未完成').boundingBox())!
      expect(field.y).toBeGreaterThan(create.y + create.height)
      for (const [left, right] of [[field, kind], [kind, project], [project, pending]]) {
        expect(right.x).toBeGreaterThan(left.x + left.width)
        expect(right.y + right.height / 2).toBeCloseTo(left.y + left.height / 2, 0)
      }
      const folder = path.resolve('.workpack-test/calendar-search-screenshots')
      fs.mkdirSync(folder, { recursive: true })
      await page.mouse.move(1, 1)
      await page.screenshot({ path: path.join(folder, 'search-' + width + '.png'), scale: 'css' })
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.15))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThan(1050)
    expect(await page.locator('.calendar-page').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1))
    await page.getByLabel('日历项目').selectOption('')
    await page.getByRole('button', { name: '下一日程' }).click()
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', days[2])
    await search.fill('交付核对')
    await page.locator('.calendar-entry').getByText('交付核对').click()
    const drawer = page.locator('.event-drawer')
    await expect(drawer.locator('h2').first()).toHaveText('交付核对')
    await drawer.locator('.event-actions').getByRole('button', { name: '编辑', exact: true }).click()
    const edit = page.getByRole('dialog', { name: '编辑业务事项' })
    await edit.getByLabel('事项名称').fill('签收复查')
    await edit.getByRole('button', { name: '保存' }).click()
    await expect(drawer.locator('h2').first()).toHaveText('签收复查')
    await page.keyboard.press('Escape')
    await expect(search).toHaveValue('交付核对')
    await expect(page.locator('.calendar-entry')).toHaveCount(0)
    await search.fill('签收复查')
    await expect(page.locator('.calendar-entry')).toContainText('签收复查')
    await page.getByRole('button', { name: '新建事项' }).click()
    await page.getByLabel('所属项目').selectOption(ids.one)
    await page.getByLabel('事项名称').fill('新增巡检')
    await page.locator('.modal-card').getByRole('button', { name: '创建' }).click()
    await expect(page.locator('.event-drawer h2').first()).toHaveText('新增巡检')
    await page.keyboard.press('Escape')
    await expect(search).toHaveValue('')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
