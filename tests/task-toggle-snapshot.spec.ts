import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('ordinary task toggles patch the current snapshot and refresh on unsafe paths', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-task-toggle-'))
  const firstFile = path.join(root, 'first.pdf'), secondFile = path.join(root, 'second.pdf')
  fs.writeFileSync(firstFile, 'first attachment')
  fs.writeFileSync(secondFile, 'second attachment')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ dialog }, file) => {
      let selected = file
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [selected] }) })
      ;(globalThis as unknown as { selectAttachmentFile: (file: string) => void }).selectAttachmentFile = value => { selected = value }
    }, firstFile)
    const ids = await page.evaluate(async () => {
      const api = window.workpack
      const date = new Date()
      const today = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
      const projectId = await api.saveProject({ name: '任务快照项目', customer: '客户甲', owner: '负责人', contact: '', note: '' })
      const eventId = await api.createLibraryEvent({ projectId, name: '今日验收', date: today, deadline: today, owner: '负责人' })
      await api.saveItem({ eventId, name: '验收清单', note: '' })
      const item = (await api.snapshot()).projects[0].events[0].items[0]
      await api.importAttachments(item.id)
      await api.saveDocumentTask({ itemId: item.id, name: '签字核对' })
      const project = (await api.snapshot()).projects[0]
      const savedItem = project.events[0].items[0]
      const custom = savedItem.tasks.find(task => task.name === '签字核对')!
      return { itemId: item.id, prepId: item.tasks[0].id, customId: custom.id, projectFolder: project.folder, attachmentPath: savedItem.attachments[0].path }
    })

    await page.reload()
    await app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...args: unknown[]) => unknown> })._invokeHandlers
      const originalSnapshot = handlers.get('workpack:snapshot')!
      const originalSetDone = handlers.get('workpack:setDocumentTaskDone')!
      const originalImport = handlers.get('workpack:importAttachments')!
      const state = globalThis as unknown as {
        snapshotCalls: number
        originalSetDone: (...args: unknown[]) => unknown
        changeAttachmentsForItem: string | null
        originalImport: (...args: unknown[]) => unknown
      }
      state.snapshotCalls = 0
      state.originalSetDone = originalSetDone
      state.originalImport = originalImport
      state.changeAttachmentsForItem = null
      ipcMain.removeHandler('workpack:snapshot')
      ipcMain.handle('workpack:snapshot', (...args) => { state.snapshotCalls++; return originalSnapshot(...args) })
      ipcMain.removeHandler('workpack:setDocumentTaskDone')
      ipcMain.handle('workpack:setDocumentTaskDone', async (...args) => {
        if (state.changeAttachmentsForItem) {
          const itemId = state.changeAttachmentsForItem
          state.changeAttachmentsForItem = null
          await state.originalImport(args[0], itemId)
        }
        return state.originalSetDone(...args)
      })
    })
    const snapshotCalls = () => app.evaluate(() => (globalThis as unknown as { snapshotCalls: number }).snapshotCalls)
    const calendar = page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '日历', exact: true })
    await calendar.click()
    const agenda = page.getByRole('complementary', { name: '日历清单' })
    const task = agenda.getByRole('checkbox', { name: '验收清单 · 签字核对' })
    await task.check()
    await expect(task).toBeChecked()
    expect(await snapshotCalls()).toBe(0)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '工作台', exact: true }).click()
    await expect(page.locator('.activity-row').first()).toContainText('签字核对')
    await expect(page.getByRole('img', { name: '待办进度 50%，已完成 1/2' })).toBeVisible()
    expect(await snapshotCalls()).toBe(0)

    await calendar.click()
    await task.uncheck()
    await expect(task).not.toBeChecked()
    expect(await snapshotCalls()).toBe(0)
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '工作台', exact: true }).click()
    await expect(page.getByRole('img', { name: '待办进度 0%，已完成 0/2' })).toBeVisible()
    await calendar.click()
    const prep = agenda.getByRole('checkbox', { name: '验收清单 · 准备文件' })
    const savedAttachment = path.join(ids.projectFolder, ids.attachmentPath)
    fs.unlinkSync(savedAttachment)
    const beforeMissingAttachment = await snapshotCalls()
    await task.check()
    await expect(task).toBeChecked()
    await expect(prep).not.toBeChecked()
    expect(await snapshotCalls()).toBe(beforeMissingAttachment + 1)
    fs.writeFileSync(savedAttachment, 'restored attachment')
    await task.uncheck()
    await expect(task).not.toBeChecked()
    expect(await snapshotCalls()).toBe(beforeMissingAttachment + 2)
    await prep.check()
    await expect(prep).toBeChecked()
    expect(await snapshotCalls()).toBe(beforeMissingAttachment + 3)
    const beforeOfflineToggle = await snapshotCalls()
    await task.check()
    await expect(task).toBeChecked()
    expect(await snapshotCalls()).toBe(beforeOfflineToggle)

    const offlineFolder = `${ids.projectFolder}.offline`
    fs.renameSync(ids.projectFolder, offlineFolder)
    const beforeOffline = await snapshotCalls()
    await task.uncheck()
    await expect.poll(snapshotCalls).toBe(beforeOffline + 1)
    await expect(task).not.toBeChecked()
    await expect(prep).not.toBeChecked()
    fs.renameSync(offlineFolder, ids.projectFolder)

    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('workpack:setDocumentTaskDone')
      ipcMain.handle('workpack:setDocumentTaskDone', async () => { throw new Error('测试写入失败') })
    })
    const beforeFailure = await snapshotCalls()
    await task.click()
    await expect(page.locator('.toast.error')).toContainText('测试写入失败')
    await expect(task).not.toBeChecked()
    expect(await snapshotCalls()).toBe(beforeFailure + 1)
    await app.evaluate(({ ipcMain }) => {
      const state = globalThis as unknown as {
        originalSetDone: (...args: unknown[]) => unknown
        originalImport: (...args: unknown[]) => unknown
        changeAttachmentsForItem: string | null
      }
      ipcMain.removeHandler('workpack:setDocumentTaskDone')
      ipcMain.handle('workpack:setDocumentTaskDone', async (...args) => {
        if (state.changeAttachmentsForItem) {
          const itemId = state.changeAttachmentsForItem
          state.changeAttachmentsForItem = null
          await state.originalImport(args[0], itemId)
        }
        return state.originalSetDone(...args)
      })
    })

    await app.evaluate((_, { file, itemId }) => {
      const state = globalThis as unknown as { changeAttachmentsForItem: string | null; selectAttachmentFile: (file: string) => void }
      state.selectAttachmentFile(file)
      state.changeAttachmentsForItem = itemId
    }, { file: secondFile, itemId: ids.itemId })
    const beforeAttachmentChange = await snapshotCalls()
    await task.check()
    await expect(task).toBeChecked()
    expect(await snapshotCalls()).toBe(beforeAttachmentChange + 1)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
