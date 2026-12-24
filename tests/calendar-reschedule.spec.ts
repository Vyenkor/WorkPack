import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localDateInput } from '../src/shared/model'
import { offsetDay } from '../src/renderer/src/calendar'
import { recordMessageBoxes } from './native-dialog'

test('日历调整单个日期并保留筛选、文件和焦点', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-reschedule-'))
  const projects = path.join(root, 'projects'), file = path.join(root, '验收记录.pdf')
  fs.mkdirSync(projects)
  fs.writeFileSync(file, 'test')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    const choose = (source: string) => app.evaluate(({ dialog }, selected) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [selected] }) })
    }, source)
    await choose(projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const today = localDateInput(), deadline = offsetDay(today, 45), business = offsetDay(today, 60)
    const data = await page.evaluate(async today => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '日期项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      await api.saveLibraryFile({ name: '验收清单', purpose: '', categoryId: null })
      const templateId = (await api.snapshot()).templates[0].id
      const eventId = await api.createLibraryEvent({ projectId, name: '验收事项', owner: '王工', urgency: 'high',
        date: today, deadline: today, templateIds: [templateId] })
      const project = (await api.snapshot()).projects[0]
      const item = project.events[0].items[0]
      await api.saveDocumentTask({ itemId: item.id, name: '客户签字' })
      return { projectId, eventId, itemId: item.id, folder: project.folder, templateId }
    }, today)
    await choose(file)
    await page.evaluate(id => window.workpack.importAttachments(id), data.itemId)
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '日历' }).click()
    await page.getByLabel('日历项目').selectOption(data.projectId)
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    await search.fill('验收事项')
    await page.getByLabel('只看未完成').check()
    const entry = page.locator(`.calendar-entry[data-event-id="${data.eventId}"]`)
    const adjustDeadline = entry.getByRole('button', { name: '调整资料截止日期：验收事项' })
    const adjustBusiness = entry.getByRole('button', { name: '调整事项日期：验收事项' })
    const trigger = entry.getByRole('button', { name: '改期：验收事项' })
    await trigger.press('Enter')
    await expect(entry.getByRole('button', { name: '调整事项日期' })).toBeVisible()
    await entry.getByRole('button', { name: '调整资料截止日期' }).press('Enter')
    const modal = page.getByRole('dialog', { name: '调整资料截止日期' })
    await expect(modal.getByLabel('资料截止日期')).toHaveValue(today)
    await modal.getByLabel('资料截止日期').fill(deadline)
    const dialogs = await recordMessageBoxes(app, [0, 1])
    await page.keyboard.press('Escape')
    await expect(modal).toBeVisible()
    await modal.getByRole('button', { name: '取消' }).click()
    await expect(trigger).toBeFocused()
    expect((await dialogs.unsaved()).map(prompt => prompt.response)).toEqual([0, 1])
    const checkCreate = async () => {
      await page.getByRole('button', { name: '新建事项' }).click()
      const title = page.getByRole('dialog').getByRole('heading').first()
      await expect(title).toHaveText('新建业务事项')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    await checkCreate()
    await page.getByLabel('日期类型').selectOption('business')
    await expect(adjustDeadline).toHaveCount(0)
    await expect(adjustBusiness).toBeVisible()
    await page.getByLabel('日期类型').selectOption('deadline')
    await expect(adjustBusiness).toHaveCount(0)
    await adjustDeadline.click()
    await modal.getByLabel('资料截止日期').fill(deadline)
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await page.screenshot({ path: info.outputPath('reschedule-' + width + '.png'), scale: 'css' })
    }
    await modal.getByRole('button', { name: '确认调整' }).click()
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', deadline)
    await expect(adjustDeadline).toBeFocused()
    await expect(page.getByLabel('日期类型')).toHaveValue('deadline')
    await expect(search).toHaveValue('验收事项')
    await expect(page.getByLabel('只看未完成')).toBeChecked()
    const snapshotEvent = () => page.evaluate(async id => (await window.workpack.snapshot()).projects[0].events.find(event => event.id === id)!, data.eventId)
    expect(await snapshotEvent()).toMatchObject({ date: today, deadline, owner: '王工', urgency: 'high', templateIds: [data.templateId] })
    await page.getByLabel('日期类型').selectOption('business')
    await page.getByRole('button', { name: '今天', exact: true }).click()
    await adjustBusiness.click()
    const businessModal = page.getByRole('dialog', { name: '调整事项日期' })
    await businessModal.getByLabel('事项日期').fill(business)
    const conflict = path.join(data.folder, '事项', business + '_' + data.eventId)
    fs.mkdirSync(conflict)
    await businessModal.getByRole('button', { name: '确认调整' }).click()
    await expect(page.getByRole('alert')).toContainText('新的事项日期目录已存在')
    await expect(businessModal).toBeVisible()
    fs.rmdirSync(conflict)
    await businessModal.getByRole('button', { name: '确认调整' }).click()
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', business)
    await expect(adjustBusiness).toBeFocused()
    await checkCreate()
    const saved = await snapshotEvent()
    expect(saved).toMatchObject({ date: business, deadline, owner: '王工', urgency: 'high', templateIds: [data.templateId] })
    expect(saved.items[0].id).toBe(data.itemId)
    expect(saved.items[0].tasks.map(task => task.name)).toContain('客户签字')
    expect(fs.readFileSync(path.resolve(data.folder, saved.items[0].attachments[0].path), 'utf8')).toBe('test')
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(page.getByLabel('日期类型')).toHaveValue('business')
    await expect(search).toHaveValue('验收事项')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', business)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
