import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  isSupportedDocumentName,
  type CommitEditSessionInput,
  type DeleteOutputVersionInput,
  type DetectedEditor,
  type EditSession,
  type ReopenEditSessionInput,
  type StartAttachmentEditInput,
  type StartOutputEditInput,
  type StartTemplateEditInput
} from '../shared/model'
import { OutputHistory, developmentGit } from './output-history'
import { reportOutputCleanupFailure, withOutputSpace } from './output-space'
import type { ManagedGit } from './git-output-store'
import { EditorDetector } from './editor-detector'
import { fileDigest } from './file-digest'
import { fileFingerprint, inside, isSameOrInside, managedFileName, safeFileName, type OutputFileTarget, type WorkPackService } from './service'
import { extraDraftFiles, isEditorLockFileName } from './draft-files'

export { isEditorLockFileName } from './draft-files'

const WATCH_DEBOUNCE_MS = 600
const DIGEST_RETRY_COUNT = 3
const DIGEST_RETRY_DELAY_MS = 150
const BUSY_ERROR_CODES = new Set(['EBUSY', 'EACCES', 'EPERM'])

type DraftCreation = {
  projectRoot: string
  file: string
  directory: fs.BigIntStats
  copy?: { fingerprint: string; sha256: string }
}

// Editors and sync clients can save into the new folder before launch returns.
// Remove only the verified, unchanged copy and then only an empty directory.
async function undoDraftCreation(created: DraftCreation, source: string, expectedSha256?: string) {
  const { projectRoot, file, directory, copy } = created
  try {
    if (copy && copy.sha256 !== (expectedSha256 ?? await fileDigest(source))) return false
    inside(projectRoot, path.relative(projectRoot, file))
    const folder = path.dirname(file)
    const current = fs.lstatSync(folder, { bigint: true })
    if (!current.isDirectory() || !directory.ino || current.ino !== directory.ino ||
      current.dev !== directory.dev || current.birthtimeNs !== directory.birthtimeNs) return false
    if (copy && fileFingerprint(file) === copy.fingerprint) fs.unlinkSync(file)
    fs.rmdirSync(folder)
    return true
  } catch { return false }
}

function isBusyError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return typeof code === 'string' && BUSY_ERROR_CODES.has(code)
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function filePresent(filePath: string): boolean {
  try { return fs.statSync(filePath).isFile() } catch { return false }
}

function directoryHasLockFile(directory: string): boolean {
  const walk = (currentDir: string): boolean => {
    let entries: string[]
    try { entries = fs.readdirSync(currentDir) } catch { return false }
    for (const entry of entries) {
      if (isEditorLockFileName(entry)) return true
      const fullPath = path.join(currentDir, entry)
      let stat: fs.Stats
      try { stat = fs.lstatSync(fullPath) } catch { continue }
      if (!stat.isSymbolicLink() && stat.isDirectory() && walk(fullPath)) return true
    }
    return false
  }
  return walk(directory)
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/**
 * Preserves the source file's extension during rename so raw DOCX/XLSX bytes
 * are never written under a mismatched extension such as `.pdf`.
 */
export function normalizeDraftFileName(requested: string | undefined, fallbackOriginal: string): string {
  const base = safeFileName(path.basename(fallbackOriginal))
  if (!requested?.trim()) return base
  const sourceExt = path.extname(base)
  const trimmed = requested.trim()
  if (!sourceExt) return safeFileName(trimmed)

  if (trimmed.toLowerCase().endsWith(sourceExt.toLowerCase())) {
    const stem = trimmed.slice(0, trimmed.length - sourceExt.length).trim()
    if (!stem) throw new Error('请输入文件名')
    return safeFileName(`${stem}${sourceExt}`)
  }

  const extMatch = trimmed.match(/(\.[a-z][a-z0-9]{0,9})$/i)
  if (extMatch) {
    throw new Error(`请保留 ${sourceExt} 扩展名。要使用 ${extMatch[1]}，请先转换文件格式。`)
  }
  return safeFileName(`${trimmed}${sourceExt}`)
}

async function ensureWritable(filePath: string): Promise<void> {
  try {
    const stat = await fs.promises.stat(filePath)
    if ((stat.mode & 0o200) === 0) {
      await fs.promises.chmod(filePath, (stat.mode & 0o777) | 0o200)
    }
  } catch {
    /* Ignore chmod failures on filesystems without standard mode bits. */
  }
}

async function isReadOnlyFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.promises.stat(filePath)
    return stat.isFile() && (stat.mode & 0o200) === 0
  } catch {
    return false
  }
}

async function isFileWriteLocked(filePath: string): Promise<boolean> {
  try {
    const handle = await fs.promises.open(filePath, 'r+')
    await handle.close()
    return false
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if (code === 'EBUSY') return true
    if ((code === 'EACCES' || code === 'EPERM') && await isReadOnlyFile(filePath)) {
      try {
        const readHandle = await fs.promises.open(filePath, 'r')
        await readHandle.close()
        return false
      } catch (readError) {
        return isBusyError(readError)
      }
    }
    return isBusyError(error)
  }
}

async function digestWithRetry(filePath: string): Promise<{ sha256: string | null; busy: boolean }> {
  for (let attempt = 0; attempt < DIGEST_RETRY_COUNT; attempt++) {
    try {
      return { sha256: await fileDigest(filePath), busy: false }
    } catch (error) {
      if (isBusyError(error)) {
        if (attempt + 1 < DIGEST_RETRY_COUNT) { await sleep(DIGEST_RETRY_DELAY_MS); continue }
        return { sha256: null, busy: true }
      }
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { sha256: null, busy: false }
      throw error
    }
  }
  return { sha256: null, busy: true }
}

async function stageReadableCopy(source: string, destination: string) {
  for (let attempt = 0; attempt < DIGEST_RETRY_COUNT; attempt++) {
    try {
      await fs.promises.copyFile(source, destination, fs.constants.COPYFILE_EXCL)
      const stat = await fs.promises.lstat(destination)
      if (!stat.isFile() || stat.nlink !== 1) throw new Error('暂存文件路径已变化。')
      await ensureWritable(destination)
      const fingerprint = fileFingerprint(destination)
      const sha256 = await fileDigest(destination)
      if (!fingerprint || fileFingerprint(destination) !== fingerprint) throw new Error('暂存文件已变化，请重新保存。')
      return { fingerprint, sha256 }
    } catch (error) {
      // An incomplete or replaced destination remains available for review.
      if (isBusyError(error) && !fs.existsSync(destination)) {
        if (attempt + 1 < DIGEST_RETRY_COUNT) { await sleep(DIGEST_RETRY_DELAY_MS); continue }
        throw new Error('文档占用中。请在编辑器中保存并关闭文档，再保存到项目。', { cause: error })
      }
      throw error
    }
  }
  throw new Error('文档占用中。请在编辑器中保存并关闭文档，再保存到项目。')
}

async function pruneEmptyDirectoriesUpTo(startDir: string, stopDir: string) {
  let current = path.resolve(startDir)
  const boundary = path.resolve(stopDir)
  while (isSameOrInside(current, boundary)) {
    try {
      await fs.promises.rmdir(current)
    } catch {
      break
    }
    if (current === boundary) break
    current = path.dirname(current)
  }
}

// A viewer can save other documents beside the read-only copy, or replace its path.
function removePreview(file: string, original?: fs.BigIntStats) {
  const directory = path.dirname(file)
  try {
    if (!fs.lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return
    const current = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
    if (current) {
      if (!current.isFile() || (original && (current.dev !== original.dev || current.ino !== original.ino ||
        current.birthtimeNs !== original.birthtimeNs))) return
      if (process.platform === 'win32' && current.nlink === 1n) fs.chmodSync(file, 0o600)
      fs.unlinkSync(file)
    }
    fs.rmdirSync(directory)
  } catch { /* A viewer can still hold the copy or leave the directory non-empty. */ }
}

interface WatchEntry {
  watcher: fs.FSWatcher
  timer?: ReturnType<typeof setTimeout>
}

export class EditSessionManager {
  private readonly watchers = new Map<string, WatchEntry>()
  private readonly lockedState = new Map<string, boolean>()
  private readonly extraFilesState = new Map<string, string[]>()
  private readonly previews = new Map<string, fs.BigIntStats>()
  private rebindFailed = false
  private readonly debounceMs: number
  private readonly git: ManagedGit
  history: OutputHistory
  private readonly confirmCurrent?: (version: number) => Promise<boolean>

  constructor(
    private service: WorkPackService,
    private readonly detector: EditorDetector,
    private readonly onChanged?: (session: EditSession) => void,
    options: { debounceMs?: number; git?: ManagedGit; confirmCurrent?: (version: number) => Promise<boolean> } = {}
  ) {
    this.confirmCurrent = options.confirmCurrent
    this.git = options.git ?? developmentGit()
    this.history = new OutputHistory(service, this.git)
    this.debounceMs = options.debounceMs ?? WATCH_DEBOUNCE_MS
  }

  get needsRebind() { return this.rebindFailed }

  async rebindService(nextService: WorkPackService) {
    if (nextService !== this.service) {
      // Storage has already closed the previous database. Keep previews alive across the switch.
      this.resetWatchers()
      this.service = nextService
      this.history = new OutputHistory(nextService, this.git)
    } else if (!this.rebindFailed) return

    try {
      // probeAll reattaches draft watchers even if output recovery failed.
      await this.history.recover().finally(() => this.probeAll())
      this.rebindFailed = false
    } catch (error) {
      this.rebindFailed = true
      throw error
    }
  }

  snapshot() {
    const snapshot = this.service.snapshot()
    for (const session of snapshot.editSessions) {
      session.locked = this.lockedState.get(session.id) ?? session.locked
    }
    return { ...snapshot, outputRecovery: this.history.pendingRecoveries() }
  }

  restoreWatchers() {
    for (const session of this.service.listEditSessions()) {
      this.ensureWatcher(session)
    }
  }

  async rebindProjectWatchers(projectId: string) {
    const drafts = this.service.listEditSessions().filter(session => session.projectId === projectId)
    for (const session of drafts) {
      this.stopWatcher(session.id)
      this.ensureWatcher(session)
      try { await this.probe(session.id) } catch { /* The draft may have been closed during relocation. */ }
    }
  }

  pruneWatchers() {
    const activeIds = new Set(this.service.listEditSessions().map(session => session.id))
    for (const id of [...this.watchers.keys()]) {
      if (!activeIds.has(id)) {
        this.stopWatcher(id)
        this.lockedState.delete(id)
        this.extraFilesState.delete(id)
      }
    }
  }

  private resolveDraftFile(session: EditSession): { projectRoot: string; draftFile: string; sessionDir: string } | null {
    try {
      const projectRoot = this.service.projectPath(session.projectId)
      const draftFile = inside(projectRoot, session.draftPath)
      const sessionDir = path.dirname(draftFile)
      return { projectRoot, draftFile, sessionDir }
    } catch {
      return null
    }
  }

  private ensureWatcher(session: EditSession) {
    if (this.watchers.has(session.id)) return
    const resolved = this.resolveDraftFile(session)
    if (!resolved || !fs.existsSync(resolved.sessionDir)) return
    try {
      const watcher = fs.watch(resolved.sessionDir, () => {
        const entry = this.watchers.get(session.id)
        if (!entry) return
        if (entry.timer) clearTimeout(entry.timer)
        entry.timer = setTimeout(() => {
          entry.timer = undefined
          void this.probe(session.id).catch(() => { /* Keep watching even if a transient disk error happens. */ })
        }, this.debounceMs)
      })
      watcher.on('error', () => { this.stopWatcher(session.id) })
      this.watchers.set(session.id, { watcher })
    } catch {
      /* Directory watching is optional; window focus and manual refresh still probe sessions. */
    }
  }

  private stopWatcher(sessionId: string) {
    const entry = this.watchers.get(sessionId)
    if (!entry) return
    if (entry.timer) clearTimeout(entry.timer)
    try { entry.watcher.close() } catch { /* Already closed. */ }
    this.watchers.delete(sessionId)
  }

  private enrichSession(session: EditSession): EditSession {
    return {
      ...session,
      locked: this.lockedState.get(session.id) ?? session.locked,
      extraFiles: this.extraFilesState.get(session.id) ?? session.extraFiles
    }
  }

  /**
   * Removes ONLY the explicitly handled file and prunes empty directories up to `sessionDir`.
   * Never recursively deletes non-empty directories, preserving any user Save-As files or subfolders.
   */
  private async removeHandledFileAndPruneEmpty(fileToRemove: string, sessionDir: string, projectRoot: string) {
    if (fs.existsSync(fileToRemove)) {
      const fingerprint = fileFingerprint(fileToRemove)
      try {
        await ensureWritable(fileToRemove)
        await fs.promises.unlink(fileToRemove)
      } catch {
        this.service.queueDraftCleanup(projectRoot, sessionDir, fileToRemove, fingerprint)
        return
      }
    }
    await pruneEmptyDirectoriesUpTo(path.dirname(fileToRemove), sessionDir)
  }

  private async createAndLaunch(params: {
    projectId: string
    eventId: string
    itemId: string
    sourceKind: 'template' | 'attachment' | 'output'
    sourceId: string
    outputId?: string | null
    baseCurrentVersionId?: string
    sourceFile: string
    fileName: string
    editor: DetectedEditor
    rollbackNewItem?: () => void
    outputTarget?: OutputFileTarget
  }): Promise<EditSession> {
    const sessionId = randomUUID()
    let sessionDir: string | null = null
    let created: DraftCreation | undefined
    let insertedRecord = false
    try {
      const { editor } = params
      const projectRoot = this.service.projectPath(params.projectId)
      const editingRoot = inside(projectRoot, path.join('.workpack', 'editing'))
      sessionDir = inside(projectRoot, path.join('.workpack', 'editing', sessionId))
      const originalName = path.basename(params.sourceFile)
      const safeName = normalizeDraftFileName(params.fileName, originalName)
      // Older drafts can still be opened and saved under a different name.
      if (safeName !== originalName) managedFileName(safeName)
      if (!isSupportedDocumentName(safeName)) throw new Error('请在项目文件夹中核对并打开此文件。')
      const draftFile = inside(projectRoot, path.join('.workpack', 'editing', sessionId, safeName))
      const draftRelativePath = path.relative(projectRoot, draftFile)

      await fs.promises.mkdir(editingRoot, { recursive: true })
      await fs.promises.mkdir(sessionDir, { recursive: false })
      created = { projectRoot, file: draftFile, directory: fs.lstatSync(sessionDir, { bigint: true }) }
      // Copy from template/attachment/output into the project's isolated draft folder and ensure it is writable.
      if (params.outputTarget) await this.history.copy(params.outputTarget, draftFile)
      else await fs.promises.copyFile(params.sourceFile, draftFile, fs.constants.COPYFILE_EXCL)
      await ensureWritable(draftFile)
      const fingerprint = fileFingerprint(draftFile)
      const initialSha256 = await fileDigest(draftFile)
      if (!fingerprint || fileFingerprint(draftFile) !== fingerprint) throw new Error('准备期间草稿已变化，请核对后重试。')
      created.copy = { fingerprint, sha256: initialSha256 }
      if (params.outputTarget) this.service.verifyOutputCopy(params.outputTarget, initialSha256)
      const session = this.service.createEditSession({
        id: sessionId,
        projectId: params.projectId,
        eventId: params.eventId,
        itemId: params.itemId,
        sourceKind: params.sourceKind,
        sourceId: params.sourceId,
        outputId: params.outputId ?? null,
        baseCurrentVersionId: params.baseCurrentVersionId,
        fileName: safeName,
        draftPath: draftRelativePath,
        editorId: editor.id,
        initialSha256
      })
      insertedRecord = true
      await this.detector.launch(editor, draftFile)
      this.lockedState.set(session.id, directoryHasLockFile(sessionDir))
      this.extraFilesState.set(session.id, [])
      this.ensureWatcher(session)
      const enriched = this.enrichSession(session)
      // The editor already owns a live document. A closed window cannot undo that handoff.
      try { this.onChanged?.(enriched) } catch { /* The next snapshot includes the session. */ }
      return enriched
    } catch (error) {
      this.stopWatcher(sessionId)
      this.lockedState.delete(sessionId)
      this.extraFilesState.delete(sessionId)
      if (insertedRecord) {
        try { this.service.deleteEditSessionRecord(sessionId) }
        catch (cleanupError) {
          throw new AggregateError([error, cleanupError], '编辑器启动失败，未能清理草稿记录，请在草稿箱中核对。', { cause: cleanupError })
        }
      }
      const retained = created && !await undoDraftCreation(created, params.sourceFile, params.outputTarget?.expectedSha256)
      try { params.rollbackNewItem?.() } catch { /* Keep the original editor error. */ }
      if (retained) {
        const reason = error instanceof Error ? error.message : '编辑器启动失败。'
        throw new Error(`${reason}\n草稿目录仍有文件或无法清理，请在项目操作中查看保留稿件。`, { cause: error })
      }
      throw error
    }
  }

  async startTemplateEdit(input: StartTemplateEditInput): Promise<EditSession> {
    // Validate editor availability before creating any item record in SQLite.
    const editor = await this.detector.resolve(input.editorId, this.service.editorPreference())
    const resolved = this.service.resolveTemplateEditTarget(input)
    return this.createAndLaunch({
      projectId: resolved.projectId,
      eventId: resolved.eventId,
      itemId: resolved.itemId,
      sourceKind: 'template',
      sourceId: resolved.templateId,
      outputId: null,
      sourceFile: resolved.sourceFile,
      fileName: input.fileName ?? resolved.originalFileName,
      editor,
      rollbackNewItem: resolved.rollbackNewItem
    })
  }

  async startAttachmentEdit(input: StartAttachmentEditInput): Promise<EditSession> {
    const editor = await this.detector.resolve(input.editorId, this.service.editorPreference())
    const resolved = this.service.resolveAttachmentEditTarget(input.attachmentId)
    return this.createAndLaunch({
      projectId: resolved.projectId,
      eventId: resolved.eventId,
      itemId: resolved.itemId,
      sourceKind: 'attachment',
      sourceId: resolved.attachmentId,
      outputId: null,
      sourceFile: resolved.sourceFile,
      fileName: resolved.originalFileName,
      editor
    })
  }

  async startOutputEdit(input: StartOutputEditInput): Promise<EditSession> {
    const editor = await this.detector.resolve(input.editorId, this.service.editorPreference())
    const resolved = this.service.resolveOutputEditTarget(input.outputId, input.versionId)
    return this.createAndLaunch({
      projectId: resolved.projectId,
      eventId: resolved.eventId,
      itemId: resolved.itemId,
      sourceKind: 'output',
      sourceId: resolved.outputId,
      outputId: resolved.outputId,
      baseCurrentVersionId: resolved.currentVersionId,
      sourceFile: resolved.sourceFile,
      fileName: resolved.originalFileName,
      editor,
      outputTarget: resolved
    })
  }

  private async openReadOnlyPreview(sourceFile: string, outputTarget?: OutputFileTarget): Promise<string> {
    const name = safeFileName(path.basename(sourceFile))
    const previewDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'workpack-output-preview-'))
    const previewFile = path.join(previewDir, name)
    let original: fs.BigIntStats | undefined
    try {
      if (outputTarget) await this.history.copy(outputTarget, previewFile)
      else await fs.promises.copyFile(sourceFile, previewFile, fs.constants.COPYFILE_EXCL)
      original = fs.lstatSync(previewFile, { bigint: true })
      if (outputTarget?.expectedSha256) this.service.verifyOutputCopy(outputTarget, await fileDigest(previewFile))
      await fs.promises.chmod(previewFile, 0o444).catch(() => { /* Best-effort read-only flag. */ })
      this.previews.set(previewFile, original)
      const systemEditor = await this.detector.resolve('system')
      await this.detector.launch(systemEditor, previewFile)
      return previewFile
    } catch (error) {
      this.previews.delete(previewFile)
      // A failed exclusive copy never owned a destination that already existed.
      if (original || (error as NodeJS.ErrnoException)?.code !== 'EEXIST') removePreview(previewFile, original)
      throw error
    }
  }

  /**
   * Opens a registered output's current version via an isolated read-only preview copy.
   */
  async openOutputPreview(outputId: string): Promise<string> {
    const target = this.service.outputFileTarget(outputId)
    return this.openReadOnlyPreview(target.sourceFile, target)
  }

  /**
   * Opens any registered output version (historical V1 or current V2+) via an isolated read-only preview copy.
   */
  async openOutputVersionPreview(versionId: string): Promise<string> {
    const target = this.service.outputVersionFileTarget(versionId)
    return this.openReadOnlyPreview(target.sourceFile, target)
  }

  /**
   * Opens a checklist attachment via an isolated read-only preview copy (used when the item
   * has pending/unverified historical output versions so unconfirmed files are never mutated in-place).
   */
  async openAttachmentPreview(attachmentId: string): Promise<string> {
    return this.openReadOnlyPreview(this.service.attachmentPath(attachmentId))
  }

  async reopen(input: ReopenEditSessionInput): Promise<EditSession> {
    const current = this.service.getEditSession(input.sessionId)
    const resolved = this.resolveDraftFile(current)
    if (!resolved || !filePresent(resolved.draftFile)) throw new Error('找不到草稿。放弃后可重新开始编辑。')
    if (!isSupportedDocumentName(resolved.draftFile)) throw new Error('请在草稿文件夹中处理此文件。')
    const preference = this.service.editorPreference()
    const editor = await this.detector.resolve(input.editorId ?? current.editorId, preference)
    await ensureWritable(resolved.draftFile)
    await this.detector.launch(editor, resolved.draftFile)
    if (editor.id !== current.editorId) this.service.updateEditSessionEditor(current.id, editor.id)
    this.ensureWatcher(current)
    return this.probe(current.id)
  }

  async probe(sessionId: string): Promise<EditSession> {
    const service = this.service
    const previous = service.getEditSession(sessionId)
    const previousLocked = this.lockedState.get(sessionId) ?? false
    const previousExtras = this.extraFilesState.get(sessionId) ?? previous.extraFiles
    const resolved = this.resolveDraftFile(previous)
    if (!resolved) {
      const missing: EditSession = { ...previous, fileExists: false, locked: false, extraFiles: [] }
      this.lockedState.set(sessionId, false)
      this.extraFilesState.set(sessionId, [])
      return missing
    }
    const exists = filePresent(resolved.draftFile)
    const extraFiles = extraDraftFiles(resolved.sessionDir, previous.fileName)
    const hasLock = directoryHasLockFile(resolved.sessionDir)
    const writeLocked = exists && !hasLock ? await isFileWriteLocked(resolved.draftFile) : false
    let nextSha = previous.currentSha256
    let busy = false
    if (exists) {
      const digest = await digestWithRetry(resolved.draftFile)
      if (digest.sha256) nextSha = digest.sha256
      busy = digest.busy
    }
    // After a workspace switch the recovered draft may have the same id and different contents.
    if (service !== this.service) throw new Error('工作空间已切换。')
    const locked = hasLock || writeLocked || busy
    this.lockedState.set(sessionId, locked)
    this.extraFilesState.set(sessionId, extraFiles)
    const updated = exists && nextSha !== previous.currentSha256
      ? this.service.updateEditSessionDigest(sessionId, nextSha)
      : { ...previous, fileExists: exists, modified: nextSha !== previous.initialSha256 }
    const enriched: EditSession = { ...updated, fileExists: exists, locked, extraFiles, draftFullPath: resolved.draftFile }
    if (
      enriched.currentSha256 !== previous.currentSha256 ||
      enriched.fileExists !== previous.fileExists ||
      enriched.locked !== previousLocked ||
      !sameStringArray(enriched.extraFiles, previousExtras)
    ) {
      this.onChanged?.(enriched)
    }
    return enriched
  }

  async probeAll(): Promise<EditSession[]> {
    const service = this.service
    const sessions = service.listEditSessions()
    const results: EditSession[] = []
    for (const session of sessions) {
      if (this.service !== service) break
      try {
        this.ensureWatcher(session)
        results.push(await this.probe(session.id))
      } catch {
        /* A session removed concurrently is ignored. */
      }
    }
    return results
  }

  async commit(input: CommitEditSessionInput): Promise<void> {
    const latest = await this.probe(input.sessionId)
    const resolved = this.resolveDraftFile(latest)
    if (!resolved) throw new Error('草稿目录不可用。恢复目录后重试。')
    if (latest.locked) {
      throw new Error('文档占用中。请在编辑器中保存并关闭文档，再保存到项目。')
    }

    const extras = extraDraftFiles(resolved.sessionDir, latest.fileName)
    const selected = input.selectedFile?.trim()
    if (extras.length > 0 && !selected) {
      throw new Error(`请选择要保存的稿件。草稿目录中的另存件有 ${extras.join('、')}。其余稿件会留在草稿目录。`)
    }

    const chosenRelative = selected || latest.fileName
    if (chosenRelative.includes('\0')) throw new Error('稿件文件名无效。请重新选择。')
    const chosenFile = inside(resolved.sessionDir, chosenRelative.replaceAll('\\', '/').replaceAll('/', path.sep), '草稿')
    const chosenBaseName = path.basename(chosenFile)
    if (isEditorLockFileName(chosenBaseName)) throw new Error('稿件文件名无效。请重新选择。')
    if (!isSupportedDocumentName(chosenBaseName)) throw new Error('请在项目文件夹中核对并打开此文件。')
    if (!filePresent(chosenFile)) throw new Error(`找不到稿件 ${chosenRelative}。请重新选择。`)
    if (await isFileWriteLocked(chosenFile)) {
      throw new Error('所选稿件占用中。请在编辑器中保存并关闭稿件，再保存到项目。')
    }

    const submittingTrackedDraft = path.resolve(chosenFile) === path.resolve(resolved.draftFile)
    if (submittingTrackedDraft && !latest.modified) {
      const extraHint = extras.length ? `也可以选择草稿目录中的另存件（${extras.join('、')}）。` : ''
      throw new Error(`草稿内容未变（${resolved.draftFile}）。请按 Ctrl+S 保存后关闭文档。${extraHint}另存到其他位置的文件可在事项中添加为附件。`)
    }

    const fingerprint = fileFingerprint(chosenFile)
    if (!fingerprint) throw new Error('稿件已移动，请重新选择。')
    const targetName = normalizeDraftFileName(input.targetName, chosenBaseName)
    const size = BigInt((await fs.promises.stat(chosenFile)).size)
    const staging = this.service.beginStagedDraft(latest.projectId, targetName)
    try {
      const { sha256: stagedSha256, fingerprint: stagedFingerprint } = await withOutputSpace(staging.directory, size,
        () => stageReadableCopy(chosenFile, staging.file))
      this.service.markStagedDraft(staging.operation, stagedFingerprint, stagedSha256)
      if (submittingTrackedDraft && stagedSha256 === latest.initialSha256) {
        throw new Error(`草稿内容未变（${resolved.draftFile}）。请保存修改后重试。`)
      }
      await this.history.save(staging.file, {
        draft: { file: chosenFile, fingerprint, operation: staging.operation },
        sessionId: latest.id, itemId: latest.itemId, projectId: latest.projectId, outputId: latest.outputId,
        confirmCurrent: this.confirmCurrent,
        completePrepTask: input.completePrepTask ?? true,
        sha256: stagedSha256
      })
    } finally {
      this.service.finishStagedDraft(staging.operation)
    }

    this.stopWatcher(latest.id)
    this.lockedState.delete(latest.id)
    this.extraFilesState.delete(latest.id)

    if (fileFingerprint(chosenFile) === fingerprint) {
      // The version is committed. Keep the draft if cleanup cannot be recorded.
      await this.removeHandledFileAndPruneEmpty(chosenFile, resolved.sessionDir, resolved.projectRoot)
        .catch(error => reportOutputCleanupFailure(chosenFile, error))
    }
  }

  async deleteAttachment(attachmentId: string): Promise<void> {
    const linkedVersion = this.service.outputVersionForAttachment(attachmentId)
    if (linkedVersion) {
      await this.deleteOutputVersion({ outputId: linkedVersion.outputId, versionId: linkedVersion.id })
      return
    }
    const linkedOutput = this.service.outputForAttachment(attachmentId)
    if (linkedOutput) {
      await this.deleteOutputVersion({ outputId: linkedOutput.id })
      return
    }
    this.service.removeAttachment(attachmentId)
    this.pruneWatchers()
  }

  async deleteOutputVersion(input: DeleteOutputVersionInput): Promise<void> {
    await this.history.deleteVersion(input)
    this.pruneWatchers()
  }

  async discard(sessionId: string): Promise<void> {
    const session = this.service.getEditSession(sessionId)
    const resolved = this.resolveDraftFile(session)
    this.stopWatcher(sessionId)
    this.lockedState.delete(sessionId)
    this.extraFilesState.delete(sessionId)
    this.service.deleteEditSessionRecord(sessionId)
    if (resolved && fs.existsSync(resolved.sessionDir)) {
      await this.removeHandledFileAndPruneEmpty(resolved.draftFile, resolved.sessionDir, resolved.projectRoot)
    }
  }

  private resetWatchers() {
    for (const id of [...this.watchers.keys()]) this.stopWatcher(id)
    this.lockedState.clear()
    this.extraFilesState.clear()
  }

  close() {
    this.resetWatchers()
    for (const [file, original] of this.previews) removePreview(file, original)
    this.previews.clear()
  }
}
