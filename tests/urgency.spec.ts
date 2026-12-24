import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('urgency inheritance, overrides and sorting in the desktop app', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-urgency-ui-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const launch = () => _electron.launch({ executablePath: require('electron'), args: ['.'], env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  let app = await launch()
  try {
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
    await page.getByLabel('项目名称').fill('紧急程度项目')
    await page.getByLabel('客户名称').fill('客户')
    await page.getByLabel('负责人').fill('负责人')
    await page.getByLabel('紧急程度').selectOption('high')
    await page.locator('.modal-card button[type=submit]').click()
    await expect(page.locator('.project-detail h1')).toHaveText('紧急程度项目')
    await expect(page.locator('.project-identity .project-urgency')).toBeVisible()
    await expect(page.locator('.project-metadata')).not.toContainText('紧急程度')
    await page.getByRole('button', { name: '新建事项' }).first().click()
    await expect(page.getByLabel('紧急程度')).toHaveValue('inherit')
    await page.getByLabel('事项名称').fill('继承事项')
    await page.locator('.modal-card button[type=submit]').click()
    await expect(page.locator('.event-drawer .drawer-event-meta .tag')).toHaveText('高')
    await page.locator('.event-drawer').getByRole('button', { name: '编辑', exact: true }).click()
    await page.getByLabel('紧急程度').selectOption('none')
    await page.locator('.modal-card button[type=submit]').click()
    await expect(page.locator('.event-drawer .drawer-event-meta .tag')).toHaveText('未设置')
    await page.locator('.event-drawer').getByRole('button', { name: '编辑', exact: true }).click()
    await page.getByLabel('紧急程度').selectOption('inherit')
    await page.locator('.modal-card button[type=submit]').click()
    await expect(page.locator('.event-drawer .drawer-event-meta .tag')).toHaveText('高')
    await page.evaluate(async () => {
      const project = (await window.workpack.snapshot()).projects[0]
      const urgent = await window.workpack.createLibraryEvent({ projectId: project.id, name: '紧急事项', urgency: 'urgent', deadline: '2020-01-01' })
      await window.workpack.saveItem({ eventId: urgent, name: '交付资料', note: '' })
      await window.workpack.createLibraryEvent({ projectId: project.id, name: '未设置事项', urgency: 'none' })
      const normal = await window.workpack.saveProject({ name: '普通项目', customer: '客户', owner: '负责人', contact: '', note: '', urgency: 'normal' })
      const noDate = await window.workpack.createLibraryEvent({ projectId: normal, name: '临时加急核对', urgency: 'urgent' })
      await window.workpack.saveItem({ eventId: noDate, name: '待核对资料', note: '' })
      await window.workpack.saveProject({ name: '待分级项目', customer: '客户', owner: '负责人', contact: '', note: '' })
    })
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    await page.getByLabel('工作台排序').selectOption('urgency')
    await expect(page.locator('.home-project-name')).toHaveText(['紧急程度项目', '普通项目', '待分级项目'])
    await expect(page.locator('.home-project').last().locator('.project-urgency')).toHaveCount(0)
    await expect(page.locator('.home-project').nth(1)).toContainText('临时加急核对')
    await expect(page.locator('.home-project').nth(1)).not.toContainText('截止')
    await expect(page.locator('.home-project').nth(1).locator('.home-deadline span').last()).toHaveText('紧急')
    for (const [width, height] of [[1600, 1000], [1280, 800], [1050, 700]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await page.locator('.home-projects').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      const topCard = page.locator('.home-project').first()
      const badge = (await topCard.locator('.project-urgency').boundingBox())!
      const ring = (await topCard.locator('.progress-ring').boundingBox())!
      const heading = (await topCard.locator('.home-project-name').boundingBox())!
      const details = (await topCard.locator('.home-project-info').boundingBox())!
      expect(ring.width).toBe(60)
      expect(heading.y + heading.height).toBeLessThan(ring.y)
      expect(details.x).toBeGreaterThan(ring.x + ring.width)
      expect((await topCard.boundingBox())!.height).toBeLessThan(160)
      expect(badge.x).toBeGreaterThan(ring.x + ring.width)
      expect(badge.y).toBeLessThan(ring.y)
      await page.screenshot({ path: info.outputPath('workbench-' + width + '.png'), scale: 'css' })
    }
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.getByLabel('项目排序').selectOption('urgency')
    await expect(page.locator('.project-title-text strong')).toHaveText(['紧急程度项目', '普通项目', '待分级项目'])
    await page.getByRole('button', { name: /紧急程度项目/ }).first().click()
    await page.getByLabel('事项排序').selectOption('urgency')
    await expect(page.locator('.event-card').first()).toContainText('紧急事项')
    await expect(page.locator('.event-card').last()).toContainText('未设置事项')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
