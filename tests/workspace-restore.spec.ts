import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'

test('选择可信备份恢复到新目录，取消保留原数据，可切回原工作空间', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-restore-ui-'))
  const data = path.join(root, 'data')
  const projects = path.join(root, 'projects')
  const copies = path.join(root, 'copies')
  const backups = path.join(root, 'backups')
  for (const directory of [projects, copies, backups]) fs.mkdirSync(directory)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: data } })
  try {
    const page = await app.firstWindow()
    const dialogs = (paths: string[], confirm: number) => app.evaluate(({ dialog }, args) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => {
        const file = args.paths.shift()
        return { canceled: !file, filePaths: file ? [file] : [] }
      } })
      Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async () => ({
        response: args.confirm, checkboxChecked: false
      }) })
    }, { paths, confirm })
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await dialogs([projects, backups], 0)
    const original = await page.evaluate(async () => {
      const api = window.workpack
      await api.chooseStorageLocation('project')
      const projectId = await api.saveProject({ name: '培训室改造', customer: '培训中心', owner: '张工', contact: '', note: '' })
      await api.createLibraryEvent({ projectId, name: '设备交付', date: '2026-12-19' })
      const result = await api.createWorkspaceBackup()
      await api.createLibraryEvent({ projectId, name: '备份后新增事项' })
      return { locations: await api.storageLocations(), folder: result!.folder, projectId }
    })
    const doc = path.join(root, '交付单.docx')
    fs.writeFileSync(doc, 'version one')
    await dialogs([doc], 0)
    await page.evaluate(async () => {
      const api = window.workpack
      const event = (await api.snapshot()).projects[0].events[0]
      await api.saveItem({ eventId: event.id, name: '交付单', note: '' })
      const item = (await api.snapshot()).projects[0].events.find(row => row.id === event.id)!.items[0]
      await api.importOutput(item.id, null)
    })
    const settings = async () => {
      await page.getByRole('button', { name: '我的工作空间' }).click()
      await page.getByRole('button', { name: '设置', exact: true }).click()
    }
    const panel = page.getByRole('region', { name: '工作空间备份' })
    const restore = panel.getByRole('button', { name: '从备份恢复' })
    const back = panel.getByRole('button', { name: '切换回去' })
    await page.reload()
    await settings()
    await expect(back).toHaveCount(0)
    await dialogs([original.folder, copies], 0)
    await restore.click()
    await expect(restore).toBeEnabled()
    expect(fs.readdirSync(copies)).toHaveLength(0)
    expect(await page.evaluate(() => window.workpack.storageLocations())).toEqual(original.locations)
    await dialogs([original.folder, original.folder], 1)
    await restore.click()
    await expect(panel.getByRole('alert')).toContainText('之外')
    expect(fs.readdirSync(copies)).toHaveLength(0)
    await dialogs([original.folder, copies], 1)
    await restore.click()
    await expect(panel).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    const restored = await page.evaluate(async () => {
      const api = window.workpack
      const state = await api.snapshot()
      return { project: state.projects[0], previous: await api.previousWorkspace(), locations: await api.storageLocations() }
    })
    expect(restored.previous).toBe(original.locations.workspace)
    expect(restored.project.events.map(row => row.name)).toEqual(['设备交付'])
    expect(restored.project.folderExists).toBe(true)
    expect(path.dirname(restored.locations.workspace)).toBe(await fs.promises.realpath(copies))
    expect(path.dirname(restored.project.folder)).toBe(restored.locations.project)
    await page.evaluate(async () => {
      const api = window.workpack
      const id = (await api.snapshot()).projects[0].id
      await api.createLibraryEvent({ projectId: id, name: '仅副本可见' })
    })
    // Only the inactive original database is modified. Its Git head still points at the saved version.
    const db = new DatabaseSync(path.join(data, 'workpack-v3.sqlite'))
    try {
      expect(db.prepare('UPDATE output_git_heads SET pending=? WHERE project_id=?')
        .run('e'.repeat(40), original.projectId).changes).toBe(1)
    } finally { db.close() }
    await settings()
    await expect(panel).toContainText(original.locations.workspace)
    await panel.scrollIntoViewIfNeeded()
    await expect(back).toBeInViewport({ ratio: 1 })
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('restore-1050.png'), scale: 'css' })
    await dialogs([], 0)
    await back.click()
    await expect(back).toBeEnabled()
    expect(await page.evaluate(() => window.workpack.storageLocations())).toEqual(restored.locations)
    await dialogs([], 1)
    await back.click()
    await expect(panel).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    expect(await page.evaluate(() => window.workpack.storageLocations())).toEqual(original.locations)
    expect(await page.evaluate(() => window.workpack.previousWorkspace())).toBe(restored.locations.workspace)
    const events = await page.evaluate(async () => (await window.workpack.snapshot()).projects[0].events.map(row => row.name))
    expect(await page.evaluate(async () => (await window.workpack.snapshot()).outputRecovery)).toEqual([])
    expect(events).toContain('备份后新增事项')
    expect(events).not.toContain('仅副本可见')
  } finally {
    await app.close()
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
