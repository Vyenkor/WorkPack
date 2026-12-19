import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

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
