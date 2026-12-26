import type { UpdatePreferences, UpdateState } from './software-update'
import { normalizeSearchText, searchTerms } from './search-text'
import { globalSearchResults } from './global-search'
import type { ApplyProjectUpdate, LinearProjectField, LinearProjectPreview, LinearCustomer, LinearCustomersInput, LinearPage, LinearProject, LinearProjectDetails, LinearProjectImport, LinearProjectLink, LinearProjectsInput, LinearStatus } from './linear'

export interface Asset { id: string; name: string; path: string; exists: boolean }
export type WorkspaceBackupProgress = { phase: 'collect' | 'copy' | 'history' | 'check'; done: number; total: number }
export interface WorkspaceBackupResult {
  folder: string
  projects: number
  files: number
  bytes: number
  createdAt: string
}
export interface Template { id: string; name: string; purpose: string; categoryId: string | null; assets: Asset[] }
export interface LibraryCategory { id: string; name: string }
export interface DocumentTask { completedAt?: string; id: string; itemId: string; name: string; done: boolean; position: number }
export interface DocumentTaskDoneResult {
  id: string; itemId: string; eventId: string; projectId: string; position: number
  done: boolean; completedAt?: string; folder: string; folderExists: boolean
  attachments: Array<{ id: string; path: string; exists: boolean }>
}
export interface Attachment extends Asset { itemId: string; createdAt: string }
export interface Item { id: string; eventId: string; name: string; note: string; attachments: Attachment[]; tasks: DocumentTask[]; templateId: string | null }
export interface BusinessEvent { linear?: import('./linear-issues').LinearIssueLink; urgency?: EventUrgency; deadline?: string; createdAt?: string; id: string; projectId: string; templateId: string; templateIds: string[]; name: string; date: string; owner: string; items: Item[] }
export interface Project { archivedAt?: string; linear?: LinearProjectLink; urgency?: Urgency; plannedStart?: string; targetDate?: string; createdAt?: string; id: string; name: string; customer: string; contact: string; owner: string; note: string; folder: string; folderExists: boolean; events: BusinessEvent[] }
export type EditorKind = 'system' | 'word' | 'wps' | 'onlyoffice' | 'libreoffice' | 'custom'
export interface DetectedEditor { id: string; kind: EditorKind; name: string; executablePath: string | null; available: boolean; source: 'system' | 'registry' | 'path' | 'custom' }
export interface EditorPreference { preferredEditorId: string; customEditorPath: string }
export type ExternalLinkKind = 'repo' | 'releases' | 'license'
export type EditSourceKind = 'template' | 'attachment' | 'output'
export interface RetainedCopy { relative: string; name: string; bytes: number; modifiedAt: number }
export interface EditSession {
  id: string; projectId: string; eventId: string; itemId: string
  sourceKind: EditSourceKind; sourceId: string; outputId: string | null
  fileName: string; draftPath: string; draftFullPath: string; editorId: string
  initialSha256: string; currentSha256: string; modified: boolean; locked: boolean; fileExists: boolean
  extraFiles: string[]
  createdAt: string; updatedAt: string
}
export type OutputVersionStatus = 'confirmed' | 'unverified' | 'missing' | 'deleted'
export interface LibraryContentScope { outputIds: string[]; historyId: string | null }
export interface OutputVersionDetails { note: string; operator: string }
export interface OutputVersion {
  restoredFrom?: number
  details?: OutputVersionDetails
  archived?: boolean
  gitCommit?: string
  archiveMissing?: boolean
  originalName?: string
  id: string; outputId: string; version: number; label?: string; attachmentId: string | null
  fileName: string; path: string; sha256: string; exists: boolean; contentMismatch: boolean; status: OutputVersionStatus; reversible: boolean; createdAt: string
}
export interface ProjectOutput {
  finalVersionId?: string | null
  id: string; projectId: string; eventId: string; itemId: string; attachmentId: string | null
  name: string; fileName: string; path: string; sha256: string; currentVersion: number; exists: boolean; contentMismatch: boolean
  versions: OutputVersion[]; pendingVersions: number[]
  createdAt: string; updatedAt: string
}
export type OutputBatchMode = 'current' | 'final'
export interface OutputBatchItem { outputId: string; versionId: string | null }
export interface OutputBatchInput { mode: OutputBatchMode; items: OutputBatchItem[] }
export interface OutputBatchResult { outputId: string; name: string; fileName?: string; error?: string }
export interface SetOutputFinalInput { outputId: string; versionId: string | null; expectedFinalId: string | null }
export function finalVersion(output: ProjectOutput) {
  return output.finalVersionId ? output.versions.find(v => v.id === output.finalVersionId) : undefined
}
export function formatOutputVersion(version: number, label?: string | null): string {
  const custom = label?.trim()
  return custom || `Version ${version}`
}
export type ResolveOutputVersionInput =
  | { action: 'confirm'; versionId: string }
  | { action: 'unlink'; versionId: string }
  | { action: 'assign'; outputId: string; version: number; attachmentId: string }
  | { action: 'dismiss'; outputId: string; version: number }

export type DeleteOutputVersionInput = {
  outputId: string
  versionId?: string
}
export interface BackupReconcileResult { confirmed: number; revoked: number; mismatched: number; remainingPending: number; protectedFinals?: number }
export interface StartTemplateEditInput { itemId?: string; eventId?: string; templateId?: string; assetId?: string; editorId?: string; fileName?: string }
export interface StartAttachmentEditInput { attachmentId: string; editorId?: string }
export interface StartOutputEditInput { outputId: string; versionId?: string; editorId?: string }
export interface ReopenEditSessionInput { sessionId: string; editorId?: string }
export interface CommitEditSessionInput { sessionId: string; selectedFile?: string; targetName?: string; completePrepTask?: boolean }
export interface OutputUploadConfirmation {
  details?: OutputVersionDetails
  displayName?: string
  tasks: { id: string; name: string }[]
  expectedCurrentVersionId?: string
}
export type RemovalKind = 'project' | 'event' | 'item' | 'output'
export const removalLabels: Record<RemovalKind, string> = { project: '项目', event: '事项', item: '文件项', output: '产出' }
export type RemovalTarget =
  | { kind: Exclude<RemovalKind, 'output'>; targetId: string }
  | { kind: 'output'; targetId: string; expectedVersionId: string | null }
export interface RemovedRecord {
  linear?: { workspaceId: string; externalId: string }
  kind: RemovalKind; targetId: string; itemId: string | null; itemName: string | null
  currentVersion: number | null; fileName: string | null
  id: string; name: string; projectId: string; projectName: string; eventId: string | null; eventName: string | null
  templateId: string | null; projectFolder: string; customer: string; eventDate: string | null
  removedAt: string; blockedBy: 'project' | 'event' | 'item' | null
}
export function removalContextText(record: RemovedRecord) {
  if (record.kind === 'project') return [record.customer, record.projectFolder].filter(Boolean).join(' · ')
  return [record.projectName, record.kind === 'event' ? '' : record.eventName, record.eventDate,
    record.kind === 'output' ? record.itemName : '', record.currentVersion ? `V${record.currentVersion}` : '', record.fileName
  ].filter(Boolean).join(' · ')
}
export type OutputRecoveryProject = Pick<Project, 'id' | 'name' | 'folder'>
export interface CustomerProfile { name: string; contact: string; note: string }
export interface CustomerInput extends CustomerProfile { previousName?: string; projectIds?: string[] }
export interface Snapshot { customers?: CustomerProfile[]; outputRecovery?: OutputRecoveryProject[]; removed?: RemovedRecord[]; projects: Project[]; templates: Template[]; categories: LibraryCategory[]; pendingView: PendingViewState; editSessions: EditSession[]; outputs: ProjectOutput[] }
export interface StorageLocations { project: string; template: string; workspace: string }
export interface StorageChangeResult { locations: StorageLocations; unavailable: (keyof StorageLocations)[]; warning?: string }
export interface ProjectInput { urgency?: Urgency; plannedStart?: string; targetDate?: string; id?: string; name: string; customer: string; contact: string; owner: string; note: string }
export interface EventInput { urgency?: EventUrgency; deadline?: string; projectId: string; templateIds?: string[]; name: string; date?: string; owner?: string }
export interface EventUpdateInput { urgency?: EventUrgency; deadline?: string; id: string; projectId: string; name: string; date: string; owner: string; addTemplateIds?: string[] }
export interface ItemInput { id?: string; eventId: string; name: string; note: string }

/** Renderer-side list of concrete unsaved edits; the main process renders the native confirmation. */
export interface UnsavedChangesPrompt { details: string[] }

export interface WorkPackAPI {
  updateState(): Promise<UpdateState>
  saveUpdatePreferences(value: UpdatePreferences): Promise<void>
  checkForUpdates(): Promise<void>
  downloadUpdate(): Promise<void>
  installUpdate(restart: boolean): Promise<void>
  onUpdateState(listener: (state: UpdateState) => void): () => void
  onUpdateQuit(listener: () => void): () => void
  linearStatus(): Promise<LinearStatus>
  linearIssues(input: import('./linear-issues').LinearIssuesInput): Promise<import('./linear-issues').LinearIssuePage>
  importLinearIssues(input: import('./linear-issues').LinearIssueImport): Promise<import('./linear-issues').LinearIssueResult[]>
  closeLinearIssues(previewId: string): Promise<void>
  linearImportHistory(input: { projectId: string; before: number | null }): Promise<import('./linear-issues').LinearImportPage>
  linearIssueSource(id: string): Promise<import('./linear-issues').LinearIssueDetails>
  previewLinearIssueUpdate(id: string): Promise<import('./linear-issues').LinearIssuePreview>
  discardLinearIssueUpdate(ticket: string): Promise<void>
  confirmLinearIssueUpdate(input: import('./linear-issues').ApplyIssueUpdate): Promise<{
    updated: import('./linear-issues').LinearIssueField[]; kept: import('./linear-issues').LinearIssueField[]
  }>
  linearProjects(input: LinearProjectsInput): Promise<LinearPage<LinearProject>>
  linearCustomers(input: LinearCustomersInput): Promise<LinearPage<LinearCustomer>>
  cancelLinearRead(): Promise<void>
  importLinearProject(input: LinearProjectImport): Promise<string>
  linearProjectSource(id: string): Promise<LinearProjectDetails>
  previewLinearProjectUpdate(id: string): Promise<LinearProjectPreview>
  linearUpdateCustomers(input: { ticket: string; after: string | null }): Promise<LinearPage<LinearCustomer>>
  discardLinearProjectUpdate(ticket: string): Promise<void>
  confirmLinearProjectUpdate(input: ApplyProjectUpdate): Promise<{ updated: LinearProjectField[]; kept: LinearProjectField[] }>
  connectLinear(input: { key: string; remember: boolean }): Promise<LinearStatus>
  checkLinear(): Promise<LinearStatus>
  disconnectLinear(): Promise<LinearStatus>
  snapshot(): Promise<Snapshot>
  pendingOutputRecoveries(): Promise<OutputRecoveryProject[]>
  retryOutputRecovery(projectId: string): Promise<boolean>
  listTemplates(): Promise<Template[]>
  checkEventOutputContents(eventId: string | null): Promise<ProjectOutput[]>
  checkLibraryOutputContents(scope: LibraryContentScope): Promise<ProjectOutput[]>
  copyPath(value: string): Promise<void>
  openExternalLink(kind: ExternalLinkKind): Promise<void>
  confirmUnsavedChanges(input: UnsavedChangesPrompt): Promise<boolean>
  savePendingView(input: PendingViewState): Promise<PendingViewState>
  saveCustomer(input: CustomerInput): Promise<string>
  deleteCustomer(name: string): Promise<void>
  saveProject(input: ProjectInput): Promise<string>
  setProjectArchived(input: { projectId: string; archived: boolean }): Promise<void>
  removeRecord(input: RemovalTarget): Promise<void>
  restoreRecord(removalId: string): Promise<void>
  deleteProject(id: string): Promise<void>
  relocateProject(id: string): Promise<boolean>
  listRetainedCopies(projectId: string): Promise<RetainedCopy[]>
  openRetainedCopyFolder(input: { projectId: string; relative: string }): Promise<void>
  openProject(id: string): Promise<void>
  deleteLibraryFile(id: string): Promise<void>
  importLibraryFile(id: string): Promise<boolean>
  removeTemplateAsset(id: string): Promise<void>
  exportTemplates(ids: string[]): Promise<number>
  updateEvent(input: EventUpdateInput): Promise<void>
  deleteEvent(id: string): Promise<void>
  saveItem(input: ItemInput): Promise<void>
  deleteItem(id: string): Promise<void>
  importAttachments(id: string, files?: File[]): Promise<boolean>
  importOutput(itemId: string, outputId: string | null, file?: File, confirmation?: OutputUploadConfirmation): Promise<number | false>
  openAttachment(id: string): Promise<void>
  openOutput(id: string): Promise<void>
  openOutputVersion(id: string): Promise<void>
  exportOutputBatch(input: OutputBatchInput): Promise<OutputBatchResult[] | null>
  exportOutputVersion(id: string): Promise<boolean>
  setOutputFinal(input: SetOutputFinalInput): Promise<void>
  exportOutputFinal(input: { outputId: string; versionId: string }): Promise<boolean>
  restoreOutputVersion(id: string): Promise<number>
  relocateAttachment(id: string): Promise<boolean>
  relocateOutputVersion(id: string): Promise<boolean>
  removeAttachment(id: string): Promise<void>
  saveLibraryCategory(input: { id?: string; name: string }): Promise<void>
  deleteLibraryCategory(id: string): Promise<void>
  saveLibraryFile(input: { id?: string; name: string; purpose: string; categoryId?: string | null }): Promise<void>
  createLibraryEvent(input: EventInput): Promise<string>
  saveDocumentTask(input: { id?: string; itemId: string; name: string }): Promise<void>
  setDocumentTaskDone(input: { id: string; done: boolean }): Promise<DocumentTaskDoneResult>
  deleteDocumentTask(id: string): Promise<void>
  createWorkspaceBackup(): Promise<WorkspaceBackupResult | null>
  restoreWorkspaceBackup(): Promise<boolean>
  previousWorkspace(): Promise<string | null>
  switchPreviousWorkspace(): Promise<boolean>
  cancelWorkspaceBackup(): Promise<void>
  onWorkspaceBackupProgress(listener: (progress: WorkspaceBackupProgress) => void): () => void
  storageLocations(): Promise<StorageLocations>
  unavailableStorage(): Promise<(keyof StorageLocations)[]>
  chooseStorageLocation(kind: keyof StorageLocations): Promise<StorageChangeResult | null>
  detectEditors(): Promise<DetectedEditor[]>
  editorPreference(): Promise<EditorPreference>
  saveEditorPreference(input: EditorPreference): Promise<EditorPreference>
  chooseCustomEditor(): Promise<string | null>
  openEditorFolder(editorId: string): Promise<void>
  startTemplateEdit(input: StartTemplateEditInput): Promise<EditSession>
  startAttachmentEdit(input: StartAttachmentEditInput): Promise<EditSession>
  startOutputEdit(input: StartOutputEditInput): Promise<EditSession>
  reopenEditSession(input: ReopenEditSessionInput): Promise<EditSession>
  openEditSessionFolder(sessionId: string): Promise<void>
  refreshEditSession(sessionId: string): Promise<EditSession>
  commitEditSession(input: CommitEditSessionInput): Promise<void | false>
  discardEditSession(sessionId: string): Promise<void>
  resolveOutputVersion(input: ResolveOutputVersionInput): Promise<void>
  deleteOutputVersion(input: DeleteOutputVersionInput): Promise<void>
  renameOutput(input: { outputId: string; name: string }): Promise<void>
  updateOutputVersionLabel(input: { versionId: string; label: string }): Promise<void>
  reconcileOutputHistoryFromBackup(): Promise<BackupReconcileResult | null>
  onEditSessionChanged(listener: (session: EditSession) => void): () => void
}
/** `YYYY-MM-DD` on the user's calendar. `toISOString()` gives the UTC date instead. */
export function localDateInput(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
export function missingAttachmentCount(items: readonly Item[]) {
  return items.reduce((count, item) => count + item.attachments.filter(file => !file.exists).length, 0)
}
export function progress(items: Item[]) {
  let total = 0, done = 0
  for (const item of items) for (const task of item.tasks) {
    total++
    if (task.done && (task.position !== 0 || item.attachments.some(file => file.exists))) done++
  }
  return { done, total, percent: total ? Math.round(done / total * 100) : items.length ? 100 : 0 }
}
export function unfinished(items: Item[]): number { return items.filter(item => gaps(item).length > 0).length }
export type CompletionFilter = 'all' | 'open' | 'done'
export type PendingDeadlineFilter = 'all' | 'overdue' | 'today' | 'next7' | 'unset'
export type PendingUrgencyFilter = 'all' | Urgency | 'inherit' | 'custom'
// owner 为空字符串时匹配所有经办人，null 专指未填写经办人的事项。
export interface PendingFilterQuery { deadline: PendingDeadlineFilter; urgency: PendingUrgencyFilter; keyword: string; projectId: string; eventId: string; customer: string; owner: string | null; status: CompletionFilter }
/** Uses the same gaps as the pending page; the rounded percentage is for display only. */
export function projectComplete(project: Project) {
  return project.events.length > 0 && project.events.every(event =>
    event.items.length > 0 && event.items.every(item => gaps(item).length === 0)
  )
}
export function matchesCompletionFilter(complete: boolean, status: CompletionFilter) {
  if (status === 'all') return true
  return status === 'done' ? complete : !complete
}
export function gaps(item: Item): string[] {
  const ready = item.attachments.some(file => file.exists)
  return [
    ...item.tasks.filter(task => !task.done || (task.position === 0 && !ready)).map(task => task.position === 0 ? '待准备文件' : `待${task.name}`),
    ...item.attachments.some(file => !file.exists) ? ['附件失效'] : []
  ]
}
export function matchesPendingDeadline(deadline: string | undefined, unfinished: boolean, filter: PendingDeadlineFilter, today = localDateInput()) {
  if (!filter || filter === 'all') return true
  if (filter === 'unset') return !deadline
  if (!deadline) return false
  if (filter === 'overdue') return unfinished && deadline < today
  if (filter === 'today') return deadline === today
  const [year, month, day] = today.split('-').map(Number)
  const end = new Date(year, month - 1, day + 7)
  return deadline > today && deadline <= localDateInput(end)
}

/** Project targets use the same local-day windows as pending deadlines. */
export function matchesProjectTargetDate(project: Project, filter: PendingDeadlineFilter, today = localDateInput(), hasGaps?: boolean) {
  if (filter === 'overdue') return projectOverdue(project, today, hasGaps)
  return matchesPendingDeadline(project.targetDate, false, filter, today)
}

type PendingSearchRow = { project: Project; event: BusinessEvent; item: Item }
function pendingContext(row: PendingSearchRow) {
  return [row.project.name, row.project.customer, row.project.owner, row.event.name, row.event.owner, row.item.name, row.event.linear?.identifier ?? '']
}
export function linearIdentifierMatched(identifier: string | undefined, keyword: string) {
  return Boolean(identifier && searchTerms(keyword).some(term => /^[a-z][a-z0-9_]*-\d+$/i.test(term) && normalizeSearchText(identifier).includes(term)))
}
function pendingTaskNames(item: Item, task: DocumentTask) {
  const gap = !task.done || (task.position === 0 && !item.attachments.some(file => file.exists))
  return gap ? [task.name, task.position === 0 ? '待准备文件' : '待' + task.name] : [task.name]
}
function containsTerm(text: string, term: string) { return normalizeSearchText(text).includes(term) }

/** Locate the matching task or attachment in this row's detail drawer. */
export function pendingKeywordTarget(row: PendingSearchRow, keyword: string): { kind: 'task' | 'attachment'; id: string } | undefined {
  const context = pendingContext(row)
  const remaining = searchTerms(keyword).filter(term => !context.some(text => containsTerm(text, term)))
  if (!remaining.length) return
  const task = row.item.tasks.find(task => remaining.some(term => pendingTaskNames(row.item, task).some(text => containsTerm(text, term))))
  if (task) return { kind: 'task', id: task.id }
  const file = row.item.attachments.find(file => remaining.some(term => containsTerm(file.name, term))) ??
    row.item.attachments.find(file => !file.exists && remaining.some(term => '附件失效'.includes(term)))
  if (file) return { kind: 'attachment', id: file.id }
}

export function matchesPendingFilters(row: PendingSearchRow, query: Omit<PendingFilterQuery, 'keyword'>, today = localDateInput()) {
  if (query.projectId && row.project.id !== query.projectId) return false
  if (query.eventId && row.event.id !== query.eventId) return false
  if (query.customer.trim() && row.project.customer.trim() !== query.customer.trim()) return false
  if (query.owner === null ? row.event.owner.trim() !== '' : query.owner.trim() && row.event.owner.trim() !== query.owner.trim()) return false
  if (query.urgency === 'inherit' || query.urgency === 'custom') {
    const inherited = !row.event.urgency || row.event.urgency === 'inherit'
    if (inherited !== (query.urgency === 'inherit')) return false
  } else if (query.urgency && query.urgency !== 'all' && effectiveUrgency(row.event, row.project) !== query.urgency) return false
  const unfinished = query.status !== 'all' || query.deadline === 'overdue' ? gaps(row.item).length > 0 : false
  if (!matchesPendingDeadline(row.event.deadline, unfinished, query.deadline, today)) return false
  if (query.status !== 'all' && (query.status === 'done' ? unfinished || !row.item.tasks.length : !unfinished)) return false
  return true
}

function pendingSearchText(row: PendingSearchRow) {
  return normalizeSearchText([
    ...pendingContext(row),
    ...row.item.tasks.flatMap(task => pendingTaskNames(row.item, task)),
    ...row.item.attachments.map(file => file.name),
    ...(row.item.attachments.some(file => !file.exists) ? ['附件失效'] : [])
  ].join(' '))
}

function matchesPendingTerms(text: string, terms: readonly string[]) {
  return terms.every(term => text.includes(term))
}

/** Reuse one normalized string per candidate while the user types. Keep the original rows for navigation. */
export function createPendingSearchIndex<T extends PendingSearchRow>(rows: readonly T[]) {
  const text = rows.map(pendingSearchText)
  return (keyword: string) => {
    const terms = searchTerms(keyword)
    return rows.filter((_, i) => matchesPendingTerms(text[i], terms))
  }
}

export function matchesPendingQuery(row: PendingSearchRow, query: PendingFilterQuery, today = localDateInput()) {
  if (!matchesPendingFilters(row, query, today)) return false
  const terms = searchTerms(query.keyword)
  return !terms.length || matchesPendingTerms(pendingSearchText(row), terms)
}
export type SearchTarget = { project: Project; event?: BusinessEvent }
/** Compatibility for callers which only need the first destination. */
export function findSearchTarget(projects: readonly Project[], keyword: string): SearchTarget | null {
  const first = globalSearchResults(projects, keyword)[0]
  if (!first) return null
  return first.event ? { project: first.project, event: first.event } : { project: first.project }
}
export type PendingGroupBy = 'project' | 'event' | 'owner' | 'deadline' | 'none'
export interface PendingGroup<T> { key: string; label: string; rows: T[] }
export interface PendingViewState { filter: PendingFilterQuery; groupBy: PendingGroupBy }
export const PENDING_VIEW_PREFERENCE_KEY = 'pending.view'
export function defaultPendingFilter(): PendingFilterQuery { return { deadline: 'all', urgency: 'all', keyword: '', projectId: '', eventId: '', customer: '', owner: '', status: 'all' } }
export function defaultPendingViewState(): PendingViewState { return { filter: defaultPendingFilter(), groupBy: 'project' } }
function storedString(value: unknown) { return typeof value === 'string' ? value : '' }
export function parsePendingViewState(raw: unknown): PendingViewState {
  const fallback = defaultPendingViewState()
  let parsed: unknown = raw
  if (typeof raw === 'string') { try { parsed = JSON.parse(raw) } catch { return fallback } }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
  const record = parsed as Record<string, unknown>
  const filter = record.filter && typeof record.filter === 'object' && !Array.isArray(record.filter) ? record.filter as Record<string, unknown> : {}
  return {
    filter: {
      keyword: storedString(filter.keyword), projectId: storedString(filter.projectId), eventId: storedString(filter.eventId), customer: storedString(filter.customer), owner: filter.owner === null ? null : storedString(filter.owner),
      deadline: filter.deadline === 'overdue' || filter.deadline === 'today' || filter.deadline === 'next7' || filter.deadline === 'unset' ? filter.deadline : 'all',
      urgency: filter.urgency === 'inherit' || filter.urgency === 'custom' || urgencyLevels.some(level => level === filter.urgency) ? filter.urgency as PendingUrgencyFilter : 'all',
      status: filter.status === 'all' || filter.status === 'open' || filter.status === 'done' ? filter.status : fallback.filter.status
    },
    groupBy: record.groupBy === 'event' || record.groupBy === 'owner' || record.groupBy === 'deadline' || record.groupBy === 'none' ? record.groupBy : 'project'
  }
}
export function serializePendingViewState(state: PendingViewState) { return JSON.stringify(parsePendingViewState(state)) }
export function normalizePendingViewState(state: PendingViewState, existing: { projectIds: readonly string[]; eventProjectId?: string }): PendingViewState {
  const parsed = parsePendingViewState(state)
  const projectId = existing.projectIds.includes(parsed.filter.projectId) ? parsed.filter.projectId : ''
  const eventId = existing.eventProjectId && (!projectId || existing.eventProjectId === projectId) ? parsed.filter.eventId : ''
  return { ...parsed, filter: { ...parsed.filter, projectId, eventId } }
}
export function groupPendingRows<T extends { project: Pick<Project, 'id' | 'name'>; event: Pick<BusinessEvent, 'id' | 'name' | 'owner' | 'deadline'> }>(rows: readonly T[], groupBy: PendingGroupBy): PendingGroup<T>[] {
  if (!rows.length) return []
  if (groupBy === 'none') return [{ key: '', label: '', rows: [...rows] }]
  const groups: PendingGroup<T>[] = [], index = new Map<string, PendingGroup<T>>()
  for (const row of rows) {
    const byOwner = groupBy === 'owner', byEvent = groupBy === 'event'
    const key = groupBy === 'deadline' ? row.event.deadline || '' : byOwner ? row.event.owner.trim() : byEvent ? row.event.id : row.project.id
    const label = groupBy === 'deadline' ? key || '未设截止' : byOwner ? key || '未填写经办人' : byEvent ? row.event.name : row.project.name.trim() || '未命名项目'
    const existing = index.get(key)
    if (existing) existing.rows.push(row)
    else { const group = { key, label, rows: [row] }; index.set(key, group); groups.push(group) }
  }
  return groupBy === 'deadline' ? groups.sort((a, b) => compareDates(a.key, b.key)) : groups
}
export const EDITOR_PREFERENCE_KEY = 'editor.preference'
export function defaultEditorPreference(): EditorPreference {
  return { preferredEditorId: 'system', customEditorPath: '' }
}
export function parseEditorPreference(raw: unknown): EditorPreference {
  const fallback = defaultEditorPreference()
  let parsed: unknown = raw
  if (typeof raw === 'string') { try { parsed = JSON.parse(raw) } catch { return fallback } }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
  const record = parsed as Record<string, unknown>
  const preferredEditorId = storedString(record.preferredEditorId).trim() || fallback.preferredEditorId
  const customEditorPath = storedString(record.customEditorPath).trim()
  return { preferredEditorId, customEditorPath }
}
export function serializeEditorPreference(preference: EditorPreference) {
  return JSON.stringify(parseEditorPreference(preference))
}
export function isWordDocumentName(fileName: string) {
  return /\.(docx?|rtf|odt|wps)$/i.test(fileName.trim())
}
export function isSupportedDocumentName(fileName: string) {
  return /\.(docx?|xlsx?|pptx?|pdf|png|jpe?g|gif|bmp|webp|txt|csv|zip|7z|rtf|odt|wps)$/i.test(fileName.trim())
}

export function eventOverdue(event: BusinessEvent, today = localDateInput()) {
  return Boolean(event.deadline && event.deadline < today && event.items.some(item => gaps(item).length > 0))
}
export function compareDates(a?: string, b?: string) {
  return a && b ? a.localeCompare(b) : a ? -1 : b ? 1 : 0
}

export function projectOverdue(project: Project, today = localDateInput(), hasGaps?: boolean) {
  if (!project.targetDate || project.targetDate >= today) return false
  return hasGaps ?? project.events.some(event => event.items.some(item => gaps(item).length > 0))
}

export const urgencyLevels = ['none', 'low', 'normal', 'high', 'urgent'] as const
export type Urgency = typeof urgencyLevels[number]
export type EventUrgency = Urgency | 'inherit'
export const urgencyLabels: Record<EventUrgency, string> = { inherit: '继承项目', none: '未设置', low: '低', normal: '普通', high: '高', urgent: '紧急' }
export function effectiveUrgency(event: BusinessEvent, project: Project): Urgency {
  return !event.urgency || event.urgency === 'inherit' ? project.urgency ?? 'none' : event.urgency
}
export function compareUrgency(a?: Urgency, b?: Urgency) {
  return urgencyLevels.indexOf(b ?? 'none') - urgencyLevels.indexOf(a ?? 'none')
}
export function urgencyText(value?: Urgency) {
  return urgencyLabels[value ?? 'none']
}

export function eventUrgencyText(event: BusinessEvent, project: Project) {
  const inherited = !event.urgency || event.urgency === 'inherit'
  return urgencyText(effectiveUrgency(event, project)) + (inherited ? ' · 继承项目' : ' · 独立设置')
}
export type DateUrgencySort = 'default' | 'date' | 'urgency'
