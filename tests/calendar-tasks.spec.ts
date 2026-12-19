import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('日历直接处理文件待办并保留筛选和焦点', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-calendar-tasks-'))
  const projects = path.join(root, 'projects')
  const file = path.join(root, '签收单.pdf')
  fs.mkdirSync(projects)
  fs.writeFileSync(file, 'test')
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
    await app.evaluate(({ dialog }, source) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [source] }) })
    }, file)
    const data = await page.evaluate(async () => {
      const api = window.workpack
      const d = new Date()
      const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
      const p = await api.saveProject({ name: '陶瓷项目', customer: '客户', contact: '', owner: '李工', note: '' })
      const a = await api.createLibraryEvent({ projectId: p, name: '验收甲', date: today })
      const b = await api.createLibraryEvent({ projectId: p, name: '验收乙', date: today })
      const c = await api.createLibraryEvent({ projectId: p, name: '验收丙', date: today })
      const u = await api.createLibraryEvent({ projectId: p, name: '验收未排期' })
      for (const [id, name] of [[a, '甲文件'], [b, '乙文件'], [u, '未排期文件'], [c, '丙文件']]) {
        await api.saveItem({ eventId: id, name, note: '' })
      }
      const project = (await api.snapshot()).projects.find(row => row.id === p)!
      const itemA = project.events.find(row => row.id === a)!.items[0]
      const itemU = project.events.find(row => row.id === u)!.items[0]
      const itemC = project.events.find(row => row.id === c)!.items[0]
      await api.importAttachments(itemC.id)
      await api.importAttachments(itemA.id)
      await api.setDocumentTaskDone({ id: itemA.tasks[0].id, done: true })
      await api.saveDocumentTask({ itemId: itemA.id, name: '客户签字' })
      await api.saveDocumentTask({ itemId: itemU.id, name: '核对记录' })
      return { a, b, c, u, today }
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日历' }).click()
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    await search.fill('验收')
    const agenda = page.getByRole('complementary', { name: '日历清单' })
    const entry = (id: string) => agenda.locator(`.calendar-entry[data-event-id="${id}"]`)
    const taskA = entry(data.a).getByRole('checkbox', { name: '甲文件 · 客户签字' })
    const prepB = entry(data.b).getByRole('checkbox', { name: '乙文件 · 准备文件' })
    await expect(prepB).toBeDisabled()
    await expect(prepB).toHaveAccessibleDescription('请先添加文件')
    await expect(prepB).toHaveCSS('width', '22px')
    await expect(entry(data.a).getByRole('checkbox', { name: '甲文件 · 准备文件' })).toBeChecked()
    const snapshotBefore = await page.evaluate(() => window.workpack.snapshot())
    const project = snapshotBefore.projects.find(p => p.events.some(e => e.id === data.c))!
    const attachment = project.events.find(e => e.id === data.c)!.items[0].attachments[0]
    const target = path.resolve(project.folder, attachment.path)
    const relative = path.relative(projects, target)
    expect(relative && !relative.startsWith('..') && !path.isAbsolute(relative)).toBeTruthy()
    fs.unlinkSync(target)
    await entry(data.c).getByRole('checkbox', { name: '丙文件 · 准备文件' }).click()
    await expect(page.getByRole('alert')).toContainText('请先添加文件')
    await expect(entry(data.c).getByRole('checkbox', { name: '丙文件 · 准备文件' })).toBeDisabled()
    await expect(entry(data.c).locator('.calendar-entry-open')).toBeFocused()
    await page.getByRole('button', { name: '周视图' }).click()
    await taskA.focus()
    await page.keyboard.press('Space')
    await expect(taskA).toBeChecked()
    await expect(taskA).toBeFocused()
    await expect(page.locator('.event-drawer')).toHaveCount(0)
    await taskA.uncheck()
    await expect(taskA).not.toBeChecked()
    await page.getByLabel('只看未完成').check()
    await taskA.focus()
    await page.keyboard.press('Space')
    await expect(entry(data.a)).toHaveCount(0)
    await expect(entry(data.b).locator('.calendar-entry-open')).toBeFocused()
    await expect(search).toHaveValue('验收')
    await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-date', data.today)
    await agenda.getByRole('button', { name: /未排期/ }).click()
    const undated = entry(data.u).getByRole('checkbox', { name: '未排期文件 · 核对记录' })
    await undated.check()
    await expect(undated).toBeChecked()
    await undated.uncheck()
    await expect(undated).not.toBeChecked()
    await page.getByRole('button', { name: '月视图' }).click()
    await expect(search).toHaveValue('验收')
    await page.getByLabel('只看未完成').uncheck()
    await agenda.getByRole('button', { name: /当日安排/ }).click()
    await expect(entry(data.a).getByRole('checkbox', { name: '甲文件 · 客户签字' })).toBeChecked()
    await entry(data.a).locator('.calendar-entry-open').click()
    await expect(page.locator('.event-drawer h2').first()).toHaveText('验收甲')
    await page.keyboard.press('Escape')
    await expect(entry(data.a).locator('.calendar-entry-open')).toBeFocused()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    expect(await agenda.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.mouse.move(1, 1)
    await taskA.focus()
    await taskA.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('tasks-1050.png'), scale: 'css' })
    await page.reload()
    const snapshot = await page.evaluate(() => window.workpack.snapshot())
    const saved = snapshot.projects.flatMap(p => p.events).find(e => e.id === data.a)!
    expect(saved.items[0].tasks.find(t => t.name === '客户签字')?.done).toBe(true)
    expect(saved.items[0].tasks.find(t => t.name === '客户签字')?.completedAt).toBeTruthy()
    const batch = await page.evaluate(async ({ projectId, day }) => {
      const api = window.workpack
      for (let i = 0; i < 32; i++) {
        const id = await api.createLibraryEvent({ projectId, name: '滚动安排 ' + i, date: day })
        await api.saveItem({ eventId: id, name: '文件 ' + i, note: '' })
      }
      const snapshot = await api.snapshot()
      const event = snapshot.projects.find(p => p.id === projectId)!.events.filter(e => e.name.startsWith('滚动安排'))[7]
      const target = event.id
      const item = event.items[0]
      await api.importAttachments(item.id)
      await api.setDocumentTaskDone({ id: item.tasks[0].id, done: true })
      await api.saveDocumentTask({ itemId: item.id, name: '完成核对' })
      return target
    }, { projectId: project.id, day: data.today })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日历' }).click()
    await search.fill('滚动安排')
    const batchTask = entry(batch).getByRole('checkbox', { name: /完成核对/ })
    const agendaList = agenda.locator('.calendar-agenda-list')
    const focusedTaskVisible = () => batchTask.evaluate(el => {
      const box = el.getBoundingClientRect()
      const list = el.closest('.calendar-agenda-list')!.getBoundingClientRect()
      return document.activeElement === el && box.top >= list.top && box.bottom <= list.bottom
    })
    await expect(agendaList.locator('.calendar-entry')).toHaveCount(20)
    await batchTask.focus()
    await expect.poll(focusedTaskVisible).toBe(true)
    const originalTop = await agendaList.evaluate(el => el.scrollTop)
    await page.keyboard.press('Space')
    await expect(batchTask).toBeChecked()
    await expect(agendaList.locator('.calendar-entry')).toHaveCount(32)
    await expect.poll(focusedTaskVisible).toBe(true)
    expect(await agendaList.evaluate(el => el.scrollTop)).toBeGreaterThan(originalTop)
    await page.keyboard.press('Space')
    await expect(batchTask).not.toBeChecked()
    await expect.poll(focusedTaskVisible).toBe(true)
    await page.getByLabel('只看未完成').check()
    await batchTask.focus()
    const nextId = await entry(batch).evaluate(el => el.nextElementSibling?.getAttribute('data-event-id'))
    expect(nextId).toBeTruthy()
    const next = entry(nextId!).locator('.calendar-entry-open')
    const top = await next.evaluate(el => el.getBoundingClientRect().top)
    expect(await agenda.locator('.calendar-agenda-list').evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    await page.keyboard.press('Space')
    await expect(entry(batch)).toHaveCount(0)
    await expect(next).toBeFocused()
    await expect.poll(async () => Math.abs((await next.evaluate(el => el.getBoundingClientRect().top)) - top)).toBeLessThanOrEqual(2)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
