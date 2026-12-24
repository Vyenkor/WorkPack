import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { recordMessageBoxes } from './native-dialog'

const electronExecutable = require('electron') as string
let application: ElectronApplication
let page: Page
let root: string
let mockEditorDir: string
let mockEditorPath: string

function findWindowsCsc(): string {
  const windir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows'
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')
  ]
  const found = candidates.find(candidate => fs.existsSync(candidate))
  if (!found) throw new Error('未找到 Windows .NET Framework csc.exe，无法构建测试编辑器替身')
  return found
}

function buildMockEditorExecutable(directory: string): string {
  if (process.platform === 'win32') {
    const sourceFile = path.join(directory, 'mock-word-editor.cs')
    const exeFile = path.join(directory, 'mock-word-editor.exe')
    fs.writeFileSync(sourceFile, [
      'using System;',
      'using System.IO;',
      'using System.Text;',
      'class MockWordEditor {',
      '  static int Main(string[] args) {',
      '    if (args.Length == 0) return 1;',
      '    File.AppendAllText(args[0], "\\nEDITED-BY-EXTERNAL-WORD", new UTF8Encoding(false));',
      '    return 0;',
      '  }',
      '}'
    ].join('\r\n'), 'utf8')
    execFileSync(findWindowsCsc(), ['/nologo', '/target:exe', `/out:${exeFile}`, sourceFile], { stdio: 'pipe' })
    return exeFile
  }
  const script = path.join(directory, 'mock-word-editor.sh')
  fs.writeFileSync(script, '#!/bin/sh\nprintf "\\nEDITED-BY-EXTERNAL-WORD" >> "$1"\n')
  fs.chmodSync(script, 0o755)
  return script
}

test.beforeAll(() => {
  mockEditorDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-mock-editor-'))
  mockEditorPath = buildMockEditorExecutable(mockEditorDir)
})

test.afterAll(() => {
  if (mockEditorDir && path.basename(mockEditorDir).startsWith('workpack-mock-editor-')) {
    fs.rmSync(mockEditorDir, { recursive: true, force: true })
  }
})

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-editor-e2e-'))
  application = await _electron.launch({
    executablePath: process.env.WORKPACK_INSTALLED_EXE || electronExecutable,
    args: process.env.WORKPACK_INSTALLED_EXE ? [] : ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') }
  })
  page = await application.firstWindow()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
})

test.afterEach(async () => {
  await application?.close()
  if (root && path.basename(root).startsWith('workpack-editor-e2e-')) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 3 })
})

async function mockPicker(selectedPath: string) {
  await application.evaluate(({ dialog }, target) => {
    Object.defineProperty(dialog, 'showOpenDialog', {
      configurable: true,
      value: async () => ({ canceled: false, filePaths: [target] })
    })
  }, selectedPath)
}

async function waitForDraftModified(banner: ReturnType<Page['locator']>) {
  await expect(banner).toBeVisible()
  await expect.poll(async () => {
    const current = (await banner.textContent()) ?? ''
    if (current.includes('草稿已修改')) return current
    const refreshButton = banner.getByRole('button', { name: '刷新状态' })
    if (await refreshButton.isEnabled()) await refreshButton.click()
    return (await banner.textContent()) ?? ''
  }, { timeout: 10000 }).toContain('草稿已修改')
}

async function closeSettingsModal() {
  await expect(page.getByRole('button', { name: '重新检测', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: '选择程序', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.locator('.settings-modal')).toHaveCount(0)
}

test('configures custom external editor, edits template copy in project folder, registers searchable output, and preserves template original', async ({}, info) => {
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  const sourceDoc = path.join(root, '交付方案模板.docx')
  fs.writeFileSync(sourceDoc, 'ORIGINAL-TEMPLATE-BODY', 'utf8')

  // 1. Configure project storage folder and custom external editor in Settings.
  await mockPicker(projectsDir)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').first()).toContainText(projectsDir)

  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await expect(page.getByRole('heading', { name: '默认文档编辑器' })).toBeVisible()
  const editorStates = await page.locator('.editor-list .editor-option').evaluateAll(items =>
    items.map(item => !item.classList.contains('unavailable'))
  )
  const firstUnavailableIndex = editorStates.indexOf(false)
  if (firstUnavailableIndex !== -1) {
    expect(editorStates.slice(firstUnavailableIndex).every(available => !available)).toBe(true)
  }
  const detectBox = (await page.getByRole('button', { name: '重新检测', exact: true }).boundingBox())!
  const pickBox = (await page.getByRole('button', { name: '选择程序', exact: true }).boundingBox())!
  const customFieldBox = (await page.locator('.editor-custom-row .path-field').boundingBox())!
  expect(Math.abs(detectBox.height - pickBox.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(customFieldBox.height - pickBox.height)).toBeLessThanOrEqual(1)
  await expect(page.locator('.editor-custom-row .path-field')).toHaveCSS('background-color', 'rgb(248, 248, 249)')
  await mockPicker(mockEditorPath)
  await page.getByRole('button', { name: '选择程序' }).click()
  await expect(page.locator('.editor-list')).not.toContainText(mockEditorPath)
  await expect(page.locator('.editor-custom-row')).toContainText(mockEditorPath)

  const customOption = page.locator('.editor-option', { hasText: '自定义编辑器' })
  await expect(customOption.getByRole('button', { name: '打开所在文件夹', exact: true })).toBeVisible()
  await application.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__workpackOpenedEditorFolders = opened
    ;(globalThis as Record<string, unknown>).__workpackOrigEditorOpenPathDesc = Object.getOwnPropertyDescriptor(shell, 'openPath')
    Object.defineProperty(shell, 'openPath', {
      configurable: true,
      value: async (target: string) => {
        opened.push(target)
        return ''
      }
    })
  })
  try {
    await customOption.getByRole('button', { name: '打开所在文件夹', exact: true }).click()
    await expect.poll(async () =>
      await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedEditorFolders as string[]).length),
      { timeout: 5000 }
    ).toBe(1)
    const openedEditorFolders = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedEditorFolders as string[])
    expect(openedEditorFolders).toEqual([path.dirname(mockEditorPath)])
  } finally {
    await application.evaluate(({ shell }) => {
      const descriptor = (globalThis as Record<string, unknown>).__workpackOrigEditorOpenPathDesc as PropertyDescriptor | undefined
      if (descriptor) Object.defineProperty(shell, 'openPath', descriptor)
    })
  }
  await closeSettingsModal()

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
  await expect(drawer.getByRole('region', { name: '附件', exact: true })).toHaveCount(0)
  await expect(drawer.locator('.document-task input').first()).toBeDisabled()
  await expect(drawer.locator('.document-card-heading').getByRole('button', { name: '添加附件', exact: true })).toBeVisible()
  await expect(drawer.locator('.document-task-area').getByRole('button', { name: '添加附件', exact: true })).toHaveCount(0)
  await expect(drawer.locator('.document-card-heading').getByRole('button', { name: '用模板编辑' })).toHaveCount(0)
  await expect(drawer.locator('.document-card-heading').getByRole('button', { name: '编辑', exact: true })).toHaveCount(0)
  await expect(drawer.locator('.document-template-file').getByRole('button', { name: '用模板编辑', exact: true })).toBeVisible()
  await drawer.locator('.document-template-file').getByRole('button', { name: '用模板编辑', exact: true }).click()

  const banner = drawer.locator('.edit-session-banner')
  await expect(banner).toBeVisible()
  await expect(banner).not.toContainText('系统默认程序')
  await expect(banner).not.toContainText('草稿路径')
  await expect(banner.getByRole('button', { name: '打开草稿文件夹', exact: true })).toBeVisible()
  await waitForDraftModified(banner)

  // Clicking 打开草稿文件夹 opens the session directory via system explorer/openPath.
  const projectFolder = path.join(projectsDir, '外部编辑项目')
  const editingDir = path.join(projectFolder, '.workpack', 'editing')
  const sessionFolder = path.join(editingDir, fs.readdirSync(editingDir)[0])
  await application.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__workpackOpenedDraftFolders = opened
    ;(globalThis as Record<string, unknown>).__workpackOrigOpenPathDescriptor = Object.getOwnPropertyDescriptor(shell, 'openPath')
    Object.defineProperty(shell, 'openPath', {
      configurable: true,
      value: async (target: string) => {
        opened.push(target)
        return ''
      }
    })
  })
  try {
    await banner.getByRole('button', { name: '打开草稿文件夹', exact: true }).click()
    await expect.poll(async () =>
      await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedDraftFolders as string[]).length),
      { timeout: 5000 }
    ).toBe(1)
    const openedFolders = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedDraftFolders as string[])
    expect(openedFolders).toEqual([sessionFolder])
  } finally {
    await application.evaluate(({ shell }) => {
      const descriptor = (globalThis as Record<string, unknown>).__workpackOrigOpenPathDescriptor as PropertyDescriptor | undefined
      if (descriptor) Object.defineProperty(shell, 'openPath', descriptor)
    })
  }

  // Simulate Word lock file while open: commit must fail and preserve banner + unchecked task.
  const lockFile = path.join(sessionFolder, '~$交付方案模板.docx')
  fs.writeFileSync(lockFile, 'lock')
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(page.getByRole('alert')).toContainText('文档占用中')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('按 Ctrl+S 保存并关闭文档，再点「保存到项目」。')
  await expect(banner).not.toContainText('系统默认程序')
  await expect(drawer.locator('.document-task input').first()).not.toBeChecked()

  // Remove lock and commit successfully.
  fs.unlinkSync(lockFile)
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)
  const templates = drawer.getByRole('region', { name: '模板文件' })
  const attachments = drawer.getByRole('region', { name: '附件', exact: true })
  const outputs = drawer.getByRole('region', { name: '产出文件' })
  await expect(templates).toContainText('交付方案模板.docx')
  await expect(templates.getByText('Version 1', { exact: true })).toHaveCount(0)
  await expect(attachments).toHaveCount(0)
  await expect(outputs.locator('.document-attachment')).toHaveCount(1)
  await expect(outputs.getByText('Version 1', { exact: true })).toBeVisible()
  await expect(outputs).toContainText('交付方案模板.docx')
  await expect(drawer.locator('.document-task input').first()).toBeChecked()
  await expect(outputs.getByRole('button', { name: '只读打开', exact: true })).toBeVisible()

  // Uploading an external plain attachment reveals 「附件」; opening it via 只读打开 uses an isolated preview copy.
  const extraPlainAttachment = path.join(root, '补充附件.docx')
  fs.writeFileSync(extraPlainAttachment, 'EXTRA-ATTACHMENT-BODY', 'utf8')
  await mockPicker(extraPlainAttachment)
  await drawer.locator('.document-card-heading').getByRole('button', { name: '添加附件', exact: true }).click()
  await expect(attachments.locator('.document-attachment')).toHaveCount(1)
  await expect(attachments.getByText('Version 1', { exact: true })).toHaveCount(0)
  await expect(attachments.getByRole('button', { name: '只读打开', exact: true })).toBeVisible()
  await application.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__workpackOpenedPlainAttachment = opened
    ;(globalThis as Record<string, unknown>).__workpackOrigOpenPlainDesc = Object.getOwnPropertyDescriptor(shell, 'openPath')
    Object.defineProperty(shell, 'openPath', {
      configurable: true,
      value: async (target: string) => { opened.push(target); return '' }
    })
  })
  try {
    await attachments.getByRole('button', { name: '只读打开', exact: true }).click()
    await expect.poll(async () =>
      await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedPlainAttachment as string[]).length),
      { timeout: 5000 }
    ).toBe(1)
    const openedPlain = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedPlainAttachment as string[])
    expect(openedPlain[0].startsWith(projectFolder)).toBe(false)
    expect(path.basename(path.dirname(openedPlain[0]))).toMatch(/^workpack-output-preview-/)
  } finally {
    await application.evaluate(({ shell }) => {
      const desc = (globalThis as Record<string, unknown>).__workpackOrigOpenPlainDesc as PropertyDescriptor | undefined
      if (desc) Object.defineProperty(shell, 'openPath', desc)
    })
  }

  // Hover & click Version 1 tag to customize label; Escape cancels without closing drawer; Enter saves.
  const versionTagBtn = outputs.locator('.version-tag-button')
  await versionTagBtn.hover()
  await page.screenshot({ path: info.outputPath('drawer-version-tag.png'), scale: 'css' })
  await versionTagBtn.click()
  const versionInput = outputs.locator('.version-tag-input')
  await expect(versionInput).toBeVisible()
  await expect(versionInput).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(versionInput).toHaveCount(0)
  await expect(drawer).toBeVisible()
  await expect(versionTagBtn).toContainText('Version 1')

  await versionTagBtn.click()
  await versionInput.fill('初审定稿')
  const dialogs = await recordMessageBoxes(application, [0, 1])
  // A native modal can blur the input before the IPC response arrives.
  await versionInput.evaluate(input => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    input.blur()
  })
  await expect.poll(() => dialogs.unsaved()).toHaveLength(1)
  await expect(versionInput).toHaveValue('初审定稿')
  await expect(versionInput).toBeFocused()
  await expect(drawer).toBeVisible()
  await versionInput.press('Escape')
  await expect(versionInput).toHaveCount(0)
  await expect(versionTagBtn).toContainText('Version 1')
  await versionTagBtn.click()
  await versionInput.fill('初审定稿')
  await versionInput.press('Enter')
  await expect(versionTagBtn).toContainText('初审定稿')
  await page.screenshot({ path: info.outputPath('drawer-custom-version-tag.png'), scale: 'css' })

  // 5. Verify saved output & custom version label are searchable in File Library -> 产出文件.
  await page.keyboard.press('Escape')
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('tab', { name: '产出文件' }).click()
  const outputPanel = page.getByRole('tabpanel', { name: '产出文件' })
  await expect(outputPanel.locator('.output-library-table tbody tr')).toHaveCount(1)
  await expect(outputPanel).toContainText('交付方案模板')
  await expect(outputPanel).toContainText('外部编辑项目')
  await expect(outputPanel).toContainText('星辰客户')
  await expect(outputPanel).toContainText('方案编制')
  await expect(outputPanel.locator('.output-current')).toHaveText('初审定稿 · V1')
  await expect(outputPanel.getByRole('button', { name: '只读打开', exact: true })).toBeVisible()
  const actions = outputPanel.locator('.inline-actions')
  await expect(actions.getByRole('button', { name: /操作$/ })).toBeInViewport({ ratio: 1 })
  expect(await actions.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await outputPanel.getByRole('combobox', { name: '项目' }).selectOption({ label: '外部编辑项目' })
  await outputPanel.getByRole('combobox', { name: '客户' }).selectOption({ label: '星辰客户' })
  await outputPanel.getByRole('combobox', { name: '事项' }).selectOption({ label: '方案编制' })
  await expect(outputPanel.locator('.output-library-table tbody tr')).toHaveCount(1)

  // Clearing the custom label reverts back to the default Version 1 display.
  await actions.getByRole('button', { name: /操作$/ }).click()
  await actions.locator('.action-menu-panel').getByRole('button', { name: '查看事项', exact: true }).click()
  await expect(drawer).toBeVisible()
  await outputs.locator('.version-tag-button').click()
  await outputs.locator('.version-tag-input').fill('')
  await outputs.locator('.version-tag-input').press('Enter')
  await expect(outputs.locator('.version-tag-button')).toContainText('Version 1')

  // Verify the committed output inside the project folder contains the external editor's change,
  // while the stored template original in data/templates remains untouched.
  const eventFolders = fs.readdirSync(path.join(projectFolder, '事项'))
  const itemFolders = fs.readdirSync(path.join(projectFolder, '事项', eventFolders[0]))
  const itemFiles = fs.readdirSync(path.join(projectFolder, '事项', eventFolders[0], itemFolders[0]))
  const editedFile = itemFiles.find(name => name === '交付方案模板.docx')
  expect(editedFile).toBeTruthy()
  const editedContent = fs.readFileSync(path.join(projectFolder, '事项', eventFolders[0], itemFolders[0], editedFile!), 'utf8')
  expect(editedContent).toContain('ORIGINAL-TEMPLATE-BODY')
  expect(editedContent).toContain('EDITED-BY-EXTERNAL-WORD')

  const templateRoot = path.join(root, 'data', 'templates')
  const templateDirs = fs.readdirSync(templateRoot)
  const storedTemplateFile = path.join(templateRoot, templateDirs[0], '交付方案模板.docx')
  expect(fs.readFileSync(storedTemplateFile, 'utf8')).toBe('ORIGINAL-TEMPLATE-BODY')

  // Two drafts opened from the same version require confirmation for the second save.
  for (let i = 0; i < 2; i++) {
    await outputs.locator('.document-attachment').first().getByRole('button', { name: /操作$/ }).click()
    await page.getByRole('button', { name: '编辑新版本', exact: true }).click()
    await expect(drawer.locator('.edit-session-banner')).toHaveCount(i + 1, { timeout: 15_000 })
  }
  const drafts = drawer.locator('.edit-session-banner')
  await waitForDraftModified(drafts.nth(0))
  await waitForDraftModified(drafts.nth(1))
  await drafts.nth(0).getByRole('button', { name: '保存到项目' }).click()
  await expect(drafts).toHaveCount(1)
  await application.evaluate(({ dialog }) => {
    Object.defineProperty(dialog, 'showMessageBox', {
      configurable: true, value: async () => ({ response: 0, checkboxChecked: false })
    })
  })
  await drafts.first().getByRole('button', { name: '保存到项目' }).click()
  await expect(drafts.first().getByRole('button', { name: '保存到项目' })).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect((await page.evaluate(() => window.workpack.snapshot())).outputs[0].currentVersion).toBe(2)
  await expect(drafts).toHaveCount(1)
  await application.evaluate(({ dialog }) => {
    Object.defineProperty(dialog, 'showMessageBox', {
      configurable: true, value: async () => ({ response: 1, checkboxChecked: false })
    })
  })
  await drafts.first().getByRole('button', { name: '保存到项目' }).click()
  await expect(drafts).toHaveCount(0)
  await expect(outputs.getByText('Version 3', { exact: true })).toBeVisible()
})

const scannedEditors = [
  { id: 'system', kind: 'system', name: '系统默认程序', executablePath: null, available: true, source: 'system' },
  { id: 'word', kind: 'word', name: 'Microsoft Word', executablePath: 'C:\\Program Files\\Microsoft Office\\WINWORD.EXE', available: true, source: 'registry' }
]
const lateScannedEditors = [
  ...scannedEditors,
  { id: 'late-scan', kind: 'word', name: '延迟检测编辑器', executablePath: 'C:\\late-scan.exe', available: true, source: 'path' }
]

test('选择自定义编辑器后，较早发起的检测不能覆盖新选择', async () => {
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await expect(page.locator('.editor-list .editor-option').first()).toBeVisible()
  await application.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('workpack:detectEditors')
    let first = true
    ipcMain.handle('workpack:detectEditors', () => {
      if (!first) return { ok: true, value: [{ id: 'custom', kind: 'custom', name: '自定义编辑器', executablePath: 'C:\\\\custom-editor.exe', available: true, source: 'custom' }] }
      first = false
      return new Promise(resolve => {
        Object.assign(globalThis, {
          finishOldDetection: () => resolve({ ok: true, value: [{ id: 'stale-scan', kind: 'word', name: '过期检测编辑器', executablePath: 'C:\\\\stale-scan.exe', available: true, source: 'path' }] })
        })
      })
    })
  })
  await page.getByRole('button', { name: '重新检测' }).click()
  await expect.poll(() => application.evaluate(() => 'finishOldDetection' in globalThis)).toBe(true)
  await mockPicker(mockEditorPath)
  await page.getByRole('button', { name: '选择程序' }).click()
  await expect(page.locator('.editor-custom-row')).toContainText(mockEditorPath)
  await expect(page.locator('.editor-list')).toContainText('自定义编辑器')
  await application.evaluate(() => (globalThis as unknown as { finishOldDetection(): void }).finishOldDetection())
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await expect(page.locator('.editor-custom-row')).toContainText(mockEditorPath)
  await expect(page.locator('.editor-list')).toContainText('自定义编辑器')
  await expect(page.locator('.editor-list')).not.toContainText('过期检测编辑器')
})

test('检测期间改选默认编辑器后，扫描结果仍会更新列表', async () => {
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await application.evaluate(({ ipcMain }, payload) => {
    ipcMain.removeHandler('workpack:detectEditors')
    let calls = 0
    ipcMain.handle('workpack:detectEditors', () => {
      calls += 1
      if (calls === 1) return { ok: true, value: payload.initial }
      return new Promise(resolve => {
        Object.assign(globalThis, { finishLateDetection: () => resolve({ ok: true, value: payload.late }) })
      })
    })
  }, { initial: scannedEditors, late: lateScannedEditors })
  await page.getByRole('button', { name: '重新检测' }).click()
  await expect(page.locator('.editor-list')).toContainText('Microsoft Word')
  await page.getByRole('button', { name: '重新检测' }).click()
  await expect.poll(() => application.evaluate(() => 'finishLateDetection' in globalThis)).toBe(true)
  await page.locator('.editor-option', { hasText: 'Microsoft Word' }).getByRole('radio').check()
  await expect(page.locator('.editor-option', { hasText: 'Microsoft Word' }).getByRole('radio')).toBeChecked()
  await application.evaluate(() => (globalThis as unknown as { finishLateDetection(): void }).finishLateDetection())
  await expect(page.getByRole('status')).toContainText('编辑器列表已更新')
  await expect(page.locator('.editor-list')).toContainText('延迟检测编辑器')
  await expect(page.locator('.editor-option', { hasText: 'Microsoft Word' }).getByRole('radio')).toBeChecked()
})

test('starts controlled template editing from File Library, enforces source format, protects drafts on item delete, and lists output', async () => {
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  const sourceDoc = path.join(root, '验收表模板.docx')
  fs.writeFileSync(sourceDoc, 'TEMPLATE-ACCEPTANCE-V1', 'utf8')

  await mockPicker(projectsDir)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').first()).toContainText(projectsDir)
  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await mockPicker(mockEditorPath)
  await page.getByRole('button', { name: '选择程序' }).click()
  await expect(page.locator('.editor-custom-row')).toContainText(mockEditorPath)
  await closeSettingsModal()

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

  // Reject mismatched extension (.pdf for .docx) without creating a stray item.
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.locator('.library-table tbody tr').nth(1).getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('button', { name: '用模板新建草稿', exact: true }).click()
  await expect(page.getByRole('heading', { name: '用模板新建草稿' })).toBeVisible()
  await page.getByRole('textbox', { name: '产出文件名' }).fill('蓝海现场验收表.pdf')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(page.getByRole('alert')).toContainText('请保留 .docx 扩展名')

  // Now submit with valid name (auto-appends .docx).
  await page.getByRole('textbox', { name: '产出文件名' }).fill('蓝海现场验收表')
  await page.locator('.modal-card button[type="submit"]').click()

  const drawer = page.locator('.event-drawer')
  await expect(drawer).toBeVisible()
  const banner = drawer.locator('.edit-session-banner')
  await expect(banner).toContainText('蓝海现场验收表.docx')
  await waitForDraftModified(banner)

  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)
  await expect(drawer).toContainText('蓝海现场验收表.docx')
  await expect(drawer).toContainText('Version 1')

  // A file replaced outside WorkPack must be detected without revisiting the event.
  await page.keyboard.press('Escape')
  await nav.getByRole('button', { name: '文件库' }).click()
  const output = (await page.evaluate(() => window.workpack.snapshot())).outputs[0]
  const outputPath = path.join(projectsDir, '验收项目B', output.path)
  const original = fs.readFileSync(outputPath)
  fs.writeFileSync(outputPath, 'replaced')
  await page.getByRole('tab', { name: '产出文件' }).click()
  const table = page.getByRole('tabpanel', { name: '产出文件' }).locator('.output-library-table')
  await expect(table).toContainText('蓝海现场验收表')
  await expect(table).toContainText('内容不一致')
  await expect(table.getByRole('button', { name: '只读打开' })).toBeDisabled()
  await table.getByRole('button', { name: /操作$/ }).click()
  await expect(table.locator('.action-menu-panel')).toBeVisible()
  await expect(table.locator('.action-menu-panel').getByRole('button', { name: /^删除(附件|产出文件|当前版本|历史版本)$/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  expect(fs.readFileSync(outputPath, 'utf8')).toBe('replaced')
  await page.getByRole('tab', { name: '模板文件' }).click()
  fs.writeFileSync(outputPath, original)
  await page.getByRole('tab', { name: '产出文件' }).click()
  await expect(table.getByRole('button', { name: '只读打开' })).toBeEnabled()

  // This item has an output. A pending draft must block reversible removal too.
  await page.getByRole('tabpanel', { name: '产出文件' }).locator('.output-library-table tbody tr').getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('tabpanel', { name: '产出文件' }).locator('.action-menu-panel').getByRole('button', { name: '查看事项', exact: true }).click()
  await expect(drawer).toBeVisible()
  await drawer.locator('.document-card').nth(1).getByRole('button', { name: '用模板编辑' }).click()
  await expect(drawer.locator('.edit-session-banner')).toBeVisible()
  const editingDir = path.join(projectsDir, '验收项目B', '.workpack', 'editing')
  const draftDir = path.join(editingDir, fs.readdirSync(editingDir)[0])
  const draftFile = path.join(draftDir, '验收表模板.docx')
  expect(fs.existsSync(draftFile)).toBe(true)

  await drawer.locator('.document-card').nth(1).getByRole('button', { name: '现场验收表操作' }).click()
  await drawer.getByRole('button', { name: '移除文件项', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('请先保存到项目或放弃草稿')
  await expect(drawer.locator('.document-card')).toHaveCount(2)
  await expect(drawer.locator('.edit-session-banner')).toBeVisible()
  expect(fs.existsSync(draftFile)).toBe(true)

  const templateRoot = path.join(root, 'data', 'templates')
  const templateDirs = fs.readdirSync(templateRoot)
  const storedTemplateFile = path.join(templateRoot, templateDirs[0], '验收表模板.docx')
  expect(fs.readFileSync(storedTemplateFile, 'utf8')).toBe('TEMPLATE-ACCEPTANCE-V1')
})

test('handles secondary Save-As selection without deleting copies, keeps same-name outputs separate, and bumps version via 编辑新版本', async () => {
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  const sourceDoc = path.join(root, '合同模板.docx')
  fs.writeFileSync(sourceDoc, 'BASE-CONTRACT-TEMPLATE', 'utf8')

  await mockPicker(projectsDir)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').first()).toContainText(projectsDir)
  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await mockPicker(mockEditorPath)
  await page.getByRole('button', { name: '选择程序' }).click()
  await expect(page.locator('.editor-custom-row')).toContainText(mockEditorPath)
  await closeSettingsModal()

  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('button', { name: '添加文件模板' }).click()
  await page.getByRole('textbox', { name: '文件名称' }).fill('采购合同')
  await page.locator('.modal-card button[type="submit"]').click()
  await mockPicker(sourceDoc)
  await page.locator('.library-table tbody tr').first().getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('button', { name: '导入模板', exact: true }).click()

  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('多版本项目C')
  await page.getByRole('textbox', { name: '客户名称' }).fill('远景客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('赵六')
  await page.locator('.modal-card button[type="submit"]').click()
  await page.getByRole('button', { name: '新建事项' }).first().click()
  await page.getByRole('textbox', { name: '事项名称' }).fill('签约')
  await page.locator('.template-check input').first().check()
  await page.locator('.modal-card button[type="submit"]').click()

  const drawer = page.locator('.event-drawer')
  const projectFolder = path.join(projectsDir, '多版本项目C')
  const editingDir = path.join(projectFolder, '.workpack', 'editing')

  // 1. First template edit: mock editor modifies original draft, then user also Save-As a newer copy in the same draft folder.
  await drawer.getByRole('button', { name: '用模板编辑' }).click()
  const banner = drawer.locator('.edit-session-banner')
  await waitForDraftModified(banner)

  const sessionDir = path.join(editingDir, fs.readdirSync(editingDir)[0])
  const originalDraft = path.join(sessionDir, '合同模板.docx')
  const saveAsCopy = path.join(sessionDir, '合同模板-最新修订.docx')
  fs.writeFileSync(saveAsCopy, 'LATEST-REVISED-SAVE-AS', 'utf8')
  await banner.getByRole('button', { name: '刷新状态' }).click()
  await expect(banner).toContainText('有另存件')

  // Clicking 保存到项目 without picking a file must fail and keep both files.
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(page.getByRole('alert')).toContainText('合同模板-最新修订.docx')
  expect(fs.existsSync(originalDraft)).toBe(true)
  expect(fs.existsSync(saveAsCopy)).toBe(true)

  // Explicitly pick the Save-As copy and commit -> commits Save-As copy and preserves originalDraft on disk.
  await banner.getByRole('combobox', { name: '选择要保存的稿件' }).selectOption('合同模板-最新修订.docx')
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)
  expect(fs.existsSync(originalDraft)).toBe(true)

  // 2. Create two independent same-name outputs from the same template -> must create two separate V1 outputs.
  for (let round = 0; round < 2; round++) {
    await drawer.getByRole('button', { name: '用模板编辑' }).click()
    await waitForDraftModified(banner)
    await banner.getByRole('button', { name: '保存到项目' }).click()
    await expect(banner).toHaveCount(0)
  }

  // Verify File Library -> 产出文件 lists all 3 independent V1 outputs (not merged by filename).
  await page.keyboard.press('Escape')
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('tab', { name: '产出文件' }).click()
  const outputTable = page.getByRole('tabpanel', { name: '产出文件' }).locator('.output-library-table tbody tr')
  await expect(outputTable).toHaveCount(3)
  await expect(outputTable.nth(0).locator('.output-current')).toHaveText('V1')
  await expect(outputTable.nth(1).locator('.output-current')).toHaveText('V1')
  await expect(outputTable.nth(2).locator('.output-current')).toHaveText('V1')

  // 3. Click 编辑新版本 inside the first output's menu -> only that output bumps to V2.
  await outputTable.nth(0).getByRole('button', { name: /操作$/ }).click()
  await outputTable.nth(0).locator('.action-menu-panel').getByRole('button', { name: '编辑新版本', exact: true }).click()
  await expect(drawer).toBeVisible()
  await waitForDraftModified(banner)
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)

  await page.keyboard.press('Escape')
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('tab', { name: '产出文件' }).click()
  await expect(outputTable).toHaveCount(3)
  await expect(outputTable.nth(0).locator('.output-current')).toHaveText('V2')
  await expect(outputTable.nth(1).locator('.output-current')).toHaveText('V1')
  await expect(outputTable.nth(2).locator('.output-current')).toHaveText('V1')
})

test('preserves nested subfolder Save-As files on commit and discard, and protects historical V1 via read-only preview after V2', async ({}, info) => {
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  const sourceDoc = path.join(root, '协议模板.docx')
  fs.writeFileSync(sourceDoc, 'BASE-AGREEMENT-TEMPLATE', 'utf8')

  await mockPicker(projectsDir)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').first()).toContainText(projectsDir)
  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await mockPicker(mockEditorPath)
  await page.getByRole('button', { name: '选择程序' }).click()
  await expect(page.locator('.editor-custom-row')).toContainText(mockEditorPath)
  await closeSettingsModal()

  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('button', { name: '添加文件模板' }).click()
  await page.getByRole('textbox', { name: '文件名称' }).fill('服务协议')
  await page.locator('.modal-card button[type="submit"]').click()
  await mockPicker(sourceDoc)
  await page.locator('.library-table tbody tr').first().getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('button', { name: '导入模板', exact: true }).click()

  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('保护历史版本项目D')
  await page.getByRole('textbox', { name: '客户名称' }).fill('明月客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('周七')
  await page.locator('.modal-card button[type="submit"]').click()
  await page.getByRole('button', { name: '新建事项' }).first().click()
  await page.getByRole('textbox', { name: '事项名称' }).fill('协议签署')
  await page.locator('.template-check input').first().check()
  await page.locator('.modal-card button[type="submit"]').click()

  const drawer = page.locator('.event-drawer')
  const banner = drawer.locator('.edit-session-banner')
  const projectFolder = path.join(projectsDir, '保护历史版本项目D')
  const editingDir = path.join(projectFolder, '.workpack', 'editing')

  // 1. Subfolder Save-As during edit: commit original must preserve nested Save-As file byte-for-byte.
  await drawer.getByRole('button', { name: '用模板编辑' }).click()
  await waitForDraftModified(banner)

  const firstSessionDir = path.join(editingDir, fs.readdirSync(editingDir)[0])
  const nestedCommitSaveAs = path.join(firstSessionDir, '最终稿', '最新协议.docx')
  fs.mkdirSync(path.dirname(nestedCommitSaveAs), { recursive: true })
  fs.writeFileSync(nestedCommitSaveAs, 'NESTED-SAVE-AS-COMMIT-KEEP', 'utf8')

  await banner.getByRole('button', { name: '刷新状态' }).click()
  await expect(banner).toContainText('有另存件')
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(page.getByRole('alert')).toContainText('最终稿/最新协议.docx')
  expect(fs.existsSync(nestedCommitSaveAs)).toBe(true)

  await banner.getByRole('combobox', { name: '选择要保存的稿件' }).selectOption('协议模板.docx')
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)
  expect(fs.existsSync(nestedCommitSaveAs)).toBe(true)
  expect(fs.readFileSync(nestedCommitSaveAs, 'utf8')).toBe('NESTED-SAVE-AS-COMMIT-KEEP')

  // 2. Subfolder Save-As during discard: discarding session must NOT delete the nested Save-As file.
  const existingDirs = new Set(fs.readdirSync(editingDir))
  await drawer.getByRole('button', { name: '用模板编辑' }).click()
  await expect(banner).toBeVisible()
  const secondSessionName = fs.readdirSync(editingDir).find(name => !existingDirs.has(name))!
  const secondSessionDir = path.join(editingDir, secondSessionName)
  const secondTrackedDraft = path.join(secondSessionDir, '协议模板.docx')
  const nestedDiscardSaveAs = path.join(secondSessionDir, '最终稿', '放弃保留协议.docx')
  fs.mkdirSync(path.dirname(nestedDiscardSaveAs), { recursive: true })
  fs.writeFileSync(nestedDiscardSaveAs, 'NESTED-SAVE-AS-DISCARD-KEEP', 'utf8')

  page.once('dialog', dialog => { void dialog.accept() })
  await banner.getByRole('button', { name: '放弃草稿' }).click()
  await expect(banner).toHaveCount(0)
  expect(fs.existsSync(secondTrackedDraft)).toBe(false)
  expect(fs.existsSync(nestedDiscardSaveAs)).toBe(true)
  expect(fs.readFileSync(nestedDiscardSaveAs, 'utf8')).toBe('NESTED-SAVE-AS-DISCARD-KEEP')

  // 3. Publish V2 via 编辑新版本 from the matter drawer, then verify BOTH historical V1 and current V2
  // open via isolated read-only preview copies (never the live project folder files).
  const v1Row = drawer.locator('.document-attachment', { hasText: 'Version 1' })
  await expect(v1Row).toBeVisible()
  await v1Row.getByRole('button', { name: /附件操作$/ }).click()
  await drawer.getByRole('button', { name: '编辑新版本', exact: true }).click()
  await waitForDraftModified(banner)
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)

  const outputFiles = drawer.getByRole('region', { name: '产出文件' })
  const historicalV1Row = outputFiles.locator('.document-attachment', { hasText: 'Version 1' })
  const currentV2Row = outputFiles.locator('.document-attachment', { hasText: 'Version 2' })
  await expect(historicalV1Row).toBeVisible()
  await expect(currentV2Row).toBeVisible()

  await application.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__workpackOpenedPaths = opened
    Object.defineProperty(shell, 'openPath', {
      configurable: true,
      value: async (target: string) => {
        opened.push(target)
        return ''
      }
    })
  })

  await historicalV1Row.getByRole('button', { name: '只读打开', exact: true }).click()
  await expect.poll(async () =>
    await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedPaths as string[]).length),
    { timeout: 5000 }
  ).toBe(1)
  await currentV2Row.getByRole('button', { name: '只读打开', exact: true }).click()
  await expect.poll(async () =>
    await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedPaths as string[]).length),
    { timeout: 5000 }
  ).toBe(2)

  const openedPaths = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedPaths as string[])
  expect(openedPaths).toHaveLength(2)
  for (const openedPath of openedPaths) {
    expect(openedPath.startsWith(projectFolder)).toBe(false)
    expect(path.basename(path.dirname(openedPath))).toMatch(/^workpack-output-preview-/)
    expect(fs.existsSync(openedPath)).toBe(true)
  }

  const v1PreviewText = fs.readFileSync(openedPaths[0], 'utf8')
  const v2PreviewText = fs.readFileSync(openedPaths[1], 'utf8')
  expect(v1PreviewText).toContain('BASE-AGREEMENT-TEMPLATE')
  expect(v2PreviewText).toContain('BASE-AGREEMENT-TEMPLATE')
  expect(v2PreviewText.length).toBeGreaterThan(v1PreviewText.length)

  // Export V1 twice through the actual IPC, first cancelling, then selecting a new path.
  const destination = path.join(root, '客户副本.docx')
  const beforeExport = await page.evaluate(async () => (await window.workpack.snapshot()).outputs)
  await application.evaluate(({ dialog }, filePath) => {
    const calls: string[] = []
    ;(globalThis as Record<string, unknown>).__savePaths = calls
    Object.defineProperty(dialog, 'showSaveDialog', {
      configurable: true,
      value: async (_owner: unknown, options: { defaultPath: string }) => {
        calls.push(options.defaultPath)
        return { canceled: calls.length === 1, filePath }
      }
    })
  }, destination)
  for (const cancel of [true, false]) {
    const menu = historicalV1Row.getByRole('button', { name: /版本操作$/ })
    await menu.click()
    await expect(drawer.getByRole('button', { name: '重新定位', exact: true })).toHaveCount(0)
    await expect(drawer.getByRole('button', { name: '基于 Version 1 编辑新版本', exact: true })).toBeVisible()
    await expect(drawer.getByRole('button', { name: '编辑新版本', exact: true })).toHaveCount(0)
    await historicalV1Row.getByRole('button', { name: '导出此版本' }).click()
    await expect(menu).toBeEnabled()
    if (cancel) {
      await expect(page.getByText('已导出此版本')).toHaveCount(0)
      expect(fs.existsSync(destination)).toBe(false)
    }
  }
  await expect(page.getByRole('status')).toContainText('已导出此版本')
  const suggested = await application.evaluate(() => (globalThis as Record<string, unknown>).__savePaths as string[])
  expect(suggested).toEqual([expect.stringMatching(/_V1[.]docx$/), suggested[0]])
  expect(fs.readFileSync(destination, 'utf8')).toBe(v1PreviewText)
  expect(await page.evaluate(async () => (await window.workpack.snapshot()).outputs)).toEqual(beforeExport)
  await currentV2Row.getByRole('button', { name: /附件操作$/ }).click()
  await expect(currentV2Row.getByRole('button', { name: '导出此版本' })).toBeVisible()
  await page.keyboard.press('Escape')

  // Current V2 supports exact-file relocation.
  const eventDir = path.join(projectFolder, '事项', fs.readdirSync(path.join(projectFolder, '事项'))[0])
  const itemDir = path.join(eventDir, fs.readdirSync(eventDir)[0])
  const v2DiskFileName = (await currentV2Row.locator('.attachment-name').textContent())!.trim()
  await expect(historicalV1Row.locator('.attachment-name')).toHaveText(v2DiskFileName)
  const v2DiskPath = path.join(itemDir, v2DiskFileName)
  expect(fs.readFileSync(v2DiskPath, 'utf8')).toBe(v2PreviewText)
  const v2ExactBackup = path.join(root, '协议模板-v2原件备份.docx')
  const differentReplacement = path.join(root, '被篡改的新文件.docx')
  fs.copyFileSync(v2DiskPath, v2ExactBackup)
  fs.writeFileSync(differentReplacement, 'TAMPERED-REPLACEMENT-CONTENT', 'utf8')
  const reopenDrawer = async () => {
    await page.reload()
    await nav.getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main', { hasText: '保护历史版本项目D' }).click()
    await page.getByRole('button', { name: /协议签署/ }).first().click()
    await expect(drawer).toBeVisible()
  }
  const repository = path.join(projectFolder, '.workpack', 'outputs-repo')
  fs.renameSync(repository, repository + '-offline')
  try {
    await reopenDrawer()
    await expect(historicalV1Row).toContainText('请恢复项目版本库')
    await expect(currentV2Row).toContainText('请恢复项目版本库')
    await expect(currentV2Row.getByRole('button', { name: '只读打开', exact: true })).toBeEnabled()
    await currentV2Row.getByRole('button', { name: /附件操作$/ }).click()
    await expect(currentV2Row.getByRole('button', { name: '导出此版本' })).toHaveCount(0)
    fs.unlinkSync(v2DiskPath)
    await reopenDrawer()
    await expect(currentV2Row).toContainText('请恢复项目版本库')
    await currentV2Row.getByRole('button', { name: /附件操作$/ }).click()
    await expect(currentV2Row.getByRole('button', { name: '导出此版本' })).toHaveCount(0)
    await expect(currentV2Row.getByRole('button', { name: '恢复为新版本' })).toHaveCount(0)
  } finally { fs.renameSync(repository + '-offline', repository) }
  await reopenDrawer()
  const missingV2Row = drawer.locator('.document-attachment', { hasText: 'Version 2' })
  await expect(missingV2Row).toContainText('文件失效')

  await mockPicker(differentReplacement)
  await missingV2Row.getByRole('button', { name: '重新定位', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('恢复 Version 2 需要该版本的原件')
  await expect(missingV2Row).toContainText('文件失效')

  await mockPicker(v2ExactBackup)
  await missingV2Row.getByRole('button', { name: '重新定位', exact: true }).click()
  await expect(missingV2Row).not.toContainText('文件失效')

  const historical = drawer.locator('.document-attachment', { hasText: 'Version 1' })
  await historical.getByRole('button', { name: /版本操作$/ }).click()
  page.once('dialog', dialog => dialog.accept())
  await historical.getByRole('button', { name: '恢复为新版本' }).click()
  await expect(drawer.locator('.document-attachment', { hasText: 'Version 3' })).toBeVisible()
  const restored = (await page.evaluate(() => window.workpack.snapshot())).outputs[0]
  expect(restored.versions.map(row => row.version)).toEqual([1, 2, 3])
  expect(fs.readFileSync(path.join(projectFolder, restored.path), 'utf8')).toBe(v1PreviewText)
  expect(restored.versions[1].sha256).not.toBe(restored.sha256)
  expect(restored.versions.map(row => row.restoredFrom)).toEqual([undefined, undefined, 1])
  const restoredRow = drawer.locator('.document-attachment', { hasText: 'Version 3' })
  await expect(restoredRow).toContainText('从 V1 恢复')
  await restoredRow.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('restore-source-event.png'), scale: 'css' })
  await page.reload()
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('tab', { name: '产出文件' }).click()
  const panel = page.getByRole('tabpanel', { name: '产出文件' })
  await panel.getByRole('button', { name: /版本历史/ }).click()
  const entries = panel.getByRole('region', { name: /的版本历史/ }).locator('li')
  await expect(entries).toHaveCount(3)
  await expect(entries.first()).toContainText('从 V1 恢复')
  await expect(entries.filter({ hasText: '从 V1 恢复' })).toHaveCount(1)
  for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
    await application.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
    await entries.first().scrollIntoViewIfNeeded()
    expect(await panel.locator('.table-wrap').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath('restore-source-' + width + '.png'), scale: 'css' })
  }
})

test('keeps unknown legacy versions pending without guessing, protects attachments via isolated preview, and allows user confirmation', async () => {
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  const sourceDoc = path.join(root, '方案模板.docx')
  fs.writeFileSync(sourceDoc, 'BASE-PLAN-TEMPLATE', 'utf8')
  const ordinaryUpload = path.join(root, '方案模板.docx')

  await mockPicker(projectsDir)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').first()).toContainText(projectsDir)
  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await mockPicker(mockEditorPath)
  await page.getByRole('button', { name: '选择程序' }).click()
  await expect(page.locator('.editor-custom-row')).toContainText(mockEditorPath)
  await closeSettingsModal()

  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('button', { name: '添加文件模板' }).click()
  await page.getByRole('textbox', { name: '文件名称' }).fill('实施方案')
  await page.locator('.modal-card button[type="submit"]').click()
  await mockPicker(sourceDoc)
  await page.locator('.library-table tbody tr').first().getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('button', { name: '导入模板', exact: true }).click()

  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('旧库升级项目E')
  await page.getByRole('textbox', { name: '客户名称' }).fill('清风客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('陈八')
  await page.locator('.modal-card button[type="submit"]').click()
  await page.getByRole('button', { name: '新建事项' }).first().click()
  await page.getByRole('textbox', { name: '事项名称' }).fill('方案评审')
  await page.locator('.template-check input').first().check()
  await page.locator('.modal-card button[type="submit"]').click()

  const drawer = page.locator('.event-drawer')
  const banner = drawer.locator('.edit-session-banner')

  // Create V1, upload an ordinary same-name attachment, then create V2.
  await drawer.getByRole('button', { name: '用模板编辑' }).click()
  await waitForDraftModified(banner)
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)

  // Simulate a current file created before Git snapshots were introduced.
  execFileSync(electronExecutable, ['-e', `
    const db = new (require('better-sqlite3'))(${JSON.stringify(path.join(root, 'data', 'workpack-v3.sqlite'))});
    db.exec('UPDATE output_versions SET git_commit=NULL, git_name=NULL');
    db.close();
  `], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  fs.writeFileSync(ordinaryUpload, 'ORDINARY-SAME-NAME-UPLOAD', 'utf8')
  await mockPicker(ordinaryUpload)
  await drawer.locator('.document-card-heading').getByRole('button', { name: '添加附件', exact: true }).click()
  await expect(drawer.locator('.document-attachment')).toHaveCount(2)

  const v1Row = drawer.locator('.document-attachment', { hasText: 'Version 1' })
  await v1Row.getByRole('button', { name: /附件操作$/ }).click()
  await drawer.getByRole('button', { name: '编辑新版本', exact: true }).click()
  await waitForDraftModified(banner)
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)

  // Close app and drop `output_versions` to simulate upgrading from a legacy pre-output_versions workspace.
  const snapshotBefore = await page.evaluate(() => window.workpack.snapshot())
  const v1AttId = snapshotBefore.outputs[0].versions.find(v => v.version === 1)!.attachmentId!
  const v1AttName = snapshotBefore.projects[0].events[0].items[0].attachments.find(a => a.id === v1AttId)!.name
  await application.close()

  const dbPath = path.join(root, 'data', 'workpack-v3.sqlite')
  execFileSync(electronExecutable, [
    '-e',
    `const Database = require('better-sqlite3'); const db = new Database(${JSON.stringify(dbPath)}); db.exec('DROP TABLE output_versions'); db.close();`
  ], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'pipe' })

  // Reopen app on the legacy workspace.
  application = await _electron.launch({
    executablePath: electronExecutable,
    args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') }
  })
  page = await application.firstWindow()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  const reopenedNav = page.getByRole('navigation', { name: '主导航' })
  await reopenedNav.getByRole('button', { name: '项目', exact: true }).click()
  await page.locator('.project-card-main', { hasText: '旧库升级项目E' }).click()
  await page.getByRole('button', { name: /方案评审/ }).first().click()

  const reopenedDrawer = page.locator('.event-drawer')
  const historyBanner = reopenedDrawer.locator('.output-history-banner')
  await expect(historyBanner).toBeVisible()
  await expect(historyBanner).toContainText('待确认 Version 1')
  await expect(reopenedDrawer.locator('.document-attachment', { hasText: 'Version 1' })).toHaveCount(0)
  await expect(reopenedDrawer.locator('.document-attachment', { hasText: 'Version 2' })).toHaveCount(1)

  // Step 2: While V1 is pending, opening unconfirmed attachments must go through isolated read-only preview.
  await application.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__workpackOpenedLegacy = opened
    Object.defineProperty(shell, 'openPath', {
      configurable: true,
      value: async (target: string) => { opened.push(target); return '' }
    })
  })
  const projectFolder = path.join(projectsDir, '旧库升级项目E')
  const unconfirmedV1Row = reopenedDrawer.locator('.document-attachment', { hasText: v1AttName }).first()
  await unconfirmedV1Row.getByRole('button', { name: '只读打开', exact: true }).click()
  await expect.poll(async () =>
    await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedLegacy as string[]).length),
    { timeout: 5000 }
  ).toBe(1)
  const openedLegacy = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedLegacy as string[])
  expect(openedLegacy).toHaveLength(1)
  expect(openedLegacy[0].startsWith(projectFolder)).toBe(false)
  expect(path.basename(path.dirname(openedLegacy[0]))).toMatch(/^workpack-output-preview-/)

  // Step 3: User first accidentally picks the ordinary upload as V1 -> can revoke via 撤回历史版本关联 and re-select real V1!
  const reopenedSnapshot = await page.evaluate(() => window.workpack.snapshot())
  const ordinaryAtt = reopenedSnapshot.projects[0].events[0].items[0].attachments.find(
    a => a.id !== v1AttId && a.id !== reopenedSnapshot.outputs[0].attachmentId
  )!
  expect(ordinaryAtt).toBeDefined()
  await historyBanner.getByRole('combobox', { name: '选择 Version 1 对应的附件' }).selectOption(ordinaryAtt.id)
  await historyBanner.getByRole('button', { name: '关联为 Version 1', exact: true }).click()
  await expect(historyBanner).toHaveCount(0)

  // A link inferred during an older upgrade must be confirmed or revoked before deletion.
  execFileSync(electronExecutable, ['-e', `
    const db = new (require('better-sqlite3'))(${JSON.stringify(dbPath)});
    db.exec("UPDATE output_versions SET source='unverified_legacy' WHERE version=1");
    db.close();
  `], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  await page.reload()
  await reopenedNav.getByRole('button', { name: '项目', exact: true }).click()
  await page.locator('.project-card-main', { hasText: '旧库升级项目E' }).click()
  await page.getByRole('button', { name: /方案评审/ }).first().click()
  await expect(historyBanner).toContainText('待核对 Version 1')
  const wrongLinkedRow = reopenedDrawer.locator('.document-attachment', { hasText: 'Version 1' })
  await wrongLinkedRow.getByRole('button', { name: /附件操作$/ }).click()
  await expect(wrongLinkedRow.locator('.action-menu-panel')).toBeVisible()
  await expect(wrongLinkedRow.getByRole('button', { name: /^删除(附件|产出文件|当前版本|历史版本)$/ })).toHaveCount(0)
  const unlink = wrongLinkedRow.getByRole('button', { name: '撤回历史版本关联', exact: true })
  await expect(unlink).toBeInViewport({ ratio: 1 })
  await unlink.click()
  await expect(historyBanner).toBeVisible()
  await expect(historyBanner).toContainText('待确认 Version 1')

  // Neither the candidate attachment nor the current version can be deleted across a gap.
  const currentRow = reopenedDrawer.locator('.document-attachment', { hasText: 'Version 2' })
  for (const row of [unconfirmedV1Row, currentRow]) {
    await row.getByRole('button', { name: /附件操作$/ }).click()
    const menu = row.locator('.action-menu-panel')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('button', { name: /^删除(附件|产出文件|当前版本|历史版本)$/ })).toHaveCount(0)
    await expect(menu.locator('hr:last-child')).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
  await reopenedDrawer.getByRole('button', { name: '返回事项' }).click()
  await reopenedNav.getByRole('button', { name: '文件库', exact: true }).click()
  await page.getByRole('tab', { name: '产出文件', exact: true }).click()
  const libraryRow = page.locator('.output-library-table tbody tr')
  await libraryRow.getByRole('button', { name: /操作$/ }).click()
  const menu = libraryRow.locator('.action-menu-panel')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('button', { name: /^删除(附件|产出文件|当前版本|历史版本)$/ })).toHaveCount(0)
  await expect(menu.getByRole('button', { name: '移除产出', exact: true })).toBeEnabled()
  await expect(menu.locator('hr')).toHaveCount(0)
  await menu.getByRole('button', { name: '查看事项', exact: true }).click()

  // Now link the real V1 attachment -> banner clears and real Version 1 appears under 产出文件.
  await historyBanner.getByRole('combobox', { name: '选择 Version 1 对应的附件' }).selectOption(v1AttId)
  await historyBanner.getByRole('button', { name: '关联为 Version 1', exact: true }).click()
  await expect(historyBanner).toHaveCount(0)
  await expect(reopenedDrawer.locator('.document-attachment', { hasText: 'Version 1' })).toContainText(v1AttName)
  await currentRow.getByRole('button', { name: /附件操作$/ }).click()
  await expect(currentRow.getByRole('button', { name: '删除当前版本' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(reopenedDrawer.locator('.document-attachment', { hasText: 'Version 2' })).toHaveCount(1)
})

test('exposes and opens backup-recovered Version 1 directly by version even when its original attachment was relocated elsewhere', async () => {
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  const sourceDoc = path.join(root, '评审方案模板.docx')
  fs.writeFileSync(sourceDoc, 'BACKUP-RECOVER-V1-BASE', 'utf8')

  await mockPicker(projectsDir)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').first()).toContainText(projectsDir)
  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await mockPicker(mockEditorPath)
  await page.getByRole('button', { name: '选择程序' }).click()
  await expect(page.locator('.editor-custom-row')).toContainText(mockEditorPath)
  await closeSettingsModal()

  const nav = page.getByRole('navigation', { name: '主导航' })
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('button', { name: '添加文件模板' }).click()
  await page.getByRole('textbox', { name: '文件名称' }).fill('评审方案')
  await page.locator('.modal-card button[type="submit"]').click()
  await mockPicker(sourceDoc)
  await page.locator('.library-table tbody tr').first().getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('button', { name: '导入模板', exact: true }).click()

  await nav.getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('备份恢复版本项目F')
  await page.getByRole('textbox', { name: '客户名称' }).fill('晨光客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('孙九')
  await page.locator('.modal-card button[type="submit"]').click()
  await page.getByRole('button', { name: '新建事项' }).first().click()
  await page.getByRole('textbox', { name: '事项名称' }).fill('版本核对')
  await page.locator('.template-check input').first().check()
  await page.locator('.modal-card button[type="submit"]').click()

  const drawer = page.locator('.event-drawer')
  const banner = drawer.locator('.edit-session-banner')

  // Create V1 and save a pre-upgrade style backup at V1.
  await drawer.getByRole('button', { name: '用模板编辑' }).click()
  await waitForDraftModified(banner)
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0)

  const snapshotAtV1 = await page.evaluate(() => window.workpack.snapshot())
  const v1Output = snapshotAtV1.outputs[0]
  const v1AttId = v1Output.attachmentId!
  const v1FileName = v1Output.fileName
  const dbPath = path.join(root, 'data', 'workpack-v3.sqlite')
  const v1BackupPath = path.join(root, 'v1-backup.sqlite')
  await application.close()

  // Snapshot the DB at V1 without output_versions to simulate a true legacy backup.
  execFileSync(electronExecutable, [
    '-e',
    `const Database = require('better-sqlite3');
     const db = new Database(${JSON.stringify(dbPath)});
     db.exec('UPDATE output_versions SET git_commit=NULL, git_name=NULL');
     db.pragma('wal_checkpoint(TRUNCATE)');
     db.close();`
  ], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'pipe' })
  fs.copyFileSync(dbPath, v1BackupPath)
  execFileSync(electronExecutable, [
    '-e',
    `const Database = require('better-sqlite3');
     const db = new Database(${JSON.stringify(v1BackupPath)});
     db.exec('DROP TABLE output_versions');
     db.close();`
  ], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'pipe' })

  // Reopen app and publish V2.
  application = await _electron.launch({
    executablePath: electronExecutable,
    args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') }
  })
  page = await application.firstWindow()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await page.locator('.project-card-main', { hasText: '备份恢复版本项目F' }).click()
  await page.getByRole('button', { name: /版本核对/ }).first().click()

  const v2Drawer = page.locator('.event-drawer')
  const v2Banner = v2Drawer.locator('.edit-session-banner')
  const v1Row = v2Drawer.locator('.document-attachment', { hasText: 'Version 1' })
  await v1Row.getByRole('button', { name: /附件操作$/ }).click()
  await v2Drawer.getByRole('button', { name: '编辑新版本', exact: true }).click()
  await waitForDraftModified(v2Banner)
  await v2Banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(v2Banner).toHaveCount(0)
  await application.close()

  // Keep original V1 on disk at its original path, redirect v1AttId to another file, and drop output_versions.
  const projectFolder = path.join(projectsDir, '备份恢复版本项目F')
  const v1AbsPath = path.join(projectFolder, v1Output.path)
  const expectedV1Content = fs.readFileSync(v1AbsPath, 'utf8')
  const otherFile = path.join(path.dirname(v1AbsPath), '已改指的其他文件.docx')
  fs.writeFileSync(otherFile, 'OTHER-RELOCATED-FILE-CONTENT', 'utf8')
  const otherRelPath = path.relative(projectFolder, otherFile)
  execFileSync(electronExecutable, [
    '-e',
    `const Database = require('better-sqlite3');
     const db = new Database(${JSON.stringify(dbPath)});
     db.prepare('UPDATE attachments SET name=?, path=? WHERE id=?').run('已改指的其他文件.docx', ${JSON.stringify(otherRelPath)}, ${JSON.stringify(v1AttId)});
     db.exec('DROP TABLE output_versions');
     db.close();`
  ], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'pipe' })

  // Reopen app: V1 is pending, then reconcile from V1 backup.
  application = await _electron.launch({
    executablePath: electronExecutable,
    args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') }
  })
  page = await application.firstWindow()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await page.locator('.project-card-main', { hasText: '备份恢复版本项目F' }).click()
  await page.getByRole('button', { name: /版本核对/ }).first().click()

  const recoveredDrawer = page.locator('.event-drawer')
  const historyBanner = recoveredDrawer.locator('.output-history-banner')
  await expect(historyBanner).toBeVisible()
  await expect(historyBanner).toContainText('待确认 Version 1')

  await mockPicker(v1BackupPath)
  await historyBanner.getByRole('button', { name: '用备份核对', exact: true }).click()

  await expect(page.getByRole('status')).toContainText('确认 1 条')
  await expect(historyBanner).toHaveCount(0)

  const attachmentsRegion = recoveredDrawer.getByRole('region', { name: '附件', exact: true })
  const outputsRegion = recoveredDrawer.getByRole('region', { name: '产出文件' })
  await expect(attachmentsRegion).toContainText('已改指的其他文件.docx')
  await expect(attachmentsRegion.getByText('Version 1', { exact: true })).toHaveCount(0)

  const recoveredV1Row = outputsRegion.locator('.document-attachment', { hasText: 'Version 1' })
  const currentV2Row = outputsRegion.locator('.document-attachment', { hasText: 'Version 2' })
  await expect(recoveredV1Row).toBeVisible()
  await expect(recoveredV1Row).toContainText(v1FileName)
  await expect(currentV2Row).toBeVisible()

  await application.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__workpackOpenedRecoveredV1 = opened
    Object.defineProperty(shell, 'openPath', {
      configurable: true,
      value: async (target: string) => {
        opened.push(target)
        return ''
      }
    })
  })

  await recoveredV1Row.getByRole('button', { name: '只读打开', exact: true }).click()
  await expect.poll(async () =>
    await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedRecoveredV1 as string[]).length),
    { timeout: 5000 }
  ).toBe(1)

  const openedRecovered = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedRecoveredV1 as string[])
  expect(openedRecovered[0].startsWith(projectFolder)).toBe(false)
  expect(path.basename(path.dirname(openedRecovered[0]))).toMatch(/^workpack-output-preview-/)
  expect(fs.readFileSync(openedRecovered[0], 'utf8')).toBe(expectedV1Content)

  // Editing from historical V1 must explicitly label and use V1 bytes (not V2 bytes), then commit as V3.
  const outputBeforeV3 = (await page.evaluate(() => window.workpack.snapshot())).outputs[0]
  const expectedV2Content = fs.readFileSync(path.join(projectFolder, outputBeforeV3.path), 'utf8')
  expect(expectedV2Content).not.toBe(expectedV1Content)

  await recoveredV1Row.getByRole('button', { name: /版本操作$/ }).click()
  await expect(recoveredV1Row.getByRole('button', { name: '编辑新版本', exact: true })).toHaveCount(0)
  await recoveredV1Row.getByRole('button', { name: '基于 Version 1 编辑新版本', exact: true }).click()

  const v3Banner = recoveredDrawer.locator('.edit-session-banner')
  await waitForDraftModified(v3Banner)
  const v3Session = (await page.evaluate(() => window.workpack.snapshot())).editSessions[0]
  expect(fs.readFileSync(path.join(projectFolder, v3Session.draftPath), 'utf8')).toBe(expectedV1Content + '\nEDITED-BY-EXTERNAL-WORD')

  await v3Banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(v3Banner).toHaveCount(0)
  await expect(outputsRegion.locator('.document-attachment', { hasText: 'Version 3' })).toBeVisible()
  await expect(outputsRegion.locator('.document-attachment', { hasText: 'Version 2' })).toBeVisible()
  await expect(outputsRegion.locator('.document-attachment', { hasText: 'Version 1' })).toBeVisible()

  // Recover unattached V1 from a .bak copy without changing the stored document format.
  const movedV1 = path.join(root, 'v1-original-moved.docx.bak')
  const differentFile = path.join(root, 'v1-wrong-content.docx')
  fs.writeFileSync(differentFile, 'WRONG-V1-REPLACEMENT', 'utf8')
  fs.renameSync(v1AbsPath, movedV1)

  await page.reload()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await page.locator('.project-card-main', { hasText: '备份恢复版本项目F' }).click()
  await page.getByRole('button', { name: /版本核对/ }).first().click()

  const missingV1Row = page.getByRole('region', { name: '产出文件' }).locator('.document-attachment', { hasText: 'Version 1' })
  await expect(missingV1Row.getByText('文件失效')).toBeVisible()
  await expect(missingV1Row.getByRole('button', { name: '重新定位', exact: true })).toBeVisible()
  await missingV1Row.getByRole('button', { name: /版本操作$/ }).click()
  await expect(missingV1Row.locator('.action-menu-panel').getByRole('button', { name: '重新定位', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  await mockPicker(differentFile)
  await missingV1Row.getByRole('button', { name: '重新定位', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('恢复 Version 1 需要该版本的原件')
  await expect(missingV1Row.getByText('文件失效')).toBeVisible()

  await mockPicker(movedV1)
  await missingV1Row.getByRole('button', { name: '重新定位', exact: true }).click()
  await expect(missingV1Row.getByText('文件失效')).toHaveCount(0)
  await expect(missingV1Row.getByRole('button', { name: v1FileName, exact: true })).toBeVisible()
  await expect(missingV1Row.getByRole('button', { name: '只读打开', exact: true })).toBeVisible()

  await application.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__workpackOpenedRelocatedV1 = opened
    Object.defineProperty(shell, 'openPath', {
      configurable: true,
      value: async (target: string) => {
        opened.push(target)
        return ''
      }
    })
  })
  await missingV1Row.getByRole('button', { name: '只读打开', exact: true }).click()
  await expect.poll(async () =>
    await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedRelocatedV1 as string[]).length),
    { timeout: 5000 }
  ).toBe(1)
  const openedRelocated = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedRelocatedV1 as string[])
  expect(openedRelocated[0].startsWith(projectFolder)).toBe(false)
  expect(path.basename(path.dirname(openedRelocated[0]))).toMatch(/^workpack-output-preview-/)
  expect(fs.readFileSync(openedRelocated[0], 'utf8')).toBe(expectedV1Content)

  // Overwriting V1's registered disk path with V3's bytes must surface mismatch warning and relocate entry in UI.
  const beforeTamperOutput = (await page.evaluate(() => window.workpack.snapshot())).outputs[0]
  const currentV1Version = beforeTamperOutput.versions.find(v => v.version === 1)!
  const currentV3Version = beforeTamperOutput.versions.find(v => v.version === beforeTamperOutput.currentVersion)!
  expect(currentV1Version.contentMismatch).toBe(false)
  const relocatedV1AbsPath = path.join(projectFolder, currentV1Version.path)
  const v3AbsPath = path.join(projectFolder, currentV3Version.path)
  fs.copyFileSync(v3AbsPath, relocatedV1AbsPath)
  const unverifiedSnapshot = await page.evaluate(() => window.workpack.snapshot())
  expect(unverifiedSnapshot.outputs[0].versions.find(v => v.id === currentV1Version.id)?.contentMismatch).toBe(false)

  // Stale drawer: clicking 只读打开 fails with mismatch toast and refreshes row to show 内容不一致 + 重新定位.
  await missingV1Row.getByRole('button', { name: '只读打开', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('文件内容与已登记记录不一致')
  await expect(missingV1Row.getByText('内容不一致')).toBeVisible()
  await expect(missingV1Row.getByRole('button', { name: '重新定位', exact: true })).toBeVisible()
  await missingV1Row.getByRole('button', { name: /版本操作$/ }).click()
  await expect(missingV1Row.locator('.action-menu-panel').getByRole('button', { name: '重新定位', exact: true })).toBeVisible()
  await expect(missingV1Row.locator('.action-menu-panel').getByRole('button', { name: '基于 Version 1 编辑新版本', exact: true })).toHaveCount(0)
  await expect(missingV1Row.locator('.action-menu-panel').getByRole('button', { name: /^删除(附件|产出文件|当前版本|历史版本)$/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Reopening the drawer checks its versions in the background and surfaces relocation.
  await page.reload()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await page.locator('.project-card-main', { hasText: '备份恢复版本项目F' }).click()
  await page.getByRole('button', { name: /版本核对/ }).first().click()

  const mismatchedV1Row = page.getByRole('region', { name: '产出文件' }).locator('.document-attachment', { hasText: 'Version 1' })
  await expect(mismatchedV1Row.getByText('内容不一致')).toBeVisible()
  await expect(mismatchedV1Row.getByRole('button', { name: '重新定位', exact: true })).toBeVisible()
  const mismatchedFileButton = mismatchedV1Row.getByRole('button', { name: v1FileName, exact: true })
  await expect(mismatchedFileButton).toBeDisabled()
  await expect(mismatchedFileButton).toHaveAttribute('title', '文件内容与已登记记录不一致，请重新定位原件')
  await expect(mismatchedV1Row.getByRole('button', { name: '只读打开', exact: true })).toHaveCount(0)

  await mockPicker(differentFile)
  await mismatchedV1Row.getByRole('button', { name: '重新定位', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('恢复 Version 1 需要该版本的原件')
  await expect(mismatchedV1Row.getByText('内容不一致')).toBeVisible()

  await mockPicker(movedV1)
  await mismatchedV1Row.getByRole('button', { name: '重新定位', exact: true }).click()
  await expect(mismatchedV1Row.getByText('内容不一致')).toHaveCount(0)
  await expect(mismatchedV1Row.getByRole('button', { name: '只读打开', exact: true })).toBeVisible()
  expect(fs.readFileSync(relocatedV1AbsPath, 'utf8')).toBe(fs.readFileSync(v3AbsPath, 'utf8'))

  await application.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as Record<string, unknown>).__workpackOpenedMismatchRecoveredV1 = opened
    Object.defineProperty(shell, 'openPath', {
      configurable: true,
      value: async (target: string) => {
        opened.push(target)
        return ''
      }
    })
  })
  await mismatchedV1Row.getByRole('button', { name: '只读打开', exact: true }).click()
  await expect.poll(async () =>
    await application.evaluate(() => ((globalThis as Record<string, unknown>).__workpackOpenedMismatchRecoveredV1 as string[]).length),
    { timeout: 5000 }
  ).toBe(1)
  const openedAfterMismatchRecovery = await application.evaluate(() => (globalThis as Record<string, unknown>).__workpackOpenedMismatchRecoveredV1 as string[])
  expect(openedAfterMismatchRecovery[0].startsWith(projectFolder)).toBe(false)
  expect(path.basename(path.dirname(openedAfterMismatchRecovery[0]))).toMatch(/^workpack-output-preview-/)
  expect(fs.readFileSync(openedAfterMismatchRecovery[0], 'utf8')).toBe(expectedV1Content)
})

test('产出库删除当前版本只移除 V2 并恢复 V1 的原件', async () => {
  const itemId = await page.evaluate(async () => {
    const api = window.workpack
    const projectId = await api.saveProject({ name: '签收项目', customer: '客户', owner: '张工', contact: '', note: '' })
    const eventId = await api.createLibraryEvent({ projectId, name: '交付', date: '2026-12-19' })
    await api.saveItem({ eventId, name: '签收单', note: '' })
    return (await api.snapshot()).projects[0].events[0].items[0].id
  })
  const source = path.join(root, '签收单.docx')
  fs.writeFileSync(source, 'original-v1')
  await mockPicker(source)
  await page.evaluate(id => window.workpack.importOutput(id, null), itemId)
  const first = (await page.evaluate(() => window.workpack.snapshot())).outputs[0]
  fs.writeFileSync(source, 'signed-v2')
  await page.evaluate(output => window.workpack.importOutput(output.itemId, output.id), first)
  await page.reload()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
  await page.getByRole('tab', { name: '产出文件' }).click()
  const row = page.locator('.output-library-table tbody tr')
  await expect(row).toContainText('添加文件2')
  await row.getByRole('button', { name: /操作$/ }).click()
  let prompt = ''
  page.once('dialog', d => { prompt = d.message(); void d.accept() })
  await row.getByRole('button', { name: '删除当前版本', exact: true }).click()
  await expect(row).toContainText('添加文件1')
  expect(prompt).toContain('自动恢复上一版本')
  const snapshot = await page.evaluate(() => window.workpack.snapshot())
  expect(snapshot.outputs).toHaveLength(1)
  const output = snapshot.outputs[0]
  expect(output).toMatchObject({ id: first.id, currentVersion: 1, sha256: first.sha256 })
  expect(fs.readFileSync(path.join(snapshot.projects[0].folder, output.path), 'utf8')).toBe('original-v1')
})

test('supports 用模板编辑 per template on multi-template events and 删除附件 with confirmation across Drawer and File Library', async () => {
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  const docA = path.join(root, '模板甲.docx')
  const docB = path.join(root, '模板乙.docx')
  const extraFile = path.join(root, '补充材料.txt')
  fs.writeFileSync(docA, 'ALPHA-TEMPLATE-CONTENT', 'utf8')
  fs.writeFileSync(docB, 'BETA-TEMPLATE-CONTENT', 'utf8')
  fs.writeFileSync(extraFile, 'EXTRA-PLAIN-ATTACHMENT', 'utf8')

  await mockPicker(projectsDir)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
  await expect(page.locator('.storage-row').first()).toContainText(projectsDir)
  await page.getByRole('tab', { name: '文档编辑器' }).click()
  await mockPicker(mockEditorPath)
  await page.getByRole('button', { name: '选择程序' }).click()
  await expect(page.locator('.editor-custom-row')).toContainText(mockEditorPath)
  await closeSettingsModal()

  // Create two templates so an event checks both of them.
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库', exact: true }).click()
  for (const [name, source] of [['文档甲', docA], ['文档乙', docB]] as const) {
    await page.getByRole('button', { name: '添加文件模板', exact: true }).click()
    await page.getByRole('textbox', { name: '文件名称' }).fill(name)
    await page.locator('.modal-card button[type="submit"]').click()
    const row = page.locator('.library-table tbody tr', { hasText: name })
    await row.getByRole('button', { name: `${name}操作` }).click()
    await mockPicker(source)
    await page.getByRole('button', { name: '导入模板', exact: true }).click()
    await expect(row).toContainText(path.basename(source))
  }

  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('多模板与删除验证项目')
  await page.getByRole('textbox', { name: '客户名称' }).fill('客户戊')
  await page.getByRole('textbox', { name: '负责人' }).fill('吴九')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(page.locator('.project-detail h1')).toHaveText('多模板与删除验证项目')

  await page.getByRole('button', { name: '新建事项' }).first().click()
  await page.getByRole('textbox', { name: '事项名称' }).fill('联合办理事项')
  await page.locator('.template-check input').nth(0).check()
  await page.locator('.template-check input').nth(1).check()
  await page.locator('.modal-card button[type="submit"]').click()

  const drawer = page.locator('.event-drawer')
  await expect(drawer).toBeVisible()

  const cardA = drawer.locator('.document-card', { hasText: '文档甲' })
  const cardB = drawer.locator('.document-card', { hasText: '文档乙' })
  await expect(cardA.getByRole('region', { name: '模板文件' }).getByRole('button', { name: '用模板编辑', exact: true })).toBeVisible()
  await expect(cardB.getByRole('region', { name: '模板文件' }).getByRole('button', { name: '用模板编辑', exact: true })).toBeVisible()

  // Test plain attachment cancel + confirmed delete removes row and unlinks disk file.
  await mockPicker(extraFile)
  await cardA.getByRole('button', { name: '添加附件', exact: true }).click()
  const cardAAttachments = cardA.getByRole('region', { name: '附件' })
  const extraRow = cardAAttachments.locator('.document-attachment', { hasText: '补充材料.txt' })
  await expect(extraRow).toBeVisible()

  const beforePlainSnap = await page.evaluate(() => window.workpack.snapshot())
  const extraDiskPath = path.join(
    beforePlainSnap.projects[0].folder,
    beforePlainSnap.projects[0].events[0].items[0].attachments.find(a => a.name === '补充材料.txt')!.path
  )
  expect(fs.existsSync(extraDiskPath)).toBe(true)

  await extraRow.getByRole('button', { name: /附件操作$/ }).click()
  await expect(extraRow.locator('.action-menu-panel').getByRole('button', { name: '移除附件' })).toHaveCount(0)
  await expect(extraRow.locator('.action-menu-panel').getByRole('button', { name: '删除附件', exact: true })).toBeVisible()
  let plainCancelMsg = ''
  page.once('dialog', d => {
    plainCancelMsg = d.message()
    void d.dismiss()
  })
  await extraRow.locator('.action-menu-panel').getByRole('button', { name: '删除附件', exact: true }).click()
  expect(plainCancelMsg).toContain('补充材料.txt')
  await expect(extraRow).toBeVisible()
  expect(fs.existsSync(extraDiskPath)).toBe(true)

  await extraRow.getByRole('button', { name: /附件操作$/ }).click()
  page.once('dialog', d => { void d.accept() })
  await extraRow.locator('.action-menu-panel').getByRole('button', { name: '删除附件', exact: true }).click()
  await expect(extraRow).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('已删除附件')
  expect(fs.existsSync(extraDiskPath)).toBe(false)

  // Launch template edit from the SECOND checked template card (文档乙) and create V1 -> V2.
  await cardB.getByRole('region', { name: '模板文件' }).getByRole('button', { name: '用模板编辑', exact: true }).click()
  const v1Banner = cardB.locator('.edit-session-banner')
  await waitForDraftModified(v1Banner)
  const sessionV1 = (await page.evaluate(() => window.workpack.snapshot())).editSessions[0]
  expect(fs.readFileSync(path.join(beforePlainSnap.projects[0].folder, sessionV1.draftPath), 'utf8')).toBe('BETA-TEMPLATE-CONTENT\nEDITED-BY-EXTERNAL-WORD')
  await v1Banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(v1Banner).toHaveCount(0)

  const cardBOutputs = cardB.getByRole('region', { name: '产出文件' })
  const v1Row = cardBOutputs.locator('.document-attachment', { hasText: 'Version 1' })
  await expect(v1Row).toBeVisible()
  await v1Row.getByRole('button', { name: /附件操作$/ }).click()
  await v1Row.locator('.action-menu-panel').getByRole('button', { name: '编辑新版本', exact: true }).click()
  const v2Banner = cardB.locator('.edit-session-banner')
  await waitForDraftModified(v2Banner)
  await v2Banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(v2Banner).toHaveCount(0)

  const v2Row = cardBOutputs.locator('.document-attachment', { hasText: 'Version 2' })
  const archivedV1Row = cardBOutputs.locator('.document-attachment', { hasText: 'Version 1' })
  await expect(v2Row).toBeVisible()
  await expect(archivedV1Row).toBeVisible()

  // Delete archived historical V1 -> V1 disappears while V2 remains in Drawer and File Library.
  await archivedV1Row.getByRole('button', { name: /版本操作$/ }).click()
  await expect(archivedV1Row.locator('.action-menu-panel').getByRole('button', { name: '删除历史版本', exact: true })).toBeVisible()
  let historicalPrompt = ''
  page.once('dialog', d => {
    historicalPrompt = d.message()
    void d.accept()
  })
  await archivedV1Row.locator('.action-menu-panel').getByRole('button', { name: '删除历史版本', exact: true }).click()
  expect(historicalPrompt).toContain('历史版本')
  expect(historicalPrompt).toContain('本地文件')
  await expect(archivedV1Row).toHaveCount(0)
  await expect(v2Row).toBeVisible()

  // Verify File Library -> 产出文件 still lists the output at Version 2.
  await drawer.getByRole('button', { name: '返回事项' }).click()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库', exact: true }).click()
  await page.getByRole('tab', { name: '产出文件', exact: true }).click()
  await expect(page.locator('.output-library-table .output-current')).toHaveText('V2')

  // Return to Drawer via the row's menu and test cancel on V2 in Drawer, then test deleting from File Library -> 产出文件.
  const outputLibRow = page.locator('.output-library-table tbody tr')
  await expect(outputLibRow.getByRole('button', { name: '只读打开', exact: true })).toBeVisible()
  await outputLibRow.getByRole('button', { name: /操作$/ }).click()
  await expect(outputLibRow.locator('.action-menu-panel').getByRole('button', { name: '删除产出文件', exact: true })).toBeVisible()
  await outputLibRow.locator('.action-menu-panel').getByRole('button', { name: '查看事项', exact: true }).click()
  await expect(drawer).toBeVisible()
  const v2DiskPath = path.join(
    beforePlainSnap.projects[0].folder,
    (await page.evaluate(() => window.workpack.snapshot())).outputs[0].path
  )
  expect(fs.existsSync(v2DiskPath)).toBe(true)

  const cardBReopenedOutputs = drawer.locator('.document-card', { hasText: '文档乙' }).getByRole('region', { name: '产出文件' })
  const remainingV2Row = cardBReopenedOutputs.locator('.document-attachment', { hasText: 'Version 2' })
  await remainingV2Row.getByRole('button', { name: /附件操作$/ }).click()
  page.once('dialog', d => { void d.dismiss() })
  await remainingV2Row.locator('.action-menu-panel').getByRole('button', { name: '删除产出文件', exact: true }).click()
  await expect(remainingV2Row).toBeVisible()
  expect(fs.existsSync(v2DiskPath)).toBe(true)

  await drawer.getByRole('button', { name: '返回事项' }).click()
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库', exact: true }).click()
  await page.getByRole('tab', { name: '产出文件', exact: true }).click()

  await outputLibRow.getByRole('button', { name: /操作$/ }).click()
  page.once('dialog', d => { void d.dismiss() })
  await outputLibRow.locator('.action-menu-panel').getByRole('button', { name: '删除产出文件', exact: true }).click()
  await expect(outputLibRow).toHaveCount(1)
  expect(fs.existsSync(v2DiskPath)).toBe(true)

  await outputLibRow.getByRole('button', { name: /操作$/ }).click()
  let completePrompt = ''
  page.once('dialog', d => {
    completePrompt = d.message()
    void d.accept()
  })
  await outputLibRow.locator('.action-menu-panel').getByRole('button', { name: '删除产出文件', exact: true }).click()
  expect(completePrompt).toContain('产出文件和事项中都不再显示')
  expect(completePrompt).toContain('Git 历史会保留')
  await expect(page.getByRole('status')).toContainText('已删除产出文件')
  await expect(page.getByRole('heading', { name: '暂无产出文件' })).toBeVisible()
  expect(fs.existsSync(v2DiskPath)).toBe(false)

  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await page.locator('.project-card-main', { hasText: '多模板与删除验证项目' }).click()
  await page.locator('.event-card', { hasText: '联合办理事项' }).click()
  await expect(drawer).toBeVisible()
  await expect(cardBReopenedOutputs.locator('.document-attachment')).toHaveCount(0)
  await expect(cardBReopenedOutputs.getByRole('button', { name: '添加产出文件' })).toBeEnabled()
})
