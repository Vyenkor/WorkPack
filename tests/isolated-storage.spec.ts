import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('更改项目存储位置只影响新建项目，原项目仍从原目录读取', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-project-root-'))
  const next = path.join(root, '新位置')
  fs.mkdirSync(next)
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    const create = (name: string) => page.evaluate(name => window.workpack.saveProject({
      name, customer: '客户', owner: '负责人', contact: '', note: ''
    }), name)
    const old = await page.evaluate(async () => (await window.workpack.storageLocations()).project)
    const before = await create('原项目')
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true,
        value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, next)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    const row = page.locator('.storage-row').filter({ hasText: '项目存储位置' })
    const change = row.getByRole('button', { name: '更改位置' })
    await expect(change).toHaveAccessibleDescription(/新建项目.*已有项目.*原位置/)
    await expect(row.getByText(/新建项目.*已有项目.*原位置/)).toBeVisible()
    await row.screenshot({ path: info.outputPath('project-storage.png') })
    await change.click()
    await expect(row).toContainText(fs.realpathSync(next))
    await expect(change).toBeEnabled()
    const after = await create('新项目')
    const projects = await page.evaluate(async () => (await window.workpack.snapshot()).projects)
    expect(projects.find(p => p.id === before)).toMatchObject({ folder: path.join(old, '原项目'), folderExists: true })
    expect(projects.find(p => p.id === after)).toMatchObject({ folder: path.join(fs.realpathSync(next), '新项目'), folderExists: true })
    expect(fs.existsSync(path.join(next, '原项目'))).toBe(false)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('隔离启动后首次建库、模板和默认项目目录均留在测试空间', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-isolated-'))
  const data = path.join(root, '测试空间')
  try {
    for (const first of [true, false]) {
      const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
        env: { ...process.env, WORKPACK_TEST_DATA: data } })
      try {
        const page = await app.firstWindow()
        await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
        const storage = await page.evaluate(() => window.workpack.storageLocations())
        const workspace = fs.realpathSync(data)
        expect(storage).toEqual({ workspace, project: path.join(workspace, 'projects'), template: path.join(workspace, 'templates') })
        if (first) {
          await page.evaluate(() => window.workpack.saveProject({
            name: '隔离项目', customer: '测试客户', owner: '测试负责人', contact: '', note: ''
          }))
        }
        const projects = await page.evaluate(async () => (await window.workpack.snapshot()).projects)
        expect(projects).toHaveLength(1)
        expect(projects[0].folder).toBe(path.join(storage.project, '隔离项目'))
        expect(projects[0].folderExists).toBe(true)
      } finally { await app.close() }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
