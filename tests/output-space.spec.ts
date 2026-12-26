import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('上传空间不足时显示存储位置并保留原文件', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-output-space-ui-'))
  const projects = path.join(root, 'projects')
  const source = path.join(root, '交付.docx')
  fs.mkdirSync(projects)
  fs.writeFileSync(source, '交付原稿')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    const choose = (selected: string) => app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, selected)
    await choose(projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    const projectFolder = await page.evaluate(async () => {
      const api = window.workpack
      const p = await api.saveProject({ name: '项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      const e = await api.createLibraryEvent({ projectId: p, name: '验收' })
      await api.saveItem({ eventId: e, name: '文件项', note: '' })
      return (await api.snapshot()).projects.find(project => project.id === p)!.folder
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main').filter({ hasText: '项目' }).click()
    await page.locator('.event-card').filter({ hasText: '验收' }).click()
    await choose(source)
    await app.evaluate((_, folder) => {
      const fs = process.getBuiltinModule('fs') as typeof import('node:fs')
      const path = process.getBuiltinModule('path') as typeof import('node:path')
      const original = fs.promises.statfs.bind(fs.promises)
      Object.defineProperty(fs.promises, 'statfs', { configurable: true, value: async (location: fs.PathLike, options?: { bigint?: boolean }) => {
        const real = await original(location, options)
        const relative = path.relative(folder, String(location))
        if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return real
        return { ...real, bavail: typeof real.bavail === 'bigint' ? 0n : 0 }
      } })
    }, projectFolder)
    const group = page.getByRole('region', { name: '产出文件' })
    await group.getByRole('button', { name: '添加产出文件' }).click()
    await group.getByRole('button', { name: '新增产出文件' }).click()
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('存储空间不足', { timeout: 15_000 })
    await expect(alert).toContainText(projectFolder)
    await expect(alert).toContainText('可用容量 0 B')
    await expect(alert).toContainText('还需释放至少')
    expect((await page.evaluate(() => window.workpack.snapshot())).outputs).toHaveLength(0)
    expect(fs.readFileSync(source, 'utf8')).toBe('交付原稿')
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
