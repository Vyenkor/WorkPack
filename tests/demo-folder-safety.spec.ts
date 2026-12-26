import { _electron, expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

type DemoFileState = { writes: number; content: string; written: [string, string][]; folderRace: boolean; fileRace: boolean }
type DemoFileHandle = {
  name: string
  getFile(): Promise<{ size: number }>
  createWritable(): Promise<{ write(value: Blob | string): Promise<void>; close(): Promise<void> }>
}
type DemoDirectoryHandle = {
  name: string
  directories: Map<string, DemoDirectoryHandle>
  files: Map<string, DemoFileHandle>
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DemoDirectoryHandle>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<DemoFileHandle>
}

async function installFileSystemMock(page: Page) {
  await page.addInitScript(() => {
    const query = new URL(location.href).searchParams
    const existingProject = query.get('existing') === 'true'
    const state: DemoFileState = {
      writes: 0,
      written: [],
      content: 'user-owned file bytes',
      folderRace: query.get('folderRace') === 'true',
      fileRace: query.get('fileRace') === 'true'
    }
    function file(name: string, content = ''): DemoFileHandle {
      let currentContent = content
      return {
        name,
        async getFile() { return { size: currentContent.length } },
        async createWritable() {
          state.writes++
          return {
            async write(value) {
              currentContent = typeof value === 'string' ? value : await value.text()
              state.content = currentContent
              state.written.push([name, currentContent])
            },
            async close() {}
          }
        }
      }
    }
    function directory(name: string): DemoDirectoryHandle {
      const directories = new Map<string, DemoDirectoryHandle>()
      const files = new Map<string, DemoFileHandle>()
      return {
        name,
        directories,
        files,
        async getDirectoryHandle(childName, options) {
          if (directories.has(childName)) return directories.get(childName)!
          if (!options?.create) throw new DOMException('missing', 'NotFoundError')
          const created = directory(childName)
          directories.set(childName, created)
          return created
        },
        async getFileHandle(fileName, options) {
          if (files.has(fileName)) return files.get(fileName)!
          if (!options?.create) throw new DOMException('missing', 'NotFoundError')
          if (state.fileRace && fileName === '发货清单模板.docx_演示说明.txt') {
            state.fileRace = false
            const collided = file(fileName, state.content)
            files.set(fileName, collided)
            return collided
          }
          const created = file(fileName)
          files.set(fileName, created)
          return created
        }
      }
    }
    const root = directory('用户资料')
    const collided = directory('避免覆盖')
    const typeFolder = directory('发货资料')
    typeFolder.files.set('发货清单模板.docx_演示说明.txt', file('发货清单模板.docx_演示说明.txt', state.content))
    collided.directories.set('发货资料', typeFolder)
    if (existingProject) root.directories.set('避免覆盖', collided)
    if (state.folderRace) {
      const original = root.getDirectoryHandle.bind(root)
      root.getDirectoryHandle = async (name, options) => {
        if (name === '避免覆盖' && options?.create && state.folderRace) {
          state.folderRace = false
          return collided
        }
        return original(name, options)
      }
    }
    Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: async () => root })
    Object.defineProperty(window, '__demoFileState', { configurable: true, value: state })
  })
}

async function openDemo(page: Page, params: { existing: string; folderRace: string; fileRace: string }, uploadDuplicates = false) {
  const url = pathToFileURL(path.resolve('demo/index.html'))
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  await page.goto(url.href)
  if (uploadDuplicates) {
    await page.locator('button[data-view="templates"]').click()
    const template = (name: string, text: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
    await page.locator('[data-template-upload="shipping"]').setInputFiles([
      template('签收.txt', '第一份'), template('签收.txt', '第二份'), template('签收 (2).txt', '已编号')
    ])
  }
  await page.locator('button[data-view="projects"]').click()
  await page.getByRole('button', { name: /新建项目/ }).click()
  await page.locator('#projectNameInput').fill('避免覆盖')
  await page.locator('#projectForm input[name=customer]').fill('客户甲')
  await page.locator('button[data-action=select-folder]').click()
}

test('creating a project refuses existing files and keeps fresh folder creation', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-demo-folder-safety-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await installFileSystemMock(page)
    const scenarios = [
      { existing: 'true', folderRace: 'false', fileRace: 'false', shouldWrite: false },
      { existing: 'false', folderRace: 'true', fileRace: 'false', shouldWrite: false },
      { existing: 'false', folderRace: 'false', fileRace: 'true', shouldWrite: false },
      { existing: 'false', folderRace: 'false', fileRace: 'false', shouldWrite: true }
    ]
    for (const scenario of scenarios) {
      await openDemo(page, scenario)
      await page.getByRole('button', { name: '创建项目' }).click()
      if (scenario.shouldWrite) {
        await expect(page.locator('#toastRoot')).toContainText('项目已创建')
      } else {
        await expect(page.locator('#toastRoot')).toContainText('更换项目名称或保存位置')
      }
      const state = await page.evaluate(() => (window as unknown as { __demoFileState: DemoFileState }).__demoFileState)
      if (scenario.shouldWrite) expect(state.writes).toBeGreaterThan(0)
      else expect(state).toMatchObject({ writes: 0, content: 'user-owned file bytes', folderRace: false, fileRace: false })
    }
    await openDemo(page, { existing: 'false', folderRace: 'false', fileRace: 'false' }, true)
    await page.getByRole('button', { name: '创建项目' }).click()
    await expect(page.locator('#toastRoot')).toContainText('项目已创建')
    const written = await page.evaluate(() => (window as unknown as { __demoFileState: DemoFileState }).__demoFileState.written)
    expect(written).toEqual(expect.arrayContaining([
      ['签收.txt', '第一份'], ['签收 (3).txt', '第二份'], ['签收 (2).txt', '已编号']
    ]))
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
