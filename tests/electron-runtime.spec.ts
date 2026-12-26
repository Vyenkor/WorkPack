import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { version } from 'electron/package.json'

test('锁定的 Electron 可启动沙箱窗口，预加载接口和 SQLite 在重启后可用', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-runtime-'))
  try {
    let projectId = ''
    for (const firstLaunch of [true, false]) {
      const app = await _electron.launch({
        executablePath: require('electron'),
        args: process.platform === 'linux' ? ['--ozone-platform=headless', '--disable-gpu', '.'] : ['.'],
        env: { ...process.env, WORKPACK_TEST_DATA: root }
      })
      try {
        expect(await app.evaluate(() => process.versions.electron)).toBe(version)
        const page = await app.firstWindow()
        await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
        expect(await page.evaluate(() => 'require' in window || 'process' in window)).toBe(false)
        if (firstLaunch) {
          projectId = await page.evaluate(() => window.workpack.saveProject({
            name: '运行时兼容检查', customer: '客户', owner: '经办人', contact: '', note: ''
          }))
        } else {
          const projects = await page.evaluate(async () => (await window.workpack.snapshot()).projects)
          expect(projects).toMatchObject([{ id: projectId, name: '运行时兼容检查' }])
        }
      } finally { await app.close() }
    }
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
