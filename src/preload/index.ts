import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { EditSession, WorkPackAPI, WorkspaceBackupProgress } from '../shared/model'
import type { IpcArgs, IpcChannel, IpcReply, IpcValue } from '../shared/ipc'
import type { UpdateState } from '../shared/software-update'

async function call<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcValue<C>> {
  const result: IpcReply<C> = await ipcRenderer.invoke(`workpack:${channel}`, ...args)
  if (!result.ok) throw new Error(result.error)
  return result.value
}
const api: WorkPackAPI = {
  updateState: () => call('updateState'),
  saveUpdatePreferences: value => call('saveUpdatePreferences', value),
  checkForUpdates: () => call('checkForUpdates'),
  downloadUpdate: () => call('downloadUpdate'),
  installUpdate: restart => call('installUpdate', restart),
  onUpdateState: listener => {
    const handler = (_event: IpcRendererEvent, state: UpdateState) => listener(state)
    ipcRenderer.on('workpack:update-state', handler)
    return () => ipcRenderer.removeListener('workpack:update-state', handler)
  },
  onUpdateQuit: listener => {
    const handler = () => listener()
    ipcRenderer.on('workpack:update-quit', handler)
    return () => ipcRenderer.removeListener('workpack:update-quit', handler)
  },
  linearStatus: () => call('linearStatus'),
  linearIssues: input => call('linearIssues', input),
  importLinearIssues: input => call('importLinearIssues', input),
  closeLinearIssues: previewId => call('closeLinearIssues', previewId),
  linearImportHistory: input => call('linearImportHistory', input),
  linearIssueSource: id => call('linearIssueSource', id),
  previewLinearIssueUpdate: id => call('previewLinearIssueUpdate', id),
  discardLinearIssueUpdate: ticket => call('discardLinearIssueUpdate', ticket),
  confirmLinearIssueUpdate: input => call('confirmLinearIssueUpdate', input),
  linearProjects: input => call('linearProjects', input),
  linearCustomers: input => call('linearCustomers', input),
  cancelLinearRead: () => call('cancelLinearRead'),
  importLinearProject: input => call('importLinearProject', input),
  linearProjectSource: id => call('linearProjectSource', id),
  previewLinearProjectUpdate: id => call('previewLinearProjectUpdate', id),
  linearUpdateCustomers: input => call('linearUpdateCustomers', input),
  discardLinearProjectUpdate: ticket => call('discardLinearProjectUpdate', ticket),
  confirmLinearProjectUpdate: input => call('confirmLinearProjectUpdate', input),
  connectLinear: input => call('connectLinear', input),
  checkLinear: () => call('checkLinear'),
  disconnectLinear: () => call('disconnectLinear'),
  snapshot: () => call('snapshot'),
  pendingOutputRecoveries: () => call('pendingOutputRecoveries'),
  retryOutputRecovery: id => call('retryOutputRecovery', id),
  listTemplates: () => call('listTemplates'),
  checkEventOutputContents: eventId => call('checkEventOutputContents', eventId),
  checkLibraryOutputContents: scope => call('checkLibraryOutputContents', scope),
  copyPath: value => call('copyPath', value),
  openExternalLink: kind => call('openExternalLink', kind),
  confirmUnsavedChanges: input => call('confirmUnsavedChanges', input),
  savePendingView: input => call('savePendingView', input),
  saveCustomer: input => call('saveCustomer', input),
  deleteCustomer: name => call('deleteCustomer', name),
  saveProject: input => call('saveProject', input),
  setProjectArchived: input => call('setProjectArchived', input),
  removeRecord: target => call('removeRecord', target),
  restoreRecord: id => call('restoreRecord', id),
  deleteProject: id => call('deleteProject', id),
  relocateProject: id => call('relocateProject', id),
  listRetainedCopies: id => call('listRetainedCopies', id),
  openRetainedCopyFolder: input => call('openRetainedCopyFolder', input),
  openProject: id => call('openProject', id),
  deleteLibraryFile: id => call('deleteLibraryFile', id),
  importLibraryFile: id => call('importLibraryFile', id),
  removeTemplateAsset: id => call('removeTemplateAsset', id),
  exportTemplates: ids => call('exportTemplates', ids),
  updateEvent: input => call('updateEvent', input),
  deleteEvent: id => call('deleteEvent', id),
  saveItem: input => call('saveItem', input),
  deleteItem: id => call('deleteItem', id),
  importAttachments: async (id, files) => {
    if (files === undefined) return call('importAttachments', id)
    const paths = Array.from(files, file => webUtils.getPathForFile(file))
    if (!paths.length || paths.some(file => !file)) throw new Error('请拖入本机文件，或点击「添加附件」选择文件。')
    return call('importDroppedAttachments', { id, paths })
  },
  openAttachment: id => call('openAttachment', id),
  openOutput: id => call('openOutput', id),
  openOutputVersion: id => call('openOutputVersion', id),
  exportOutputBatch: input => call('exportOutputBatch', input),
  exportOutputVersion: id => call('exportOutputVersion', id),
  setOutputFinal: input => call('setOutputFinal', input),
  exportOutputFinal: input => call('exportOutputFinal', input),
  importOutput: async (itemId, outputId, file, confirmation) => {
    const source = file === undefined ? undefined : webUtils.getPathForFile(file)
    if (source === '') throw new Error('请拖入本机文件，或点击「添加产出文件」选择文件。')
    return call('importOutput', { itemId, outputId, source, confirmation })
  },
  restoreOutputVersion: id => call('restoreOutputVersion', id),
  relocateAttachment: id => call('relocateAttachment', id),
  relocateOutputVersion: id => call('relocateOutputVersion', id),
  removeAttachment: id => call('removeAttachment', id),
  saveLibraryCategory: input => call('saveLibraryCategory', input),
  deleteLibraryCategory: id => call('deleteLibraryCategory', id),
  saveLibraryFile: input => call('saveLibraryFile', input),
  createLibraryEvent: input => call('createLibraryEvent', input),
  saveDocumentTask: input => call('saveDocumentTask', input),
  setDocumentTaskDone: input => call('setDocumentTaskDone', input),
  deleteDocumentTask: id => call('deleteDocumentTask', id),
  createWorkspaceBackup: () => call('createWorkspaceBackup'),
  restoreWorkspaceBackup: () => call('restoreWorkspaceBackup'),
  previousWorkspace: () => call('previousWorkspace'),
  switchPreviousWorkspace: () => call('switchPreviousWorkspace'),
  cancelWorkspaceBackup: () => call('cancelWorkspaceBackup'),
  onWorkspaceBackupProgress: listener => {
    const handler = (_event: IpcRendererEvent, progress: WorkspaceBackupProgress) => listener(progress)
    ipcRenderer.on('workpack:backup-progress', handler)
    return () => ipcRenderer.removeListener('workpack:backup-progress', handler)
  },
  storageLocations: () => call('storageLocations'),
  unavailableStorage: () => call('unavailableStorage'),
  chooseStorageLocation: kind => call('chooseStorageLocation', kind),
  detectEditors: () => call('detectEditors'),
  editorPreference: () => call('editorPreference'),
  saveEditorPreference: input => call('saveEditorPreference', input),
  chooseCustomEditor: () => call('chooseCustomEditor'),
  openEditorFolder: editorId => call('openEditorFolder', editorId),
  startTemplateEdit: input => call('startTemplateEdit', input),
  startAttachmentEdit: input => call('startAttachmentEdit', input),
  startOutputEdit: input => call('startOutputEdit', input),
  reopenEditSession: input => call('reopenEditSession', input),
  openEditSessionFolder: sessionId => call('openEditSessionFolder', sessionId),
  refreshEditSession: sessionId => call('refreshEditSession', sessionId),
  commitEditSession: input => call('commitEditSession', input),
  discardEditSession: sessionId => call('discardEditSession', sessionId),
  resolveOutputVersion: input => call('resolveOutputVersion', input),
  deleteOutputVersion: input => call('deleteOutputVersion', input),
  renameOutput: input => call('renameOutput', input),
  updateOutputVersionLabel: input => call('updateOutputVersionLabel', input),
  reconcileOutputHistoryFromBackup: () => call('reconcileOutputHistoryFromBackup'),
  onEditSessionChanged: listener => {
    const handler = (_event: IpcRendererEvent, session: EditSession) => listener(session)
    ipcRenderer.on('workpack:edit-session-updated', handler)
    return () => ipcRenderer.removeListener('workpack:edit-session-updated', handler)
  }
}
contextBridge.exposeInMainWorld('workpack', Object.freeze(api))
if (process.argv.includes('--workpack-motion=off')) {
  // The lock keeps the settings preference from re-enabling motion in tests.
  const disableMotion = () => { Object.assign(document.documentElement.dataset, { motion: 'off', motionLock: '' }) }
  // The parser can replace an early root element on reload, so set it again once the document is ready.
  if (document.documentElement) disableMotion()
  window.addEventListener('DOMContentLoaded', disableMotion, { once: true })
}
