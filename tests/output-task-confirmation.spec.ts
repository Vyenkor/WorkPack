import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('上传后仅完成用户勾选的文件待办', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-output-tasks-'))
  const projects = path.join(root, 'projects')
  const source = path.join(root, '交付.docx')
  fs.mkdirSync(projects)
  fs.writeFileSync(source, '交付内容')
  const app = await _electron.launch({ executablePath: require('electron') as string, args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible()
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, projects)
    await page.getByRole('button', { name: '我的工作空间' }).click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.storage-row').first().getByRole('button', { name: '更改位置' }).click()
    await expect(page.locator('.storage-row').first()).toContainText(projects)
    await page.keyboard.press('Escape')
    await page.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '交付项目', customer: '客户', contact: '', owner: '负责人', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '验收事项', templateIds: [], date: '', owner: '' })
      await api.saveItem({ eventId, name: '验收文件', note: '' })
      const item = (await api.snapshot()).projects[0].events[0].items[0]
      await api.saveDocumentTask({ itemId: item.id, name: '核对签字' })
      await api.saveDocumentTask({ itemId: item.id, name: '核对盖章' })
    })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click()
    await page.locator('.project-card-main').filter({ hasText: '交付项目' }).click()
    await page.locator('.event-card').filter({ hasText: '验收事项' }).click()
    const drawer = page.locator('.event-drawer')
    const group = drawer.getByRole('region', { name: '产出文件' })
    await group.getByRole('button', { name: '添加产出文件' }).click()
    await group.getByRole('button', { name: '填写版本信息并上传' }).click()
    const modal = page.getByRole('dialog', { name: '填写版本信息并上传' })
    const signed = modal.getByRole('checkbox', { name: '核对签字' })
    const stamped = modal.getByRole('checkbox', { name: '核对盖章' })
    await expect(modal.getByRole('button', { name: '选择文件并上传' })).toBeDisabled()
    const displayName = modal.getByRole('textbox', { name: '显示名称' })
    await displayName.fill('   ')
    await expect(modal.getByRole('button', { name: '选择文件并上传' })).toBeDisabled()
    await displayName.fill(' 客户验收回执 ')
    await expect(modal.getByRole('button', { name: '选择文件并上传' })).toBeEnabled()
    await expect(signed).not.toBeChecked()
    await expect(stamped).not.toBeChecked()
    await signed.focus()
    await page.keyboard.press('Space')
    await expect(signed).toBeChecked()
    page.once('dialog', dialog => void dialog.dismiss())
    await page.keyboard.press('Escape')
    await expect(signed).toBeChecked()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1050, 700))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1050)
    const bounds = await modal.boundingBox()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(1050)
    await page.screenshot({ path: info.outputPath('output-task-confirmation.png'), scale: 'css' })
    const submit = modal.getByRole('button', { name: '选择文件并上传' })
    const cancelPicker = await app.evaluateHandle(({ dialog }) => {
      let release!: () => void
      const pending = new Promise<void>(resolve => { release = resolve })
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => {
        await pending
        return { canceled: true, filePaths: [] }
      } })
      return release
    })
    await submit.click()
    await expect(submit).toBeDisabled()
    await cancelPicker.evaluate(cancel => cancel())
    await cancelPicker.dispose()
    await expect(submit).toBeEnabled()
    await expect(displayName).toHaveValue(' 客户验收回执 ')
    await expect(signed).toBeChecked()
    const read = () => page.evaluate(async () => {
      const snapshot = await window.workpack.snapshot()
      return { tasks: snapshot.projects[0].events[0].items[0].tasks, outputs: snapshot.outputs }
    })
    expect((await read()).outputs).toHaveLength(0)
    expect((await read()).tasks.every(task => !task.done)).toBe(true)
    await app.evaluate(({ dialog }, file) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
    }, source)
    // A successful upload includes copying, a Git commit and verification before the dialog closes.
    const upload = async (step: string) => {
      await submit.click()
      try { await expect(modal).toHaveCount(0, { timeout: 15_000 }) }
      catch (error) {
        await page.screenshot({ path: info.outputPath(step + '-failed.png'), scale: 'css' })
        throw error
      }
    }
    await upload('first')
    const result = await read()
    expect(result.outputs).toHaveLength(1)
    expect(result.outputs[0]).toMatchObject({ name: '客户验收回执', fileName: '交付.docx' })
    expect(result.outputs[0].versions[0].originalName).toBe('交付.docx')
    expect(result.tasks.filter(task => task.done).map(task => task.name)).toEqual(['核对签字'])
    expect(result.outputs[0].finalVersionId).toBeFalsy()
    expect(result.outputs[0].versions[0].stages ?? []).toEqual([])
    await group.getByRole('button', { name: '添加产出文件' }).click()
    await group.getByRole('button', { name: '新增产出文件' }).click()
    await expect.poll(async () => (await read()).outputs.length, { timeout: 15_000 }).toBe(2)
    await group.getByRole('button', { name: '添加产出文件' }).click()
    await group.getByRole('button', { name: '填写版本信息并上传' }).click()
    const options = modal.getByRole('combobox', { name: '产出归属' })
    const labels = await options.locator('option').allTextContents()
    expect(labels).toHaveLength(3)
    expect(new Set(labels).size).toBe(3)
    expect(labels.slice(1).every(label => label.endsWith(' · V1'))).toBe(true)
    await expect(displayName).toHaveValue('')
    await displayName.fill('另一份回执')
    await options.selectOption(result.outputs[0].id)
    await expect(displayName).toHaveCount(0)
    await expect(submit).toBeDisabled()
    await options.selectOption('')
    await expect(displayName).toHaveValue('另一份回执')
    await options.selectOption(result.outputs[0].id)
    await expect(modal.getByRole('checkbox', { name: '核对签字' })).toHaveCount(0)
    await modal.getByRole('checkbox', { name: '核对盖章' }).check()
    const stageGroup = modal.getByRole('group', { name: '本版已完成的阶段' })
    await stageGroup.getByRole('checkbox', { name: '已签字' }).check()
    await stageGroup.getByRole('checkbox', { name: '已盖章' }).check()
    await expect(modal.getByRole('checkbox', { name: '准备文件' })).not.toBeChecked()
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      expect(await modal.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
      await expect(submit).toBeInViewport()
      await page.screenshot({ path: info.outputPath('upload-stages-' + width + '.png'), scale: 'css' })
    }
    await upload('revision')
    const updated = await read()
    expect(updated.outputs).toHaveLength(2)
    const selected = updated.outputs.find(output => output.id === result.outputs[0].id)!
    expect(selected.currentVersion).toBe(2)
    expect(selected.name).toBe('客户验收回执')
    expect(updated.outputs.find(output => output.id !== selected.id)!.currentVersion).toBe(1)
    expect(updated.tasks.filter(task => task.done).map(task => task.name)).toEqual(['核对签字', '核对盖章'])
    expect(updated.tasks.find(task => task.name === '准备文件')!.done).toBe(false)
    expect(selected.finalVersionId).toBeFalsy()
    expect(selected.versions.find(version => version.version === 1)?.stages ?? []).toEqual([])
    expect(selected.versions.find(version => version.version === 2)?.stages).toEqual(['signed', 'stamped'])

    await drawer.getByRole('checkbox', { name: '准备文件', exact: true }).check()
    await group.getByRole('button', { name: '添加产出文件' }).click()
    await group.getByRole('button', { name: '填写版本信息并上传' }).click()
    await expect(modal.getByRole('group', { name: '同时完成的待办' })).toHaveCount(0)
    await expect(submit).toBeDisabled()
    await stageGroup.getByRole('checkbox', { name: '已归档' }).check()
    await expect(submit).toBeEnabled()
    await upload('stages-only')
    const extra = (await read()).outputs.find(row => !updated.outputs.some(existing => existing.id === row.id))!
    expect(extra.versions[0].stages).toEqual(['filed'])
    expect(extra.finalVersionId).toBeFalsy()
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
