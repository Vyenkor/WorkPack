import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

test('产出保存中断时工作台支持重新连接项目并重试，保留已保存文件', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-output-recovery-'))
  const data = path.join(root, 'data')
  const source = path.join(root, '验收.docx')
  fs.writeFileSync(source, '已保存的签收记录')
  const launch = () => _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: data } })
  let app = await launch()
  try {
    const first = await app.firstWindow()
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    const project = await first.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '交付项目', customer: '客户', owner: '经办人', note: '', contact: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '验收' })
      await api.saveItem({ eventId, name: '回执', note: '' })
      const current = (await api.snapshot()).projects[0]
      await api.importOutput(current.events[0].items[0].id, null)
      return current
    })
    await app.close()
    // Interrupt between the journal claim and publication, then start with the drive offline.
    const db = new DatabaseSync(path.join(data, 'workpack-v3.sqlite'))
    try {
      const result = db.prepare('UPDATE output_git_heads SET pending=? WHERE project_id=?').run('e'.repeat(40), project.id)
      expect(result.changes).toBe(1)
    } finally { db.close() }
    const disconnected = project.folder + '-offline'
    fs.renameSync(project.folder, disconnected)
    app = await launch()
    const page = await app.firstWindow()
    const notice = page.getByRole('region', { name: '产出版本恢复' })
    const retry = notice.getByRole('button', { name: '重试恢复：交付项目' })
    await expect(retry).toBeVisible()
    await expect(notice).toContainText(project.folder)
    await retry.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByText(/请连接项目磁盘或重新定位项目后重试/)).toBeVisible()
    await expect(retry).toBeFocused()
    expect(await page.evaluate(() => window.workpack.pendingOutputRecoveries())).toEqual([
      { id: project.id, name: project.name, folder: project.folder }
    ])
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    expect(await notice.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('recovery-offline.png'), scale: 'css' })
    fs.renameSync(disconnected, project.folder)
    await retry.click()
    await expect(notice).toHaveCount(0)
    await expect(page.locator('.home-project')).toBeFocused()
    const restored = await page.evaluate(() => window.workpack.snapshot())
    expect(restored.outputRecovery).toEqual([])
    expect(await page.evaluate(() => window.workpack.pendingOutputRecoveries())).toEqual([])
    expect(restored.outputs[0].versions).toHaveLength(1)
    expect(fs.readFileSync(path.join(project.folder, restored.outputs[0].path), 'utf8')).toBe('已保存的签收记录')
    await app.close()
    app = await launch()
    const reopened = await app.firstWindow()
    await expect(reopened.locator('.home-project')).toBeVisible()
    await expect(reopened.getByRole('region', { name: '产出版本恢复' })).toHaveCount(0)
  } finally {
    await app.close().catch(() => {})
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
