import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('calendar fields survive editing and restart in the desktop app', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-dates-ui-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const launch = () => _electron.launch({ executablePath: require('electron'), args: ['.'], env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  let app = await launch()
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1050, 700))
    let page = await app.firstWindow()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.getByRole('button', { name: '新建项目' }).first().click()
    await page.getByLabel('项目名称').fill('日期测试')
    await page.getByLabel('客户名称').fill('客户')
    await page.getByLabel('负责人').fill('负责人')
    await page.getByLabel('计划开始日期').fill('2028-02-29')
    await page.getByLabel('目标完成日期').fill('2029-01-01')
    await page.locator('.modal-card button[type=submit]').click()
    await expect(page.locator('.project-detail h1')).toHaveText('日期测试')
    await page.getByRole('button', { name: '新建事项' }).first().click()
    await page.getByLabel('事项名称').fill('资料核对')
    await page.getByLabel(/事项日期/).fill('2028-12-30')
    await page.getByLabel(/资料截止日期/).fill('2028-12-31')
    await page.locator('.modal-card button[type=submit]').click()
    await expect(page.locator('.event-drawer')).toContainText('2028年12月31日')
    await page.evaluate(async () => {
      const snapshot = await window.workpack.snapshot()
      const event = snapshot.projects[0].events[0]
      const second = await window.workpack.saveProject({ name: '第二项目', customer: '长客户名称'.repeat(18), contact: '', owner: '负责人', note: '', targetDate: '2020-01-01' })
      const secondEvent = await window.workpack.createLibraryEvent({ projectId: second, name: '交付核对', deadline: '2020-01-01' })
      await window.workpack.saveItem({ eventId: secondEvent, name: '交付文件', note: '' })
      await window.workpack.saveItem({ eventId: event.id, name: '签收单'.repeat(25), note: '' })
      await window.workpack.updateEvent({ id: event.id, projectId: event.projectId, name: event.name, date: event.date, owner: event.owner, deadline: '2020-12-31' })
    })
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    const snapshot = await page.evaluate(() => window.workpack.snapshot())
    expect(snapshot.projects[0]).toMatchObject({ plannedStart: '2028-02-29', targetDate: '2029-01-01' })
    expect(snapshot.projects[0].events[0]).toMatchObject({ date: '2028-12-30', deadline: '2020-12-31' })
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    const sort = page.getByLabel('项目排序')
    await sort.focus()
    await sort.selectOption({ label: '按目标日期排序' })
    await expect(sort).toHaveValue('true')
    await sort.focus()
    await expect(sort).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(sort).not.toBeFocused()
    await sort.selectOption({ label: '按目标日期排序' })
    if (process.env.WORKPACK_DATE_SCREENSHOTS) {
      await page.getByRole('heading', { name: '项目', exact: true }).click()
      const screenshots = path.resolve('.workpack-test/date-screenshots')
      fs.mkdirSync(screenshots, { recursive: true })
      for (const [width, height] of [[1600, 1000], [1280, 800], [1050, 700]]) {
        await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]), [width, height])
        await page.waitForTimeout(350)
        await page.screenshot({ path: path.join(screenshots, 'projects-' + width + '.png') })
      }
    }
    await page.getByRole('button', { name: /日期测试/ }).first().click()
    await expect(page.locator('.event-card')).toContainText('已逾期')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
