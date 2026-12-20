import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'

test('文件库和事项按需显示并复制版本技术信息', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-version-ids-'))
  const data = path.join(root, 'data'), source = path.join(root, '交付原稿.docx'), copies = path.join(root, 'copies.txt')
  fs.writeFileSync(source, '第一版内容')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: data } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog, clipboard }, { source, copies }) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [source] }) })
      Object.defineProperty(clipboard, 'writeText', { configurable: true, value: (text: string) => {
        process.getBuiltinModule('node:fs').appendFileSync(copies, text + '\n')
      } })
    }, { source, copies })
    const itemId = await page.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '技术项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '交付事项' })
      await api.saveItem({ eventId, name: '交付文件', note: '' })
      return (await api.snapshot()).projects.find(p => p.id === projectId)!.events[0].items[0].id
    })
    await page.evaluate(id => window.workpack.importOutput(id, null), itemId)
    const first = await page.evaluate(async () => (await window.workpack.snapshot()).outputs[0])
    const commit = first.versions[0].gitCommit!
    expect(commit).toMatch(/^(?:[a-f\d]{40}|[a-f\d]{64})$/i)
    const digest = createHash('sha256').update('第一版内容').digest('hex')
    expect(first.versions[0].sha256).toBe(digest)
    fs.writeFileSync(source, '第二版内容')
    await page.evaluate(({ itemId, outputId }) => window.workpack.importOutput(itemId, outputId), { itemId, outputId: first.id })
    const second = await page.evaluate(async () => (await window.workpack.snapshot()).outputs[0].versions[1])
    // Simulate a legacy version without a Git source in the isolated workspace.
    await app.evaluate((_, { data, id }) => {
      const load = process.getBuiltinModule('module').createRequire(process.cwd() + '/package.json')
      const db = new (load('better-sqlite3'))(process.getBuiltinModule('path').join(data, 'workpack-v3.sqlite'))
      try { db.prepare('UPDATE output_versions SET git_commit=NULL WHERE id=?').run(id) } finally { db.close() }
    }, { data, id: second.id })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
    await page.getByRole('tab', { name: '产出文件' }).click()
    const panel = page.getByRole('tabpanel', { name: '产出文件' })
    await panel.getByRole('button', { name: /版本历史/ }).click()
    const history = panel.locator('.output-history li')
    await expect(history).toHaveCount(2)
    await expect(history.locator('dl')).toHaveCount(0)
    await history.nth(0).getByText('技术信息').click()
    await expect(history.nth(0)).toContainText('无 Git 提交记录')
    await history.nth(1).getByText('技术信息').focus()
    await page.keyboard.press('Enter')
    await expect(history.nth(1)).toContainText(commit)
    await expect(history.nth(1)).toContainText(digest)
    await history.nth(1).getByRole('button', { name: '复制 Git 提交 ID' }).click()
    await expect.poll(() => fs.readFileSync(copies, 'utf8')).toContain(commit)
    await history.nth(1).getByRole('button', { name: '复制 SHA-256' }).click()
    await expect.poll(() => fs.readFileSync(copies, 'utf8')).toContain(digest)
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      const box = await history.nth(1).locator('.version-technical').boundingBox()
      expect(box!.x + box!.width).toBeLessThanOrEqual(width)
      await history.nth(1).locator('.version-technical').scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath(`version-ids-library-${width}.png`), scale: 'css' })
    }
    await panel.getByRole('button', { name: /操作/ }).click()
    await panel.getByRole('button', { name: '查看事项' }).click()
    const drawer = page.locator('.event-drawer')
    const version = drawer.locator(`[data-output-key="version:${first.versions[0].id}"]`)
    await version.getByText('技术信息').click()
    await expect(version).toContainText(commit)
    await expect(version).toContainText(digest)
    await version.getByRole('button', { name: '复制 SHA-256' }).click()
    await expect.poll(() => fs.readFileSync(copies, 'utf8')).toContain(digest + '\n' + digest)
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await version.locator('.version-technical').scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath(`version-ids-item-${width}.png`), scale: 'css' })
    }
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
