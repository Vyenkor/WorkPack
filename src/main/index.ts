import { app, autoUpdater as nativeUpdater, BrowserWindow, clipboard, dialog, ipcMain, net, safeStorage, shell } from 'electron'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { autoUpdater } from 'electron-updater'
import { SoftwareUpdates } from './software-update'
import { EditSessionManager } from './edit-session'
import { LinearReader } from './linear-api'
import { issuesInput } from './linear-issues'
import { importHistoryRequest } from './linear-import-history'
import { issueImportSchema } from './linear-issue-links'
import { LinearConnection } from './linear-connection'
import { projectImportSchema } from './linear-project-links'
import { ManagedGit } from './git-output-store'
import { DraftSaveCancelled } from './output-history'
import { EditorDetector } from './editor-detector'
import { listRetainedCopies, retainedCopyFolder } from './retained-copies'
import { outputDisplayName, templateEditInput, WorkPackService } from './service'
import { outputVersionDetails } from './output-version-details'
import { readBackupIndex } from './workspace-restore'
import type { WorkspaceBackupProgress, StorageLocations } from '../shared/model'
import type { IpcChannel, IpcReply, IpcValue } from '../shared/ipc'
import { StorageManager, WorkspaceMissingError, type StorageKind, type WorkspaceRecovery } from './storage'

let linear: LinearConnection
let service: WorkPackService
let storage: StorageManager
let editorDetector: EditorDetector
let editSessions: EditSessionManager
let window: BrowserWindow
const MIN_WINDOW_WIDTH = 1050
const MIN_WINDOW_HEIGHT = 700
const stringId = z.string().uuid()
// The test instance uses an isolated local database and never touches production data.
if (process.env.WORKPACK_TEST_DATA) app.setPath('userData', path.resolve(process.env.WORKPACK_TEST_DATA))
// End-to-end runs settle every transition at once unless a recording asks for real motion.
const testMotionOff = Boolean(process.env.WORKPACK_TEST_DATA) && process.env.WORKPACK_TEST_MOTION !== 'on'
const rendererFile = path.join(__dirname, '../renderer/index.html')
const devURL = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined
function validRendererFrame(url: string) {
  if (!devURL) return url === pathToFileURL(rendererFile).href
  try { return new URL(url).origin === new URL(devURL).origin }
  catch { return false }
}

const EXTERNAL_LINKS: Record<'repo' | 'releases' | 'license', string> = {
  repo: 'https://github.com/Vyenkor/WorkPack',
  releases: 'https://github.com/Vyenkor/WorkPack/releases/latest',
  license: 'https://polyformproject.org/licenses/noncommercial/1.0.0'
}

async function openWithSystem(file: string) {
  const error = await shell.openPath(file)
  if (error) throw new Error(`无法打开：${error}`)
}

function registerIPC(editSessions: EditSessionManager) {
  const enabled = app.isPackaged && process.platform === 'win32' && !process.env.WORKPACK_TEST_DATA
  const updates = new SoftwareUpdates(app.getVersion(), app.getPath('userData'), enabled ? autoUpdater : null, state => {
    if (!window.isDestroyed()) window.webContents.send('workpack:update-state', state)
  })
  let backup: { controller: AbortController; label: string } | undefined
  let inFlight = 0
  // Editor discovery and content checks can outlive opening Settings. They do not write workspace data.
  const passive = new Set<IpcChannel>(['updateState', 'checkForUpdates', 'downloadUpdate', 'saveUpdatePreferences', 'installUpdate',
    'cancelWorkspaceBackup', 'snapshot', 'pendingOutputRecoveries', 'listTemplates', 'detectEditors', 'editorPreference', 'storageLocations', 'previousWorkspace',
    'unavailableStorage', 'checkEventOutputContents', 'checkLibraryOutputContents', 'copyPath', 'confirmUnsavedChanges'])
  function handle<C extends IpcChannel>(channel: C, action: (value: unknown) => IpcValue<C> | Promise<IpcValue<C>>) {
    const exclusive = !passive.has(channel)
    ipcMain.handle(`workpack:${channel}`, async (event, value: unknown): Promise<IpcReply<C>> => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !validRendererFrame(event.senderFrame.url)) throw new Error('请求来源无效')
      if (exclusive && updates.state.phase === 'installing') return { ok: false, error: '正在安装更新，请稍后重试。' }
      if (backup && exclusive) {
        return { ok: false, error: `正在${backup.label}，请稍后重试。` }
      }
      if (inFlight && ['createWorkspaceBackup', 'restoreWorkspaceBackup', 'switchPreviousWorkspace', 'retryOutputRecovery', 'chooseStorageLocation'].includes(channel)) {
        return { ok: false, error: '请等待当前操作完成后再试。' }
      }
      if (exclusive) inFlight++
      try { return { ok: true, value: await action(value) } }
      catch (error) {
        const message = error instanceof z.ZodError ? error.issues.map(i => i.message).join('；') : error instanceof Error ? error.message : '操作失败'
        return { ok: false, error: message }
      } finally { if (exclusive) inFlight-- }
    })
  }
  handle('updateState', () => updates.state)
  handle('saveUpdatePreferences', value => updates.savePreferences(value))
  handle('checkForUpdates', () => { void updates.check() })
  handle('downloadUpdate', () => { void updates.download() })
  handle('installUpdate', value => {
    const restart = z.boolean().parse(value)
    if (backup || inFlight) throw new Error('请等当前操作完成后再更新。')
    if (editSessions.needsRebind || editSessions.history.pendingRecoveries().length ||
        service.db.prepare('SELECT 1 FROM pending_operations LIMIT 1').get()) {
      throw new Error('工作空间还有未完成的恢复操作，请处理后再更新。')
    }
    return updates.install(restart)
  })
  // A second close during the hash check must not shut down the app before NSIS starts.
  let installerLaunched = false
  if (enabled) nativeUpdater.once('before-quit-for-update', () => { installerLaunched = true })
  window.on('close', event => {
    if (updates.state.phase === 'installing' && !installerLaunched) {
      event.preventDefault()
      return
    }
    // Let the renderer check unsaved forms before an optional install on normal exit.
    if (updates.state.phase !== 'ready' || !updates.state.preferences.installOnQuit ||
        window.webContents.isDestroyed() || window.webContents.isCrashed()) return
    event.preventDefault()
    window.webContents.send('workpack:update-quit')
  })
  window.once('ready-to-show', () => { void updates.check(true) })

  const selectFolder = async () => {
    const result = await dialog.showOpenDialog(window, { title: '选择文件夹', properties: ['openDirectory', 'createDirectory'] })
    return result.canceled ? null : result.filePaths[0]
  }
  const selectFiles = async (multiple = true) => {
    const result = await dialog.showOpenDialog(window, { title: '选择需要导入的文件', properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'] })
    return result.canceled ? [] : result.filePaths
  }
  const selectExecutable = async () => {
    const filters = process.platform === 'win32' ? [{ name: '应用程序', extensions: ['exe'] }] : undefined
    const result = await dialog.showOpenDialog(window, { title: '选择编辑器程序', properties: ['openFile'], filters })
    return result.canceled ? null : result.filePaths[0]
  }
  const selectBackupDatabase = async () => {
    const result = await dialog.showOpenDialog(window, {
      title: '选择用于核对版本的 WorkPack 备份',
      properties: ['openFile'],
      filters: [{ name: 'SQLite 数据库备份', extensions: ['sqlite', 'db'] }]
    })
    return result.canceled ? null : result.filePaths[0]
  }
  handle('linearStatus', () => linear.status())
  handle('linearIssues', input => {
    const parsed = issuesInput.safeParse(input)
    if (!parsed.success) throw new Error('请核对本地项目及搜索内容。')
    const source = service.linearProjectSource(parsed.data.projectId)
    return linear.issues(service, { workspaceId: source.workspaceId, externalId: source.project.id }, parsed.data)
  })
  handle('closeLinearIssues', id => linear.closeIssues(z.uuid().parse(id)))
  handle('importLinearIssues', input => {
    const parsed = issueImportSchema.safeParse(input)
    if (!parsed.success) throw new Error('请勾选 1 至 100 个事项，核对名称、经办人及资料截止日期。')
    return service.importLinearIssues(parsed.data.projectId, linear.selectedIssues(service, parsed.data))
  })
  handle('linearImportHistory', input => {
    const { projectId, before } = importHistoryRequest.parse(input)
    return service.linearImportHistory(projectId, before)
  })
  handle('linearIssueSource', id => service.linearIssueSource(stringId.parse(id)))
  handle('previewLinearIssueUpdate', id => linear.previewIssueUpdate(service, stringId.parse(id)))
  handle('discardLinearIssueUpdate', id => linear.discardIssueUpdate(stringId.parse(id)))
  handle('confirmLinearIssueUpdate', input => linear.confirmIssueUpdate(service, input))
  handle('linearProjects', input => linear.projects(input))
  handle('linearCustomers', input => linear.customers(input))
  handle('cancelLinearRead', () => linear.cancel())
  handle('importLinearProject', input => {
    const request = projectImportSchema.safeParse(input)
    if (!request.success) throw new Error('请核对项目名称、客户和负责人，每项最多 100 个字符。')
    return service.importLinearProject(request.data, linear.selectedProject(request.data))
  })
  handle('linearProjectSource', id => service.linearProjectSource(stringId.parse(id)))
  handle('previewLinearProjectUpdate', id => linear.previewProjectUpdate(service, stringId.parse(id)))
  handle('linearUpdateCustomers', input => linear.updateCustomers(service, input))
  handle('discardLinearProjectUpdate', input => linear.discardProjectUpdate(stringId.parse(input)))
  handle('confirmLinearProjectUpdate', input => linear.confirmProjectUpdate(service, input))
  handle('connectLinear', input => linear.connect(input))
  handle('checkLinear', () => linear.check())
  handle('disconnectLinear', () => linear.disconnect())
  handle('snapshot', () => editSessions.snapshot())
  handle('pendingOutputRecoveries', () => editSessions.history.pendingRecoveries())
  handle('retryOutputRecovery', value => workspaceAction('核对产出版本', () => editSessions.history.retryRecovery(stringId.parse(value)))())
  handle('listTemplates', () => service.listTemplates())
  handle('checkEventOutputContents', value => service.checkEventOutputContents(stringId.nullable().parse(value)))
  handle('checkLibraryOutputContents', value => {
    const scope = z.object({ outputIds: z.array(stringId), historyId: stringId.nullable() }).strict()
      .refine(data => !data.historyId || data.outputIds.includes(data.historyId), '展开的产出必须在当前列表中。').parse(value)
    return service.checkLibraryOutputContents(scope)
  })
  handle('copyPath', value => { clipboard.writeText(z.string().min(1).max(32768).refine(text => !text.includes('\0')).parse(value)) })
  // Non-blocking native confirmation for unsaved edits: the renderer stays responsive while the dialog is open.
  // The safe action stays the default, so Escape and closing the dialog both keep the changes.
  handle('confirmUnsavedChanges', async value => {
    const details = z.object({ details: z.array(z.string().trim().min(1).max(200)).min(1).max(8) }).strict().parse(value).details
    const result = await dialog.showMessageBox(window, {
      type: 'warning', title: '有未保存的修改', noLink: true,
      message: '放弃这些修改？放弃后无法恢复。',
      detail: details.map(line => `· ${line}`).join('\n'),
      buttons: ['继续编辑', '放弃修改'], defaultId: 0, cancelId: 0
    })
    return result.response === 1
  })
  handle('openExternalLink', async value => {
    const kind = z.enum(['repo', 'releases', 'license']).parse(value)
    await shell.openExternal(EXTERNAL_LINKS[kind])
  })
  handle('savePendingView', value => service.savePendingView(value))
  handle('saveCustomer', input => service.saveCustomer(input))
  handle('deleteCustomer', name => service.deleteCustomer(name))
  handle('saveProject', input => service.saveProject(input))
  handle('setProjectArchived', input => service.setProjectArchived(input))
  handle('removeRecord', value => editSessions.history.removeRecord(value))
  handle('restoreRecord', value => service.restoreRecord(stringId.parse(value)))
  handle('deleteProject', value => { service.deleteProject(stringId.parse(value)); editSessions?.pruneWatchers() })
  handle('relocateProject', async value => {
    const projectId = stringId.parse(value)
    const folder = await selectFolder()
    if (!folder) return false
    service.relocateProject(projectId, folder)
    await editSessions.rebindProjectWatchers(projectId)
    return true
  })
  handle('openProject', value => openWithSystem(service.projectPath(stringId.parse(value))))
  handle('listRetainedCopies', async value => {
    const id = stringId.parse(value)
    const copies = await listRetainedCopies(service.projectPath(id), service.activeEditSessionIds(id))
    const active = service.activeEditSessionIds(id)
    return copies.filter(copy => !active.has(copy.relative.split('/')[0].toLowerCase()))
  })
  handle('openRetainedCopyFolder', async value => {
    const { projectId, relative } = z.object({ projectId: stringId, relative: z.string().min(1).max(4096) }).strict().parse(value)
    await openWithSystem(retainedCopyFolder(service.projectPath(projectId), service.activeEditSessionIds(projectId), relative))
  })
  handle('deleteLibraryFile', value => service.deleteLibraryFile(stringId.parse(value)))
  handle('importLibraryFile', async value => {
    const id = stringId.parse(value)
    const files = await selectFiles(false)
    if (!files.length) return false
    service.importLibraryFile(id, files)
    return true
  })
  handle('removeTemplateAsset', value => service.removeTemplateAsset(stringId.parse(value)))
  handle('exportTemplates', async value => {
    const ids = z.array(stringId).min(1).parse(value)
    const folder = await selectFolder()
    return folder ? service.exportTemplates(ids, folder) : 0
  })
  handle('updateEvent', value => service.updateEvent(value))
  handle('deleteEvent', value => { service.deleteEvent(stringId.parse(value)); editSessions?.pruneWatchers() })
  handle('saveItem', value => service.saveItem(value))
  handle('deleteItem', value => { service.deleteItem(stringId.parse(value)); editSessions?.pruneWatchers() })
  handle('importDroppedAttachments', value => {
    const { id, paths } = z.object({ id: stringId, paths: z.array(z.string().refine(path.isAbsolute)).min(1) }).parse(value)
    service.importAttachments(id, paths)
    return true
  })
  handle('importAttachments', async value => {
    const id = stringId.parse(value)
    const files = await selectFiles()
    if (!files.length) return false
    service.importAttachments(id, files)
    return true
  })
  handle('openAttachment', async value => {
    const attachmentId = stringId.parse(value)
    const registeredVersion = service.outputVersionForAttachment(attachmentId)
    if (registeredVersion) { await editSessions.openOutputVersionPreview(registeredVersion.id); return }
    const registered = service.outputForAttachment(attachmentId)
    if (registered) { await editSessions.openOutputPreview(registered.id); return }
    await editSessions.openAttachmentPreview(attachmentId)
  })
  handle('openOutput', async value => { await editSessions.openOutputPreview(stringId.parse(value)) })
  handle('importOutput', async value => {
    const { itemId, outputId, source, confirmation } = z.object({
      itemId: stringId, outputId: stringId.nullable(), source: z.string().refine(path.isAbsolute).optional(),
      confirmation: z.object({
        tasks: z.array(z.object({ id: stringId, name: z.string().min(1).max(100) }).strict()),
        displayName: outputDisplayName.optional(),
        details: outputVersionDetails.optional(),
        expectedCurrentVersionId: stringId.optional()
      }).strict()
        .refine(data => Boolean(data.details || data.displayName) || data.tasks.length > 0, '请至少选择一项待办或填写版本信息。')
        .refine(data => new Set(data.tasks.map(task => task.id)).size === data.tasks.length, '待办不能重复。').optional()
    }).parse(value)
    if (outputId && confirmation?.displayName) throw new Error('只能为新增产出填写显示名称。')
    const file = source ?? (await selectFiles(false))[0]
    return file ? editSessions.history.importFile(itemId, outputId, file, confirmation) : false
  })
  handle('restoreOutputVersion', value => editSessions.history.restore(stringId.parse(value)))
  handle('openOutputVersion', async value => { await editSessions.openOutputVersionPreview(stringId.parse(value)) })
  const chooseOutputFile = (title: string) => async (defaultPath: string) => {
    const extension = path.extname(defaultPath).slice(1)
    const result = await dialog.showSaveDialog(window, {
      title, defaultPath,
      filters: extension ? [{ name: `${extension.toUpperCase()} 文件`, extensions: [extension] }] : undefined
    })
    return result.canceled ? undefined : result.filePath
  }
  handle('exportOutputBatch', async value => {
    const input = z.object({
      mode: z.enum(['current', 'final']),
      items: z.array(z.object({ outputId: stringId, versionId: stringId.nullable() }).strict()).min(1)
    }).strict().refine(data => new Set(data.items.map(item => item.outputId)).size === data.items.length, '产出文件不能重复。').parse(value)
    const folder = await selectFolder()
    return folder ? editSessions.history.exportBatch(input, folder) : null
  })
  handle('exportOutputVersion', value => editSessions.history.exportVersion(stringId.parse(value), chooseOutputFile('导出此版本')))
  handle('setOutputFinal', value => editSessions.history.setFinal(z.object({
    outputId: stringId, versionId: stringId.nullable(), expectedFinalId: stringId.nullable()
  }).strict().parse(value)))
  handle('exportOutputFinal', value => {
    const { outputId, versionId } = z.object({ outputId: stringId, versionId: stringId }).strict().parse(value)
    return editSessions.history.exportFinal(outputId, versionId, chooseOutputFile('导出最终版'))
  })
  handle('relocateAttachment', async value => {
    const id = stringId.parse(value)
    const files = await selectFiles(false)
    if (!files.length) return false
    service.relocateAttachment(id, files[0])
    return true
  })
  handle('relocateOutputVersion', async value => {
    const versionId = stringId.parse(value)
    const files = await selectFiles(false)
    if (!files.length) return false
    service.relocateOutputVersion(versionId, files[0])
    return true
  })
  handle('removeAttachment', value => editSessions.deleteAttachment(stringId.parse(value)))
  handle('saveLibraryCategory', value => service.saveLibraryCategory(value))
  handle('deleteLibraryCategory', value => service.deleteLibraryCategory(stringId.parse(value)))
  handle('saveLibraryFile', value => service.saveLibraryFile(value))
  handle('createLibraryEvent', value => service.createLibraryEvent(value))
  handle('saveDocumentTask', value => service.saveDocumentTask(value))
  handle('setDocumentTaskDone', value => service.setDocumentTaskDone(value))
  handle('deleteDocumentTask', value => service.deleteDocumentTask(stringId.parse(value)))
  function workspaceAction<T>(label: string, action: (report: (value: WorkspaceBackupProgress) => void) => Promise<T>) {
    return async () => {
      const controller = new AbortController()
      backup = { controller, label }
      try {
        let lastUpdate = 0, lastPhase = ''
        return await action(progress => {
          checkWorkspaceCancellation()
          if (progress.phase !== lastPhase || Date.now() - lastUpdate >= 120) {
            lastUpdate = Date.now()
            lastPhase = progress.phase
            window.webContents.send('workpack:backup-progress', progress)
          }
        })
      } finally { backup = undefined }
    }
  }
  function checkWorkspaceCancellation() {
    if (backup && (backup.controller.signal.aborted || window.isDestroyed())) {
      throw new Error(backup.label === '创建备份' ? '已取消备份。' : '已取消恢复。')
    }
  }
  window.on('focus', () => {
    if (backup || updates.state.phase === 'installing') return
    if (editSessions.needsRebind) {
      if (inFlight) return
      void workspaceAction('恢复工作空间', () => editSessions.rebindService(service))()
        .catch(error => console.warn('工作空间恢复重试失败', error))
    } else {
      void editSessions.probeAll().catch(error => console.warn('草稿状态刷新失败', error))
    }
  })
  async function syncStorageService() {
    service = storage.service
    try { await editSessions.rebindService(service) }
    catch (error) {
      // The storage transaction has finished. Let the renderer switch to the actual workspace.
      if (!editSessions.needsRebind) throw error
      console.warn('工作空间状态刷新失败', error)
      await dialog.showMessageBox(window, {
        type: 'warning', title: 'WorkPack', message: '草稿或产出版本状态尚未刷新',
        detail: '请切换到其他窗口再返回 WorkPack，应用会自动重试。'
      })
    }
  }
  async function activateWorkspace(restored?: StorageLocations) {
    try { storage.activateWorkspace(restored) }
    finally { await syncStorageService() }
  }
  handle('previousWorkspace', () => storage.previousWorkspace())
  handle('cancelWorkspaceBackup', () => { backup?.controller.abort() })
  handle('createWorkspaceBackup', workspaceAction('创建备份', async report => {
    const choice = await dialog.showOpenDialog(window, {
      title: '选择备份存放位置', buttonLabel: '在此创建备份', properties: ['openDirectory', 'createDirectory']
    })
    if (choice.canceled || !choice.filePaths[0]) return null
    return editSessions.history.backupWorkspace(choice.filePaths[0], report, checkWorkspaceCancellation)
  }))
  handle('restoreWorkspaceBackup', workspaceAction('恢复备份', async report => {
    const source = await dialog.showOpenDialog(window, {
      title: '选择包含 workpack-backup.json 的备份文件夹', buttonLabel: '选择备份', properties: ['openDirectory']
    })
    const folder = source.filePaths[0]
    if (source.canceled || !folder) return false
    const index = await readBackupIndex(folder)
    const destination = await dialog.showOpenDialog(window, {
      title: '选择恢复副本的存放位置', buttonLabel: '在此创建副本', properties: ['openDirectory', 'createDirectory']
    })
    const parent = destination.filePaths[0]
    if (destination.canceled || !parent) return false
    const confirm = await dialog.showMessageBox(window, {
      title: '恢复工作空间', type: 'question', noLink: true, buttons: ['取消', '恢复并切换'], defaultId: 0, cancelId: 0,
      message: `恢复 ${new Date(index.createdAt).toLocaleString('zh-CN')} 的备份并切换工作空间？`,
      detail: `备份含 ${index.projects.length} 个项目。请确认来源可信。\n${folder}\n\n将在以下位置新建副本，保留当前数据和原备份。关闭外部编辑器后再继续。\n${parent}`
    })
    if (confirm.response !== 1) return false
    const restored = await editSessions.history.restoreWorkspace(folder, parent, report, index)
    try { await activateWorkspace(restored) }
    catch (error) {
      throw new Error(`已创建恢复副本，但切换失败。\n${restored.workspace}\n${error instanceof Error ? error.message : ''}`, { cause: error })
    }
    return true
  }))
  handle('switchPreviousWorkspace', workspaceAction('切换工作空间', async () => {
    const target = storage.previousWorkspace()
    if (!target) throw new Error('没有可切换的工作空间。')
    const confirm = await dialog.showMessageBox(window, {
      title: '切换工作空间', type: 'question', noLink: true, buttons: ['取消', '切换'], defaultId: 0, cancelId: 0,
      message: '切换到上一个工作空间？', detail: `两个工作空间的文件分别保留。请先关闭外部编辑器。\n${target}`
    })
    if (confirm.response !== 1) return false
    await activateWorkspace()
    return true
  }))
  handle('storageLocations', () => ({ ...storage.locations }))
  handle('unavailableStorage', () => storage.unavailable())
  handle('chooseStorageLocation', async value => {
    const kind = z.enum(['project', 'template', 'workspace']).parse(value) as StorageKind
    return workspaceAction('更改存储位置', async () => {
      const folder = await selectFolder()
      if (!folder) return null
      try { return await storage.change(kind, folder) }
      finally { await syncStorageService() }
    })()
  })
  handle('detectEditors', () => editorDetector.detect(service.editorPreference()))
  handle('editorPreference', () => service.editorPreference())
  handle('saveEditorPreference', value => service.saveEditorPreference(value))
  handle('chooseCustomEditor', () => selectExecutable())
  handle('openEditorFolder', async value => {
    const editorId = z.string().trim().min(1).max(64).parse(value)
    const executablePath = await editorDetector.resolveExecutablePath(editorId, service.editorPreference())
    await openWithSystem(path.dirname(executablePath))
  })
  handle('startTemplateEdit', value => editSessions.startTemplateEdit(templateEditInput.parse(value)))
  handle('startAttachmentEdit', value => editSessions.startAttachmentEdit(z.object({
    attachmentId: stringId,
    editorId: z.string().trim().max(64).optional()
  }).parse(value)))
  handle('startOutputEdit', value => editSessions.startOutputEdit(z.object({
    outputId: stringId,
    versionId: stringId.optional(),
    editorId: z.string().trim().max(64).optional()
  }).parse(value)))
  handle('reopenEditSession', value => editSessions.reopen(z.object({
    sessionId: stringId,
    editorId: z.string().trim().max(64).optional()
  }).parse(value)))
  handle('openEditSessionFolder', value => openWithSystem(service.editSessionFolder(stringId.parse(value))))
  handle('refreshEditSession', value => editSessions.probe(stringId.parse(value)))
  handle('commitEditSession', value => editSessions.commit(z.object({
    sessionId: stringId,
    selectedFile: z.string().trim().max(1024).optional(),
    targetName: z.string().trim().max(255).optional(),
    completePrepTask: z.boolean().optional()
  }).parse(value)).catch(error => {
    if (error instanceof DraftSaveCancelled) return false
    throw error
  }))
  handle('discardEditSession', value => editSessions.discard(stringId.parse(value)))
  handle('resolveOutputVersion', value => service.resolveOutputVersion(value))
  handle('deleteOutputVersion', value => editSessions.deleteOutputVersion(z.object({
    outputId: stringId,
    versionId: stringId.optional()
  }).parse(value)))
  handle('renameOutput', value => service.renameOutput(value))
  handle('updateOutputVersionLabel', value => service.updateOutputVersionLabel(value))
  handle('reconcileOutputHistoryFromBackup', async () => {
    const backup = await selectBackupDatabase()
    return backup ? service.reconcileOutputHistoryFromBackup(backup) : null
  })
}

/** Ask before replacing a configured workspace whose database is missing. Returns null when the user quits. */
function openStorage(): StorageManager | null {
  const system = app.getPath('userData')
  // StorageManager may create the default project directory on first launch.
  const projects = process.env.WORKPACK_TEST_DATA
    ? path.join(system, 'projects')
    : path.join(app.getPath('documents'), 'WorkPack', '项目')
  let recovery: WorkspaceRecovery | undefined
  for (;;) {
    try { return new StorageManager(system, projects, recovery) }
    catch (error) {
      if (!(error instanceof WorkspaceMissingError)) throw error
      const choice = dialog.showMessageBoxSync({
        type: 'warning', title: 'WorkPack', noLink: true, defaultId: 0, cancelId: 2,
        buttons: ['重新选择文件夹…', '在原位置新建空工作空间', '退出'],
        message: error.message,
        detail: '工作空间文件夹可能被移动、改名，或所在磁盘没有连接。请选择包含 workpack-v3.sqlite 的文件夹；新建空工作空间不会改动原有数据。'
      })
      if (choice === 2) return null
      if (choice === 1) { recovery = { create: true }; continue }
      const selected = dialog.showOpenDialogSync({ title: '选择包含 workpack-v3.sqlite 的文件夹', properties: ['openDirectory'] })
      recovery = selected?.[0] ? { locate: selected[0] } : undefined
    }
  }
}

const hasInstanceLock = app.requestSingleInstanceLock()
if (!hasInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  })
  app.whenReady().then(async () => {
    const opened = openStorage()
    if (!opened) { app.quit(); return }
    storage = opened
    service = storage.service
    editorDetector = new EditorDetector({ openWithSystem })
    editSessions = new EditSessionManager(service, editorDetector, session => {
      if (window && !window.isDestroyed()) window.webContents.send('workpack:edit-session-updated', session)
    }, {
      git: app.isPackaged ? new ManagedGit(path.join(process.resourcesPath, 'mingit', 'cmd', 'git.exe')) : undefined,
      confirmCurrent: async version => {
        if (!window || window.isDestroyed()) return false
        const result = await dialog.showMessageBox(window, {
          type: 'question', title: '确认保存草稿',
          message: `当前版本是 V${version}，要将这份草稿保存为新版本吗？`,
          detail: `这份草稿可能缺少 V${version} 中的改动。保存后，草稿将成为当前版，V${version} 会保留在历史中。`,
          buttons: ['取消', '保存为新版本'], defaultId: 0, cancelId: 0
        })
        return result.response === 1
      }
    })
    await editSessions.history.recover()
    // Electron 45 crashes in the Linux headless backend when asked to create native title bar controls.
    const headlessLinux = process.platform === 'linux' && app.commandLine.getSwitchValue('ozone-platform') === 'headless'
    window = new BrowserWindow({
      title: 'WorkPack', width: 1440, height: 960, minWidth: MIN_WINDOW_WIDTH, minHeight: MIN_WINDOW_HEIGHT,
      icon: path.join(__dirname, '../renderer/icon.png'),
      backgroundColor: '#ededee', show: false,
      roundedCorners: true,
      titleBarStyle: 'hidden',
      ...(process.platform !== 'darwin' && !headlessLinux ? {
        titleBarOverlay: {
          color: '#ededee',
          symbolColor: '#222225',
          height: 44
        }
      } : {}),
      webPreferences: { preload: path.join(__dirname, '../preload/index.js'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, additionalArguments: testMotionOff ? ['--workpack-motion=off'] : [] }
    })
    window.removeMenu()
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    window.webContents.session.setPermissionCheckHandler(() => false)
    linear = new LinearConnection(app.getPath('userData'), new LinearReader((url, init) => net.fetch(url, init)), async identity => {
      const result = await dialog.showMessageBox(window, {
        type: 'question', title: '连接 Linear', message: '连接这个 Linear 工作空间？',
        detail: `工作空间\u3000${identity.workspace}\n账号\u3000${identity.account}\n\nWorkPack 仅读取你选择的数据。`,
        buttons: ['取消', '连接'], defaultId: 0, cancelId: 0
      })
      return result.response === 1
    }, process.platform === 'win32' ? safeStorage : undefined)
    registerIPC(editSessions)
    editSessions.restoreWatchers()
    window.once('ready-to-show', () => window.show())
    if (devURL) window.loadURL(devURL)
    else window.loadFile(rendererFile)
  }).catch(error => { dialog.showErrorBox('WorkPack 启动失败', String(error)); app.quit() })
}
app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => {
  linear?.close()
  editSessions?.close()
  service?.close()
})
