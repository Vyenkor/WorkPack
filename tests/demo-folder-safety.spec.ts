import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

type DemoFileState = { writes: number; content: string; race: boolean }

async function openDemo(page: import('@playwright/test').Page, existingProject: boolean, raceAtCreate = false) {
  await page.addInitScript(({ existingProject, raceAtCreate }) => {
    const state: DemoFileState = { writes: 0, content: 'user-owned file bytes', race: raceAtCreate }
    function file(name: string) {
      return { name, async createWritable() {
        state.writes++
        return { async write(value: Blob | string) { state.content = typeof value === 'string' ? value : await value.text() }, async close() {} }
      } }
    }
    function directory(name: string) {
      const directories = new Map<string, ReturnType<typeof directory>>()
      const files = new Map<string, ReturnType<typeof file>>()
      return {
        name,
        directories,
        files,
        async getDirectoryHandle(childName: string, options?: { create?: boolean }) {
          if (directories.has(childName)) return directories.get(childName)!
          if (!options?.create) throw new DOMException('missing', 'NotFoundError')
          const created = directory(childName)
          directories.set(childName, created)
          return created
        },
        async getFileHandle(fileName: string, options?: { create?: boolean }) {
          if (files.has(fileName)) return files.get(fileName)!
          if (!options?.create) throw new DOMException('missing', 'NotFoundError')
          const created = file(fileName)
          files.set(fileName, created)
          return created
        }
      }
    }
    const root = directory('用户资料')
    const collided = directory('避免覆盖')
    const typeFolder = directory('发货资料')
    typeFolder.files.set('发货清单模板.docx_演示说明.txt', file('发货清单模板.docx_演示说明.txt'))
    collided.directories.set('发货资料', typeFolder)
    if (existingProject) root.directories.set('避免覆盖', collided)
    if (raceAtCreate) {
      const original = root.getDirectoryHandle.bind(root)
      root.getDirectoryHandle = async (name, options) => {
        if (name === '避免覆盖' && options?.create && state.race) { state.race = false; return collided }
        return original(name, options)
      }
    }
    Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: async () => root })
    Object.defineProperty(window, '__demoFileState', { configurable: true, value: state })
  }, { existingProject, raceAtCreate })
  await page.goto(pathToFileURL(path.resolve('demo/index.html')).href)
  await page.locator('button[data-view="projects"]').click()
  await page.getByRole('button', { name: /新建项目/ }).click()
  await page.locator('#projectNameInput').fill('避免覆盖')
  await page.locator('#projectForm input[name=customer]').fill('客户甲')
  await page.locator('button[data-action=select-folder]').click()
}

test('creating a project refuses to overwrite an existing folder or template file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-demo-folder-safety-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    for (const scenario of [
      { existingProject: true, raceAtCreate: false, shouldWrite: false },
      { existingProject: false, raceAtCreate: true, shouldWrite: false },
      { existingProject: false, raceAtCreate: false, shouldWrite: true }
    ]) {
      await openDemo(page, scenario.existingProject, scenario.raceAtCreate)
      await page.getByRole('button', { name: '创建项目' }).click()
      const state = await page.evaluate(() => (window as Window & { __demoFileState: DemoFileState }).__demoFileState)
      if (scenario.shouldWrite) {
        await expect(page.locator('#toastRoot')).not.toContainText('项目文件夹创建失败')
        expect(state.writes).toBeGreaterThan(0)
      } else {
        await expect(page.locator('#toastRoot')).toContainText('项目文件夹创建失败')
        expect(state).toEqual({ writes: 0, content: 'user-owned file bytes', race: false })
      }
    }
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
