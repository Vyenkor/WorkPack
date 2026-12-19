import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

// 只在安装包冒烟测试中运行：scripts/installer-smoke.ps1 安装后通过 WORKPACK_INSTALLED_EXE 传入已安装的程序。
const installedExe = process.env.WORKPACK_INSTALLED_EXE

test.skip(!installedExe, '未设置 WORKPACK_INSTALLED_EXE，跳过安装后的程序检查')

// Windows CI can expose a short alias for the temporary directory.
const tempFolder = fs.realpathSync.native(os.tmpdir())
let testRoot: string
const applications = new Set<ElectronApplication>()

test.beforeEach(() => {
  testRoot = fs.mkdtempSync(path.join(tempFolder, 'wp-i-'))
})

test.afterEach(async () => {
  await Promise.all([...applications].map(app => app.close()))
  if (testRoot && path.resolve(testRoot).startsWith(tempFolder + path.sep) && path.basename(testRoot).startsWith('wp-i-')) {
    fs.rmSync(testRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})

function seedStorage(dataDir: string, project: string, template: string) {
  for (const folder of [dataDir, project, template]) fs.mkdirSync(folder, { recursive: true })
  // An empty database is initialized by WorkPack using the configured temporary paths.
  fs.writeFileSync(path.join(dataDir, 'workpack-v3.sqlite'), '')
  fs.writeFileSync(path.join(dataDir, 'storage.json'), JSON.stringify({ workspace: dataDir, project, template }))
}

function childEnvironment(dataDir: string, restrictedPath?: string): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )
  env.WORKPACK_TEST_DATA = dataDir
  if (restrictedPath) {
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key]
    env.PATH = restrictedPath
  }
  return env
}

async function launch(dataDir: string, restrictedPath?: string): Promise<[ElectronApplication, Page]> {
  const env = childEnvironment(dataDir, restrictedPath)
  const application = await _electron.launch({ executablePath: installedExe!, env })
  applications.add(application)
  application.on('close', () => applications.delete(application))
  const page = await application.firstWindow()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  await expect(page).toHaveTitle('WorkPack')
  expect(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe('WorkPack')
  return [application, page]
}

test('安装后的程序能建库、在中文路径下建项目，重启后数据仍在', async () => {
  const git = path.join(path.dirname(installedExe!), 'resources', 'mingit', 'cmd', 'git.exe')
  expect(execFileSync(git, ['--version'], { encoding: 'utf8', windowsHide: true })).toContain('git version')
  const dataDir = path.join(testRoot, '应用 数据')
  const parent = path.join(testRoot, '客户 项目')
  fs.mkdirSync(parent)
  fs.mkdirSync(dataDir)

  let [application, page] = await launch(dataDir)
  expect(await application.evaluate(({ app }) => app.isPackaged)).toBe(true)
  expect(await page.evaluate(() => window.workpack.storageLocations())).toMatchObject({
    workspace: dataDir, project: path.join(dataDir, 'projects'), template: path.join(dataDir, 'templates')
  })
  expect(fs.existsSync(path.join(dataDir, 'workpack-v3.sqlite'))).toBe(true)
  await application.evaluate(({ dialog }, folder) => {
    Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
  }, parent)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const changeBtn = page.locator('.storage-row').first().getByRole('button', { name: '更改位置' })
  await changeBtn.click()
  await expect(page.locator('.storage-row').first()).toContainText(parent)
  await expect(changeBtn).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.locator('.settings-modal')).toHaveCount(0)
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('安装 冒烟项目')
  await page.getByRole('textbox', { name: '客户名称' }).fill('测试客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('测试负责人')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(page.locator('.project-detail h1')).toHaveText('安装 冒烟项目')
  await application.close()

  expect(fs.existsSync(path.join(dataDir, 'workpack-v3.sqlite'))).toBe(true)
  expect(fs.existsSync(path.join(parent, '安装 冒烟项目', '.workpack-project.json'))).toBe(true)

  ;[application, page] = await launch(dataDir)
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await expect(page.getByText('安装 冒烟项目').first()).toBeVisible()
  await application.close()
})

test('打包程序在无系统 Git 时保存版本、重启并恢复完整工作空间', async () => {
  test.setTimeout(180_000)
  const dataDir = path.join(testRoot, '数据')
  const projects = path.join(testRoot, '项目')
  const templates = path.join(testRoot, '模板')
  const backups = path.join(testRoot, '备份')
  const restores = path.join(testRoot, '恢复')
  const restricted = path.join(testRoot, '空路径')
  seedStorage(dataDir, projects, templates)
  for (const folder of [backups, restores, restricted]) fs.mkdirSync(folder)
  const probe = spawnSync('git.exe', ['--version'], { cwd: restricted, env: childEnvironment(dataDir, restricted), windowsHide: true })
  expect((probe.error as NodeJS.ErrnoException | undefined)?.code).toBe('ENOENT')
  const templateFile = path.join(testRoot, '模板原件.docx')
  const firstFile = path.join(testRoot, '第一版.docx')
  const secondFile = path.join(testRoot, '第二版.pdf')
  const templateBytes = Buffer.from([0x50, 0x4b, 0, 0xff, 0x42])
  const firstBytes = Buffer.from([0, 0x80, 0x41, 0x0d, 0x0a, 0xff])
  const secondBytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 0xfe])
  fs.writeFileSync(templateFile, templateBytes)
  fs.writeFileSync(firstFile, firstBytes)
  fs.writeFileSync(secondFile, secondBytes)
  let application: ElectronApplication | undefined
  const choose = async (files: string[]) => application!.evaluate(({ dialog }, choices) => {
    let index = 0
    Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => {
      const file = choices[index++]
      if (!file) throw new Error('测试未配置文件选择')
      return { canceled: false, filePaths: [file] }
    } })
  }, files)
  const exportAndCheck = async (page: Page, versionId: string, name: string, bytes: Buffer) => {
    const destination = path.join(testRoot, name)
    await application!.evaluate(({ dialog }, filePath) => {
      Object.defineProperty(dialog, 'showSaveDialog', { configurable: true, value: async () => ({ canceled: false, filePath }) })
    }, destination)
    await page.evaluate(id => window.workpack.exportOutputVersion(id), versionId)
    await expect.poll(() => fs.existsSync(destination)).toBe(true)
    expect(fs.readFileSync(destination)).toEqual(bytes)
  }
  try {
    let page: Page
    ;[application, page] = await launch(dataDir, restricted)
    expect(await application.evaluate(({ app }) => app.isPackaged)).toBe(true)
    await page.evaluate(() => window.workpack.saveLibraryFile({ name: '交付模板', purpose: '验收资料', categoryId: null }))
    const templateId = await page.evaluate(async () => (await window.workpack.snapshot()).templates[0].id)
    await choose([templateFile])
    expect(await page.evaluate(id => window.workpack.importLibraryFile(id), templateId)).toBe(true)
    const itemId = await page.evaluate(async templateId => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '打包 项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      await api.createLibraryEvent({ projectId, name: '验收事项', templateIds: [templateId], date: '2026-12-20', owner: '负责人' })
      return (await api.snapshot()).projects[0].events[0].items[0].id
    }, templateId)
    await choose([firstFile])
    await page.evaluate(id => window.workpack.importOutput(id, null), itemId)
    const outputId = await page.evaluate(async () => (await window.workpack.snapshot()).outputs[0].id)
    await choose([secondFile])
    await page.evaluate(({ itemId, outputId }) => window.workpack.importOutput(itemId, outputId), { itemId, outputId })
    const versions = await page.evaluate(async () => (await window.workpack.snapshot()).outputs[0].versions.map(v => ({ id: v.id, version: v.version })))
    expect(versions.map(v => v.version).sort()).toEqual([1, 2])
    const firstId = versions.find(v => v.version === 1)!.id
    const secondId = versions.find(v => v.version === 2)!.id
    await application.close()
    application = undefined

    ;[application, page] = await launch(dataDir, restricted)
    const restarted = await page.evaluate(() => window.workpack.snapshot())
    expect(restarted.templates[0].assets).toHaveLength(1)
    expect(restarted.projects[0].events[0].items[0].id).toBe(itemId)
    expect(restarted.outputs[0]).toMatchObject({ id: outputId, currentVersion: 2 })
    await exportAndCheck(page, firstId, '重启第一版.docx', firstBytes)
    await exportAndCheck(page, secondId, '重启第二版.pdf', secondBytes)
    await choose([backups])
    const backup = await page.evaluate(() => window.workpack.createWorkspaceBackup())
    expect(backup).toBeTruthy()
    expect(fs.realpathSync.native(path.dirname(backup!.folder))).toBe(backups)
    expect(fs.existsSync(path.join(backup!.folder, 'workpack-backup.json'))).toBe(true)
    await choose([backup!.folder, restores])
    await application.evaluate(({ dialog }) => {
      Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async () => ({ response: 1 }) })
    })
    expect(await page.evaluate(() => window.workpack.restoreWorkspaceBackup())).toBe(true)
    const restored = await page.evaluate(() => window.workpack.snapshot())
    expect(restored.outputs[0]).toMatchObject({ id: outputId, currentVersion: 2 })
    expect(restored.outputs[0].versions.map(v => v.id)).toEqual(versions.map(v => v.id))
    expect(fs.realpathSync.native(restored.projects[0].folder).startsWith(restores + path.sep)).toBe(true)
    const locations = await page.evaluate(() => window.workpack.storageLocations())
    expect(fs.readFileSync(path.join(locations.template, restored.templates[0].assets[0].path))).toEqual(templateBytes)
    await exportAndCheck(page, firstId, '恢复第一版.docx', firstBytes)
    await exportAndCheck(page, secondId, '恢复第二版.pdf', secondBytes)
    await application.close()
    application = undefined
    ;[application, page] = await launch(dataDir, restricted)
    const reopened = await page.evaluate(() => window.workpack.snapshot())
    expect(reopened.projects[0].folder).toBe(restored.projects[0].folder)
    await exportAndCheck(page, firstId, '恢复重启第一版.docx', firstBytes)
  } finally {
    await application?.close()
  }
})
