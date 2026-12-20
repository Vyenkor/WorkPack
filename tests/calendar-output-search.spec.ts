import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('日历搜索产出显示名称，按文件项定位并排除已移除产出', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-calendar-output-'))
  const source = path.join(root, '原稿.docx')
  fs.writeFileSync(source, '原始内容')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    const ids = await page.evaluate(async () => {
      const api = window.workpack
      const d = new Date()
      const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
      const projectId = await api.saveProject({ name: '交付项目', customer: '客户', contact: '', owner: '负责人', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '验收事项' })
      for (let i = 0; i < 15; i++) await api.saveItem({ eventId, name: '文件项 ' + i, note: '' })
      const items = (await api.snapshot()).projects[0].events[0].items
      await api.importOutput(items[13].id, null)
      await api.importOutput(items[14].id, null)
      const outputs = (await api.snapshot()).outputs
      for (const output of outputs) await api.renameOutput({ outputId: output.id, name: '客户终版' })
      return { date, first: outputs[0].id, second: outputs[1].id, items: [items[13].id, items[14].id] }
    })
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '日历' }).click()
    const search = page.getByRole('searchbox', { name: '搜索日历' })
    await search.fill('客户终版')
    await page.getByRole('button', { name: /未排期 1/ }).click()
    await page.getByRole('button', { name: '安排日期：验收事项' }).click()
    const modal = page.getByRole('dialog', { name: '编辑业务事项' })
    await modal.getByLabel('事项日期（可选）').fill(ids.date)
    await modal.getByRole('button', { name: '保存' }).click()
    await expect(page.locator('.event-drawer h2').first()).toHaveText('验收事项')
    await page.keyboard.press('Escape')
    await expect(search).toHaveValue('客户终版')
    await page.getByRole('button', { name: '列表视图' }).click()
    const agenda = page.locator('.calendar-agenda-list')
    await expect(agenda).toContainText('产出 · 文件项 13 · 客户终版')
    await expect(agenda).toContainText('产出 · 文件项 14 · 客户终版')
    const rows = agenda.locator('.calendar-file-name')
    await expect(rows.nth(0)).toHaveAttribute('data-item-id', ids.items[0])
    await expect(rows.nth(1)).toHaveAttribute('data-item-id', ids.items[1])
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await page.locator('.calendar-page').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`calendar-output-${width}.png`), scale: 'css' })
    }
    await rows.first().click()
    await expect(page.locator('.event-drawer [data-search-key="item:' + ids.items[0] + '"]')).toBeFocused()
    await page.keyboard.press('Escape')
    await page.evaluate(async ({ first, second }) => {
      const api = window.workpack
      const output = (await api.snapshot()).outputs.find(o => o.id === first)!
      await api.removeRecord({ kind: 'output', targetId: first, expectedVersionId: output.versions[0].id })
      await api.renameOutput({ outputId: second, name: '新名称' })
    }, ids)
    await page.reload()
    await nav.getByRole('button', { name: '日历' }).click()
    await search.fill('客户终版')
    await expect(page.getByRole('status')).toContainText('没有匹配的安排')
    await search.fill('新名称')
    await expect(agenda).toContainText('产出 · 文件项 14 · 新名称')
    await expect(agenda).not.toContainText('客户终版')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
