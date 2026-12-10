import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const electronExecutable = require('electron') as string
let application: ElectronApplication
let page: Page
let root: string

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-editor-e2e-'))
  application = await _electron.launch({
    executablePath: electronExecutable,
    args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') }
  })
  page = await application.firstWindow()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
})

test.afterEach(async () => {
  await application?.close()
  if (root && path.basename(root).startsWith('workpack-editor-e2e-')) fs.rmSync(root, { recursive: true, force: true })
})

function createMockEditorScript(directory: string) {
  const isWin = process.platform === 'win32'
  if (isWin) {
    const script = path.join(directory, 'mock-word-editor.cmd')
    fs.writeFileSync(script, '@echo off\r\necho EDITED-BY-EXTERNAL-WORD>> "%~1"\r\n')
    return script
  }
  const script = path.join(directory, 'mock-word-editor.sh')
  fs.writeFileSync(script, '#!/bin/sh\nprintf "\\nEDITED-BY-EXTERNAL-WORD" >> "$1"\n')
  fs.chmodSync(script, 0o755)
  return script
}

test('configures custom external editor, edits template copy in project folder, and preserves template original', async () => {
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  const sourceDoc = path.join(root, '交付方案模板.docx')
  fs.writeFileSync(sourceDoc, 'ORIGINAL-TEMPLATE-BODY', 'utf8')
  const mockEditor = createMockEditorScript(root)

  const mockPicker = async (selectedPath: string) => {
    await application.evaluate(({ dialog }, target) => {
      Object.defineProperty(dialog, 'showOpenDialog', {
        configurable: true,
        value: async () => ({ canceled: false, filePaths: [target] })
      })
    }, selectedPath)
  }

  // 1. Configure project storage folder and custom external editor in Settings.
  await mockPicker(projectsDir)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').first()).toContainText(projectsDir)

  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await expect(page.getByRole('heading', { name: '默认文档编辑器' })).toBeVisible()
  await mockPicker(mockEditor)
  await page.getByRole('button', { name: '选择程序' }).click()
  await expect(page.locator('.editor-list')).toContainText(mockEditor)

  // 2. Add a template and import the .docx original.
  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('button', { name: '添加文件模板' }).click()
  await page.getByRole('textbox', { name: '文件名称' }).fill('交付方案')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(page.locator('.library-table tbody tr')).toHaveCount(1)

  await mockPicker(sourceDoc)
  await page.locator('.library-table tbody tr').first().getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('button', { name: '导入模板', exact: true }).click()
  await expect(page.locator('.library-table')).toContainText('交付方案模板.docx')

  // 3. Create a project and a business event using this template.
  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('外部编辑项目')
  await page.getByRole('textbox', { name: '客户名称' }).fill('星辰客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('李四')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(page.locator('.project-detail h1')).toHaveText('外部编辑项目')

  await page.getByRole('button', { name: '新建事项' }).first().click()
  await page.getByRole('textbox', { name: '事项名称' }).fill('方案编制')
  await page.locator('.template-check input').first().check()
  await page.locator('.modal-card button[type="submit"]').click()

  // 4. Launch external editor from template inside the event drawer.
  const drawer = page.locator('.event-drawer')
  await expect(drawer).toBeVisible()
  await drawer.getByRole('button', { name: '基于模板编辑' }).click()

  const banner = drawer.locator('.edit-session-banner')
  await expect(banner).toBeVisible()
  // Wait for mock editor to append content and refresh session status.
  await expect.poll(async () => {
    await banner.getByRole('button', { name: '刷新状态' }).click()
    return await banner.textContent()
  }, { timeout: 5000 }).toContain('已检测到修改')

  // 5. Commit edited draft into the project folder.
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)
  await expect(drawer.locator('.document-attachment')).toHaveCount(2)

  // Verify the committed output inside the project folder contains the external editor's change,
  // while the stored template original in data/templates remains untouched.
  const projectFolder = path.join(projectsDir, '外部编辑项目')
  const eventFolders = fs.readdirSync(path.join(projectFolder, '事项'))
  const itemFolders = fs.readdirSync(path.join(projectFolder, '事项', eventFolders[0]))
  const itemFiles = fs.readdirSync(path.join(projectFolder, '事项', eventFolders[0], itemFolders[0]))
  const editedFile = itemFiles.find(name => name.includes('(1)'))
  expect(editedFile).toBeTruthy()
  const editedContent = fs.readFileSync(path.join(projectFolder, '事项', eventFolders[0], itemFolders[0], editedFile!), 'utf8')
  expect(editedContent).toContain('ORIGINAL-TEMPLATE-BODY')
  expect(editedContent).toContain('EDITED-BY-EXTERNAL-WORD')

  const templateRoot = path.join(root, 'data', 'templates')
  const templateDirs = fs.readdirSync(templateRoot)
  const storedTemplateFile = path.join(templateRoot, templateDirs[0], '交付方案模板.docx')
  expect(fs.readFileSync(storedTemplateFile, 'utf8')).toBe('ORIGINAL-TEMPLATE-BODY')
})

test('starts controlled template editing directly from File Library into a chosen project matter', async () => {
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  const sourceDoc = path.join(root, '验收表模板.docx')
  fs.writeFileSync(sourceDoc, 'TEMPLATE-ACCEPTANCE-V1', 'utf8')
  const mockEditor = createMockEditorScript(root)

  const mockPicker = async (selectedPath: string) => {
    await application.evaluate(({ dialog }, target) => {
      Object.defineProperty(dialog, 'showOpenDialog', {
        configurable: true,
        value: async () => ({ canceled: false, filePaths: [target] })
      })
    }, selectedPath)
  }

  // Configure storage and custom editor.
  await mockPicker(projectsDir)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await mockPicker(mockEditor)
  await page.getByRole('button', { name: '选择程序' }).click()

  // Create two templates: one for initial event, one to trigger directly from File Library.
  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '文件库' }).click()
  for (const name of ['基础清单', '现场验收表']) {
    await page.getByRole('button', { name: '添加文件模板' }).click()
    await page.getByRole('textbox', { name: '文件名称' }).fill(name)
    await page.locator('.modal-card button[type="submit"]').click()
  }
  await mockPicker(sourceDoc)
  await page.locator('.library-table tbody tr').nth(1).getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('button', { name: '导入模板', exact: true }).click()
  await expect(page.locator('.library-table tbody tr').nth(1)).toContainText('验收表模板.docx')

  // Create project + matter using only the first template.
  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('验收项目B')
  await page.getByRole('textbox', { name: '客户名称' }).fill('蓝海客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('王五')
  await page.locator('.modal-card button[type="submit"]').click()
  await page.getByRole('button', { name: '新建事项' }).first().click()
  await page.getByRole('textbox', { name: '事项名称' }).fill('现场交付')
  await page.locator('.template-check input').first().check()
  await page.locator('.modal-card button[type="submit"]').click()
  await page.keyboard.press('Escape')

  // Launch template edit from File Library targeting that matter.
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.locator('.library-table tbody tr').nth(1).getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('button', { name: '基于模板在项目中编辑', exact: true }).click()
  await expect(page.getByRole('heading', { name: '基于模板在项目中编辑' })).toBeVisible()
  await page.getByRole('textbox', { name: '产出文件名' }).fill('蓝海现场验收表.docx')
  await page.locator('.modal-card button[type="submit"]').click()

  // Drawer opens automatically with the active draft banner.
  const drawer = page.locator('.event-drawer')
  await expect(drawer).toBeVisible()
  const banner = drawer.locator('.edit-session-banner')
  await expect(banner).toContainText('蓝海现场验收表.docx')
  await expect.poll(async () => {
    await banner.getByRole('button', { name: '刷新状态' }).click()
    return await banner.textContent()
  }, { timeout: 5000 }).toContain('已检测到修改')

  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)
  await expect(drawer).toContainText('蓝海现场验收表.docx')

  // Stored template original remains untouched.
  const templateRoot = path.join(root, 'data', 'templates')
  const templateDirs = fs.readdirSync(templateRoot)
  const storedTemplateFile = path.join(templateRoot, templateDirs[0], '验收表模板.docx')
  expect(fs.readFileSync(storedTemplateFile, 'utf8')).toBe('TEMPLATE-ACCEPTANCE-V1')
})
