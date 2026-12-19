import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const electronExecutable = require('electron') as string
let application: ElectronApplication
let page: Page
let root: string

test.beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-ui-'))
  application = await _electron.launch({ executablePath: electronExecutable, args: ['.'], env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  page = await application.firstWindow()
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
})
test.afterEach(async () => {
  await application?.close()
  if (root && path.basename(root).startsWith('workpack-ui-')) fs.rmSync(root, { recursive: true, force: true })
})

async function setProjectFolder() {
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  await application.evaluate(({ dialog }, folder) => {
    Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
  }, projects)
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const changeBtn = page.locator('.storage-row').first().getByRole('button', { name: '更改位置' })
  await changeBtn.click()
  await expect(page.locator('.storage-row').first()).toContainText(projects)
  await expect(changeBtn).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.locator('.settings-modal')).toHaveCount(0)
}

async function createEvent(extraTemplates: string[] = [], selected: string[] = []) {
  await setProjectFolder()
  const nav = page.getByRole('navigation', { name: '主导航' })
  await page.evaluate(async names => {
    for (const name of names) await window.workpack.saveLibraryFile({ name, purpose: '核对资料', categoryId: null })
  }, extraTemplates)
  await nav.getByRole('button', { name: '文件库' }).click()
  await page.getByRole('button', { name: '添加文件模板' }).click()
  await page.getByRole('textbox', { name: '文件名称' }).fill('发货清单')
  await page.getByRole('textbox', { name: '用途说明' }).fill('核对货物')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(page.locator('.library-table tbody tr')).toHaveCount(1 + extraTemplates.length)

  await openNewEvent()
  await page.getByRole('textbox', { name: '事项名称' }).fill('第一批')
  await page.getByRole('checkbox', { name: /发货清单/ }).check()
  for (const name of selected) await page.getByRole('checkbox', { name: new RegExp(name) }).check()
  await page.locator('.modal-card button[type="submit"]').click()
}

async function openNewEvent() {
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
  await page.getByRole('button', { name: '新建项目' }).first().click()
  await page.getByRole('textbox', { name: '项目名称' }).fill('抽屉项目')
  await page.getByRole('textbox', { name: '客户名称' }).fill('测试客户')
  await page.getByRole('textbox', { name: '负责人' }).fill('测试负责人')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(page.locator('.project-detail h1')).toHaveText('抽屉项目')
  await page.getByRole('button', { name: '新建事项' }).first().click()
}

test('only the event name is required with an empty template library', async () => {
  await setProjectFolder()
  await openNewEvent()
  const modal = page.locator('.modal-card')
  const submit = modal.locator('button[type="submit"]')
  const name = modal.getByRole('textbox', { name: '事项名称' })
  await expect(modal.locator('input:required')).toHaveCount(1)
  await expect(name).toHaveAttribute('required', '')
  await modal.getByLabel(/事项日期/).fill('')
  await modal.getByLabel(/资料截止日期/).fill('')
  await modal.getByRole('textbox', { name: /经办人/ }).fill('')
  await name.fill('   ')
  await submit.click()
  await expect(modal.getByRole('alert')).toContainText('请填写事项名称')
  await name.fill('来件核对')
  await submit.click()
  const drawer = page.locator('.event-drawer')
  await expect(drawer.locator('#event-drawer-title')).toHaveText('来件核对')
  await expect(drawer.locator('.event-title p')).toHaveCount(0)
  await expect(drawer.locator('.document-card')).toHaveCount(0)
  await drawer.getByRole('button', { name: '添加文件项' }).click()
  await modal.getByRole('textbox', { name: '文件名称' }).fill('客户原稿')
  await submit.click()
  await expect(drawer.getByRole('button', { name: '添加附件' })).toBeVisible()
  await drawer.locator('.event-actions').getByRole('button', { name: '编辑', exact: true }).click()
  await name.fill('来件确认')
  await submit.click()
  await expect(drawer.locator('#event-drawer-title')).toHaveText('来件确认')
})

test('add an independent output or append a signed file to the chosen output', async () => {
  await createEvent()
  const group = page.getByRole('region', { name: '产出文件' })
  const choose = async (name: string | null, target?: string) => {
    const file = name && path.join(root, name)
    if (file) fs.writeFileSync(file, name!)
    await application.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () =>
        ({ canceled: !file, filePaths: file ? [file] : [] }) })
    }, file)
    await group.getByRole('button', { name: '添加产出文件' }).click()
    const panel = group.locator('.action-menu-panel')
    if (target) await expect(panel).toContainText('作为已有产出的新版本')
    await panel.getByRole('button', { name: target || '新增产出文件' }).click()
    await expect(group.getByRole('button', { name: '添加产出文件' })).toBeEnabled()
  }
  await choose(null)
  await expect(group.locator('.document-attachment')).toHaveCount(0)
  await choose('客户签收单.docx')
  await expect(group.locator('.version-tag-button')).toHaveText('添加文件1')
  await choose('独立回执.pdf')
  await expect(group.locator('.version-tag-button')).toHaveCount(2)
  await choose('签字扫描件.pdf', '客户签收单')
  await expect(group.locator('.document-attachment').filter({ hasText: '签字扫描件.pdf' })).toContainText('添加文件2')
  const outputs = await page.evaluate(async () => (await window.workpack.snapshot()).outputs)
  expect(outputs.find(o => o.name === '客户签收单')?.currentVersion).toBe(2)
  expect(outputs.find(o => o.name === '独立回执')?.currentVersion).toBe(1)
})

test('drop an output, cancel or choose a new output or an existing version without a picker', async () => {
  await createEvent()
  const group = page.getByRole('region', { name: '产出文件' })
  const trigger = group.getByRole('button', { name: '添加产出文件' })
  const menu = group.locator('.action-menu-panel')
  const session = await page.context().newCDPSession(page)
  const drop = async (target: typeof group, ...names: string[]) => {
    const files = names.map(name => path.join(root, name))
    files.forEach((file, index) => fs.writeFileSync(file, names[index]))
    await target.scrollIntoViewIfNeeded()
    const { x, y } = (await target.boundingBox())!
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
      if (type === 'drop') {
        await expect(group).toHaveClass(/drop-target/)
        await expect(page.locator('.document-card')).not.toHaveClass(/drop-target/)
      }
      await session.send('Input.dispatchDragEvent', { type, x: x + 5, y: y + 5, data: { items: [], files, dragOperationsMask: 1 } })
    }
    await expect(group).not.toHaveClass(/drop-target/)
  }
  await drop(trigger, '取消.pdf')
  await expect(menu).toContainText('取消.pdf')
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await expect(menu).not.toContainText('取消.pdf')
  await page.keyboard.press('Escape')
  await drop(group.locator('h5'), '甲.pdf', '乙.pdf')
  await expect(page.getByRole('alert')).toContainText('每次拖入一份')
  await expect(menu).toHaveCount(0)
  await drop(group.locator('h5'), '客户签收单.docx')
  await expect(menu).toContainText('客户签收单.docx')
  const before = await page.evaluate(() => window.workpack.snapshot())
  expect(before.outputs).toHaveLength(0)
  expect(before.projects[0].events[0].items[0].attachments).toHaveLength(0)
  await menu.getByRole('button', { name: '新增产出文件' }).click()
  await expect(group.locator('.version-tag-button')).toHaveText('添加文件1')
  await drop(group.locator('button.attachment-name'), '已盖章.pdf')
  await expect(menu).toContainText('已盖章.pdf')
  await menu.getByRole('button', { name: /客户签收单/ }).click()
  await expect(group.locator('.version-tag-button')).toHaveCount(2)
  const after = await page.evaluate(() => window.workpack.snapshot())
  expect(after.outputs).toHaveLength(1)
  expect(after.outputs[0]).toMatchObject({ currentVersion: 2, fileName: '已盖章.pdf' })
  expect(after.outputs[0].versions.map(v => v.label)).toEqual(['添加文件1', '添加文件2'])
  await expect(page.getByRole('region', { name: '附件', exact: true }).locator('button.attachment-name')).toHaveCount(0)
  await session.detach()
})

test('drawer actions stay aligned when folding removes the scrollbar', async () => {
  const names = ['签收表', '装箱清单', '调试记录', '验收报告']
  await createEvent(names, names)
  const drawer = page.locator('.event-drawer')
  const layout = () => drawer.evaluate(element => ({
    scrollable: element.scrollHeight > element.clientHeight,
    buttons: Array.from(element.querySelectorAll('.event-actions button, .checklist-heading button, .document-card-heading button'),
      button => button.getBoundingClientRect().x)
  }))
  const expanded = await layout()
  expect(expanded.scrollable).toBe(true)
  await drawer.getByRole('button', { name: '全部折叠' }).click()
  expect(await layout()).toEqual({ scrollable: false, buttons: expanded.buttons })
  await drawer.getByRole('button', { name: '全部展开' }).click()
  expect(await layout()).toEqual(expanded)
})

test('file cards fold independently and reopen with their controls intact', async () => {
  await createEvent(['签收表'], ['签收表'])
  const drawer = page.locator('.event-drawer')
  const card = drawer.locator('.document-card').filter({ hasText: '发货清单' })
  const other = drawer.locator('.document-card').filter({ hasText: '签收表' })
  const fold = card.getByRole('button', { name: '收起文件项：发货清单' })
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
  const height = (await card.boundingBox())!.height
  await fold.click()
  const expand = card.getByRole('button', { name: '展开文件项：发货清单' })
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  await expect(card.locator('.document-card-body')).toHaveAttribute('inert', '')
  await expect(card.locator('.document-card-body')).toHaveCSS('height', '0px')
  expect((await card.boundingBox())!.height).toBeLessThan(height / 2)
  await expect(card.getByRole('button', { name: '添加附件' })).toBeVisible()
  await expect(card.getByRole('button', { name: '添加待办' })).toHaveCount(0)
  await expect(other.getByRole('button', { name: '添加待办' })).toBeVisible()
  const collapseAll = drawer.getByRole('button', { name: '全部折叠' })
  const expandAll = drawer.getByRole('button', { name: '全部展开' })
  await expect(collapseAll).toBeEnabled()
  await expect(expandAll).toBeEnabled()
  await collapseAll.click()
  await expect(collapseAll).toBeDisabled()
  await expect(drawer.locator('.document-card-body[inert]')).toHaveCount(2)
  await expandAll.click()
  await expect(expandAll).toBeDisabled()
  await expect(drawer.getByRole('button', { name: '添加待办' })).toHaveCount(2)
  await collapseAll.press('Enter')
  await expand.press('Enter')
  await expect(card.getByRole('button', { name: '添加待办' })).toBeVisible()
  await expect(other.locator('.document-card-body')).toHaveAttribute('inert', '')
  await fold.press('Space')
  await expect(expand).toBeFocused()
  await page.keyboard.press('Escape')
  await page.locator('.event-card').click()
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
})

test('drop files on the intended card without overwriting same-name attachments', async () => {
  await createEvent(['签收表'], ['签收表'])
  const target = page.locator('.document-card').filter({ hasText: '签收表' })
  const other = page.locator('.document-card').filter({ hasText: '发货清单' })
  const sources = [path.join(root, '资料.txt'), path.join(root, 'data', '资料.txt')]
  sources.forEach((file, i) => fs.writeFileSync(file, String(i)))
  const session = await page.context().newCDPSession(page)
  const drag = async (type: 'dragEnter' | 'dragOver' | 'drop', card: typeof target, files = sources) => {
    const { x, y } = (await card.locator('h4').boundingBox())!
    await session.send('Input.dispatchDragEvent', { type, x: x + 5, y: y + 5, data: { items: [], files, dragOperationsMask: 1 } })
  }
  await drag('dragEnter', other)
  await drag('dragOver', other)
  await expect(other).toHaveClass(/drop-target/)
  await drag('dragOver', target)
  await expect(other).not.toHaveClass(/drop-target/)
  await expect(target).toHaveClass(/drop-target/)
  await drag('drop', target)
  await expect(target).not.toHaveClass(/drop-target/)
  await expect(target.locator('button.attachment-name')).toHaveCount(2)
  await expect(other.locator('button.attachment-name')).toHaveCount(0)
  await expect(target.locator('.document-task input').first()).not.toBeChecked()
  const project = await page.evaluate(async () => (await window.workpack.snapshot()).projects[0])
  const copies = project.events[0].items.find(item => item.name === '签收表')!.attachments
  expect(copies.map(a => fs.readFileSync(path.join(project.folder, a.path), 'utf8')).sort()).toEqual(['0', '1'])
  expect(sources.map(file => fs.readFileSync(file, 'utf8'))).toEqual(['0', '1'])
  const mixed = [sources[0], path.join(root, 'data')]
  await drag('dragEnter', other, mixed)
  await drag('dragOver', other, mixed)
  await drag('drop', other, mixed)
  await expect(page.getByRole('alert')).toContainText('暂不支持文件夹')
  await expect(other.locator('button.attachment-name')).toHaveCount(0)
  await session.detach()
})

test('event drawer shows an independent checklist and keeps the project page', async () => {
  await createEvent()
  const drawer = page.locator('.event-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer).toHaveCSS('border-radius', '0px')
  await expect(page.locator('.project-detail h1')).toHaveText('抽屉项目')
  await expect(drawer.locator('.document-card')).toHaveCount(1)
  const prepared = drawer.locator('.document-task input').first()
  await expect(prepared).toBeDisabled()
  await drawer.getByRole('button', { name: '添加待办' }).click()
  await page.getByRole('textbox', { name: '待办名称' }).fill('归档')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(drawer.locator('.document-task')).toHaveCount(2)
  await drawer.locator('.document-task').nth(1).locator('input').check()
  await expect(drawer.locator('.document-task').nth(1).locator('input')).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(page.locator('.event-card')).toHaveCount(1)
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: /待处理/ }).click()
  await expect(page.locator('.pending-row')).toHaveCount(1)
  await page.locator('.pending-row').click()
  await expect(drawer).toBeVisible()
  await expect(page.locator('.content-shell h1')).toHaveText('待处理事项')
})

test('a matter can add a missed template and rename by mouse, including after a long save error', async () => {
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
  await createEvent(['签收表', ...Array.from({ length: 12 }, (_, i) => `备选模板 ${i + 1}`)])
  await page.getByRole('button', { name: '返回事项' }).click()
  await page.locator('.event-card').click()

  const drawer = page.locator('.event-drawer')
  await drawer.locator('.event-actions').getByRole('button', { name: '编辑', exact: true }).click()
  const modal = page.getByRole('dialog', { name: '编辑业务事项' })
  const name = modal.getByRole('textbox', { name: '事项名称' })
  const existing = modal.getByRole('checkbox', { name: /发货清单/ })
  const added = modal.getByRole('checkbox', { name: /签收表/ })
  await expect(existing).toBeChecked()
  await expect(existing).toBeDisabled()
  await added.click()
  await expect(added).toBeChecked()
  await name.click()
  await expect(name).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('第二批交付')
  await expect(name).toHaveValue('第二批交付')

  await application.evaluate(({ ipcMain }) => {
    const channel = 'workpack:updateEvent'
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
    const original = handlers.get(channel)!
    ipcMain.removeHandler(channel)
    ipcMain.handleOnce(channel, () => {
      ipcMain.handle(channel, original)
      return { ok: false, error: '事项文件暂时无法访问，请检查文件位置后重试。'.repeat(8) }
    })
  })
  const save = modal.getByRole('button', { name: '保存', exact: true })
  await save.click()
  await expect(modal.getByRole('alert')).toContainText('事项文件暂时无法访问')
  await expect(name).toHaveValue('第二批交付')
  await expect(added).toBeChecked()
  await modal.getByRole('button', { name: '取消', exact: true }).click({ trial: true })
  await modal.getByRole('button', { name: '关闭错误提示' }).click()
  await expect(modal.getByRole('alert')).toHaveCount(0)
  await expect(name).toBeFocused()
  await save.click()
  await expect(modal).toHaveCount(0)
  await expect(drawer.locator('#event-drawer-title')).toHaveText('第二批交付')
  await expect(drawer.locator('.document-card')).toHaveCount(2)
  await expect(drawer.locator('.document-card').filter({ hasText: '签收表' })).toContainText('准备文件')
  await page.getByRole('button', { name: '返回事项' }).click()
  await expect(page.locator('.event-card')).toContainText('第二批交付')
})

test('a matter remains editable after its last template item is removed', async () => {
  await createEvent()
  const drawer = page.locator('.event-drawer')
  await drawer.getByRole('button', { name: '添加文件项', exact: true }).click()
  await page.getByRole('textbox', { name: '文件名称' }).fill('补充说明')
  await page.locator('.modal-card button[type="submit"]').click()
  await expect(drawer.locator('.document-card')).toHaveCount(2)
  page.on('dialog', dialog => dialog.accept())
  await drawer.locator('.document-card').first().getByRole('button', { name: /操作$/ }).click()
  await drawer.getByRole('button', { name: '删除文件项', exact: true }).click()
  await expect(drawer.locator('.document-card')).toHaveCount(1)
  for (const title of ['保留手动文件', '空事项']) {
    await drawer.locator('.event-actions').getByRole('button', { name: '编辑', exact: true }).click()
    await page.getByRole('textbox', { name: '事项名称' }).fill(title)
    await page.getByRole('textbox', { name: '经办人' }).fill('新经办人')
    await page.locator('.modal-card').getByLabel(/事项日期/).fill('2026-11-06')
    await page.locator('.modal-card button[type="submit"]').click()
    await expect(page.locator('.modal-card')).toHaveCount(0)
    await expect(drawer.locator('#event-drawer-title')).toHaveText(title)
    await expect(drawer).toContainText('新经办人')
    if (title === '保留手动文件') {
      await drawer.locator('.document-card').getByRole('button', { name: /操作$/ }).click()
      await drawer.getByRole('button', { name: '删除文件项', exact: true }).click()
      await expect(drawer.locator('.document-card')).toHaveCount(0)
    }
  }
})

test('unsupported files stay manual and a native select consumes Escape before the drawer', async () => {
  await createEvent()
  const drawer = page.locator('.event-drawer')
  const attachments = drawer.getByRole('region', { name: '附件', exact: true })
  const pick = async (name: string) => {
    const file = path.join(root, name)
    fs.writeFileSync(file, name)
    await application.evaluate(({ dialog }, target) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [target] }) })
    }, file)
  }

  await pick('说明.md')
  await drawer.locator('.document-card-heading').getByRole('button', { name: '添加附件', exact: true }).click()
  const markdownRow = attachments.locator('.document-attachment').filter({ hasText: '说明.md' })
  await expect(markdownRow).toContainText('请在项目文件夹中打开')
  await expect(markdownRow.locator('button.attachment-name')).toBeDisabled()
  await expect(markdownRow.getByRole('button', { name: '只读打开', exact: true })).toBeDisabled()
  await markdownRow.getByRole('button', { name: '说明.md附件操作' }).click()
  await expect(markdownRow.getByRole('button', { name: '编辑副本', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeVisible()

  await pick('可编辑.docx')
  await drawer.locator('.document-card-heading').getByRole('button', { name: '添加附件', exact: true }).click()
  const editableRow = attachments.locator('.document-attachment').filter({ hasText: '可编辑.docx' })
  await application.evaluate(({ shell }) => {
    Object.defineProperty(shell, 'openPath', { configurable: true, value: async () => '' })
  })
  await editableRow.getByRole('button', { name: '可编辑.docx附件操作' }).click()
  await editableRow.getByRole('button', { name: '编辑副本', exact: true }).click()
  const banner = drawer.locator('.edit-session-banner')
  await expect(banner).toBeVisible()
  const session = await page.evaluate(async () => (await window.workpack.snapshot()).editSessions[0])
  const nested = path.join(path.dirname(session.draftFullPath), 'nested')
  fs.mkdirSync(nested, { recursive: true })
  fs.writeFileSync(path.join(nested, '另存.docx'), 'save as')
  await banner.getByRole('button', { name: '刷新状态' }).click()
  const select = banner.getByRole('combobox', { name: '选择要保存的稿件' })
  await expect(select).toBeVisible()
  await expect(select).toContainText('nested/另存.docx')
  await select.click()
  expect(await select.evaluate(element => element.matches(':open'))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
})
