import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('IME keys do not submit labels or close editors', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-ime-'))
  const source = path.join(root, '组合输入原稿.docx')
  fs.writeFileSync(source, 'draft')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    await page.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '组合输入项目', customer: '客户甲', owner: '负责人', contact: '', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '组合输入事项' })
      await api.saveItem({ eventId, name: '交付文件', note: '' })
      const item = (await api.snapshot()).projects.find(project => project.id === projectId)!.events[0].items[0]
      await api.importOutput(item.id, null)
    })
    await page.reload()
    await page.keyboard.press('Control+k')
    const search = page.getByRole('combobox', { name: '搜索项目或任意内容' })
    await search.fill('组合输入事项')
    await page.keyboard.press('Enter')
    await expect(page.locator('.event-drawer h2').first()).toHaveText('组合输入事项')
    const version = page.locator('.version-tag-button').first()
    await expect(version).toBeVisible()
    await version.click()
    const versionInput = page.locator('.version-tag-input')
    await expect(versionInput).toBeFocused()
    await versionInput.dispatchEvent('compositionstart')
    const enterPrevented = await versionInput.evaluate(element => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })
      element.dispatchEvent(event)
      return event.defaultPrevented
    })
    expect(enterPrevented).toBe(false)
    const escapePrevented = await versionInput.evaluate(element => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true })
      element.dispatchEvent(event)
      return event.defaultPrevented
    })
    expect(escapePrevented).toBe(false)
    await expect(versionInput).toBeFocused()
    await versionInput.dispatchEvent('compositionend')
    await page.keyboard.press('Escape')
    await expect(versionInput).toHaveCount(0)
    await expect(page.locator('.event-drawer')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.locator('.event-drawer')).toHaveCount(0)

    await page.keyboard.press('Control+k')
    await search.fill('组合输入项目')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: '组合输入项目', level: 1 })).toBeVisible()
    await page.getByRole('button', { name: '编辑项目', exact: true }).click()
    const name = page.getByRole('textbox', { name: '项目名称' })
    await expect(name).toBeFocused()
    await name.dispatchEvent('compositionstart')
    await name.dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true })
    await expect(page.locator('.modal-card')).toHaveCount(1)
    await expect(name).toBeFocused()
    await name.dispatchEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true, cancelable: true })
    await expect(page.locator('.modal-card')).toHaveCount(1)
    await name.dispatchEvent('compositionend')
    await page.keyboard.press('Escape')
    await expect(page.locator('.modal-card')).toHaveCount(0)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
