import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  CommitEditSessionInput,
  DeleteOutputVersionInput,
  EditSession,
  ReopenEditSessionInput,
  StartAttachmentEditInput,
  StartOutputEditInput,
  StartTemplateEditInput
} from '../shared/model'
import { OutputHistory, developmentGit } from './output-history'
import type { ManagedGit } from './git-output-store'
import { EditorDetector } from './editor-detector'
import { fileDigest } from './file-digest'
import { fileFingerprint, inside, isSameOrInside, safeFileName, type OutputFileTarget, type WorkPackService } from './service'

const WATCH_DEBOUNCE_MS = 600
const DIGEST_RETRY_COUNT = 3
const DIGEST_RETRY_DELAY_MS = 150
const BUSY_ERROR_CODES = new Set(['EBUSY', 'EACCES', 'EPERM'])

export function isEditorLockFileName(entryName: string): boolean {
  return /^(?:~\$|\.~|\.~lock\.)/i.test(entryName)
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

/**
 * Recursively lists non-lock, non-temp regular files inside `directory` other than `trackedName`,
 * using forward-slash relative paths (e.g. `最终稿/最新合同.docx`) so Save-As copies inside
 * nested subfolders are detected and never silently deleted.
 */
function extraDraftFiles(directory: string, trackedName: string): string[] {
  const found: string[] = []
  const walk = (currentDir: string, prefix: string) => {
    let entries: string[]
    try { entries = fs.readdirSync(currentDir) } catch { return }
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry)
      let stat: fs.Stats
      try { stat = fs.lstatSync(fullPath) } catch { continue }
      if (stat.isSymbolicLink()) continue
      const relative = prefix ? `${prefix}/${entry}` : entry
      if (stat.isDirectory()) {
        walk(fullPath, relative)
      } else if (
        stat.isFile() &&
        relative !== trackedName &&
        !isEditorLockFileName(entry) &&
        !/\.tmp$/i.test(entry)
      ) {
        found.push(relative)
      }
    }
  }
  walk(directory, '')
  return found.sort((a, b) => a.localeCompare(b, 'zh-CN'))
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

async function stageReadableCopy(source: string, destination: string): Promise<string> {
  for (let attempt = 0; attempt < DIGEST_RETRY_COUNT; attempt++) {
    try {
      await fs.promises.copyFile(source, destination, fs.constants.COPYFILE_EXCL)
      await ensureWritable(destination)
      return await fileDigest(destination)
    } catch (error) {
      await ensureWritable(destination)
      await fs.promises.rm(destination, { force: true }).catch(() => {})
      if (isBusyError(error)) {
        if (attempt + 1 < DIGEST_RETRY_COUNT) { await sleep(DIGEST_RETRY_DELAY_MS); continue }
        throw new Error('文档占用中。请在编辑器中保存并关闭文档，再保存到项目。')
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

function removePreviewDirectory(directory: string) {
  if (!fs.existsSync(directory)) return
  try {
    for (const entry of fs.readdirSync(directory)) {
      const target = path.join(directory, entry)
      try { fs.chmodSync(target, 0o666) } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  try { fs.rmSync(directory, { recursive: true, force: true }) } catch { /* ignore */ }
}

interface WatchEntry {
  watcher: fs.FSWatcher
  timer?: ReturnType<typeof setTimeout>
}

export class EditSessionManager {
  private readonly watchers = new Map<string, WatchEntry>()
  private readonly lockedState = new Map<string, boolean>()
  private readonly extraFilesState = new Map<string, string[]>()
  private readonly previewDirs = new Set<string>()
  private readonly debounceMs: number
  private readonly git: ManagedGit
  history: OutputHistory

  constructor(
    private service: WorkPackService,
    private readonly detector: EditorDetector,
    private readonly onChanged?: (session: EditSession) => void,
    options: { debounceMs?: number; git?: ManagedGit } = {}
  ) {
    this.git = options.git ?? developmentGit()
    this.history = new OutputHistory(service, this.git)
    this.debounceMs = options.debounceMs ?? WATCH_DEBOUNCE_MS
  }

  rebindService(nextService: WorkPackService) {
    this.close()
    this.service = nextService
    this.history = new OutputHistory(nextService, this.git)
    this.restoreWatchers()
  }

  restoreWatchers() {
    for (const session of this.service.listEditSessions()) {
      this.ensureWatcher(session)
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
      try {
        await ensureWritable(fileToRemove)
        await fs.promises.unlink(fileToRemove)
      } catch {
        this.service.queueDraftCleanup(projectRoot, sessionDir, fileToRemove)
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
    sourceFile: string
    fileName: string
    editorId?: string
    cleanupItemOnFailure?: boolean
    outputTarget?: OutputFileTarget
  }): Promise<EditSession> {
    const sessionId = randomUUID()
    let sessionDir: string | null = null
    let createdDir = false
    let insertedRecord = false
    try {
      const preference = this.service.editorPreference()
      const editor = await this.detector.resolve(params.editorId, preference)
      const projectRoot = this.service.projectPath(params.projectId)
      const editingRoot = inside(projectRoot, path.join('.workpack', 'editing'))
      sessionDir = inside(projectRoot, path.join('.workpack', 'editing', sessionId))
      const safeName = normalizeDraftFileName(params.fileName, path.basename(params.sourceFile))
      const draftFile = inside(projectRoot, path.join('.workpack', 'editing', sessionId, safeName))
      const draftRelativePath = path.relative(projectRoot, draftFile)

      await fs.promises.mkdir(editingRoot, { recursive: true })
      await fs.promises.mkdir(sessionDir, { recursive: false })
      createdDir = true
      // Copy from template/attachment/output into the project's isolated draft folder and ensure it is writable.
      if (params.outputTarget) await this.history.copy(params.outputTarget, draftFile)
      else await fs.promises.copyFile(params.sourceFile, draftFile, fs.constants.COPYFILE_EXCL)
      await ensureWritable(draftFile)
      const initialSha256 = await fileDigest(draftFile)
      if (params.outputTarget) this.service.verifyOutputCopy(params.outputTarget, initialSha256)
      const session = this.service.createEditSession({
        id: sessionId,
        projectId: params.projectId,
        eventId: params.eventId,
        itemId: params.itemId,
        sourceKind: params.sourceKind,
        sourceId: params.sourceId,
        outputId: params.outputId ?? null,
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
      this.onChanged?.(enriched)
      return enriched
    } catch (error) {
      this.stopWatcher(sessionId)
      this.lockedState.delete(sessionId)
      this.extraFilesState.delete(sessionId)
      if (insertedRecord) try { this.service.deleteEditSessionRecord(sessionId) } catch { /* ignore */ }
      if (createdDir && sessionDir) await fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {})
      if (params.cleanupItemOnFailure) try { this.service.deleteItem(params.itemId) } catch { /* ignore */ }
      throw error
    }
  }

  async startTemplateEdit(input: StartTemplateEditInput): Promise<EditSession> {
    // Validate editor availability before creating any item record in SQLite.
    await this.detector.resolve(input.editorId, this.service.editorPreference())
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
      editorId: input.editorId,
      cleanupItemOnFailure: resolved.createdItem
    })
  }

  async startAttachmentEdit(input: StartAttachmentEditInput): Promise<EditSession> {
    await this.detector.resolve(input.editorId, this.service.editorPreference())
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
      editorId: input.editorId
    })
  }

  async startOutputEdit(input: StartOutputEditInput): Promise<EditSession> {
    await this.detector.resolve(input.editorId, this.service.editorPreference())
    const resolved = this.service.resolveOutputEditTarget(input.outputId, input.versionId)
    return this.createAndLaunch({
      projectId: resolved.projectId,
      eventId: resolved.eventId,
      itemId: resolved.itemId,
      sourceKind: 'output',
      sourceId: resolved.outputId,
      outputId: resolved.outputId,
      sourceFile: resolved.sourceFile,
      fileName: resolved.originalFileName,
      editorId: input.editorId,
      outputTarget: resolved
    })
  }

  private async openReadOnlyPreview(sourceFile: string, outputTarget?: OutputFileTarget): Promise<string> {
    const previewDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'workpack-output-preview-'))
    const previewFile = path.join(previewDir, safeFileName(path.basename(sourceFile)))
    try {
      if (outputTarget) await this.history.copy(outputTarget, previewFile)
      else await fs.promises.copyFile(sourceFile, previewFile, fs.constants.COPYFILE_EXCL)
      if (outputTarget?.expectedSha256) this.service.verifyOutputCopy(outputTarget, await fileDigest(previewFile))
      await fs.promises.chmod(previewFile, 0o444).catch(() => { /* Best-effort read-only flag. */ })
      this.previewDirs.add(previewDir)
      const systemEditor = await this.detector.resolve('system')
      await this.detector.launch(systemEditor, previewFile)
      return previewFile
    } catch (error) {
      this.previewDirs.delete(previewDir)
      removePreviewDirectory(previewDir)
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
    const preference = this.service.editorPreference()
    const editor = await this.detector.resolve(input.editorId ?? current.editorId, preference)
    await ensureWritable(resolved.draftFile)
    await this.detector.launch(editor, resolved.draftFile)
    if (editor.id !== current.editorId) this.service.updateEditSessionEditor(current.id, editor.id)
    this.ensureWatcher(current)
    return this.probe(current.id)
  }

  async probe(sessionId: string): Promise<EditSession> {
    const previous = this.service.getEditSession(sessionId)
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
    const locked = hasLock || writeLocked || busy
    this.lockedState.set(sessionId, locked)
    this.extraFilesState.set(sessionId, extraFiles)
    let updated = previous
    if (exists && nextSha !== previous.currentSha256) {
      updated = this.service.updateEditSessionDigest(sessionId, nextSha)
    } else {
      updated = { ...previous, fileExists: exists, modified: nextSha !== previous.initialSha256 }
    }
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
    const sessions = this.service.listEditSessions()
    const results: EditSession[] = []
    for (const session of sessions) {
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
    if (!filePresent(chosenFile)) throw new Error(`找不到稿件 ${chosenRelative}。请重新选择。`)
    if (await isFileWriteLocked(chosenFile)) {
      throw new Error('所选稿件占用中。请在编辑器中保存并关闭稿件，再保存到项目。')
    }

    const submittingTrackedDraft = path.resolve(chosenFile) === path.resolve(resolved.draftFile)
    if (submittingTrackedDraft && !latest.modified) {
      const extraHint = extras.length ? `也可以选择草稿目录中的另存件（${extras.join('、')}）。` : ''
      throw new Error(`草稿内容未变（${resolved.draftFile}）。请按 Ctrl+S 保存后关闭文档。${extraHint}另存到其他位置的文件可在事项中上传。`)
    }

    const stagingDir = inside(resolved.projectRoot, path.join('.workpack', 'editing', `.commit-${randomUUID()}`))
    const fingerprint = fileFingerprint(chosenFile)
    if (!fingerprint) throw new Error('稿件已移动，请重新选择。')
    const targetName = normalizeDraftFileName(input.targetName, chosenBaseName)
    const stagedFile = path.join(stagingDir, targetName)
    await fs.promises.mkdir(stagingDir, { recursive: true })
    try {
      const stagedSha256 = await stageReadableCopy(chosenFile, stagedFile)
      if (submittingTrackedDraft && stagedSha256 === latest.initialSha256) {
        throw new Error(`草稿内容未变（${resolved.draftFile}）。请保存修改后重试。`)
      }
      await this.history.save(stagedFile, {
        draft: { file: chosenFile, fingerprint },
        sessionId: latest.id, itemId: latest.itemId, projectId: latest.projectId, outputId: latest.outputId,
        completePrepTask: input.completePrepTask ?? true,
        sha256: stagedSha256
      })
    } finally {
      await fs.promises.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    }

    this.stopWatcher(latest.id)
    this.lockedState.delete(latest.id)
    this.extraFilesState.delete(latest.id)

    if (fileFingerprint(chosenFile) === fingerprint) {
      await this.removeHandledFileAndPruneEmpty(chosenFile, resolved.sessionDir, resolved.projectRoot)
    }
  }

  private async stopMatchingWatchers(predicate: (session: EditSession) => boolean) {
    const closing: Array<Promise<unknown>> = []
    for (const session of this.service.listEditSessions()) {
      if (!predicate(session)) continue
      const entry = this.watchers.get(session.id)
      if (entry) {
        if (entry.timer) clearTimeout(entry.timer)
        this.watchers.delete(session.id)
        try { closing.push(Promise.resolve(entry.watcher.close())) } catch { /* Already closed. */ }
      }
      this.lockedState.delete(session.id)
      this.extraFilesState.delete(session.id)
    }
    if (closing.length) await Promise.allSettled(closing)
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
    await this.stopMatchingWatchers(session => session.sourceKind === 'attachment' && session.sourceId === attachmentId)
    this.service.removeAttachment(attachmentId)
    this.pruneWatchers()
  }

  async deleteOutputVersion(input: DeleteOutputVersionInput): Promise<void> {
    const plan = this.service.prepareDeleteOutputVersion(input)
    const attachmentIds = new Set(plan.attachmentIds)
    await this.stopMatchingWatchers(session => {
      if (session.sourceKind === 'attachment' && attachmentIds.has(session.sourceId)) return true
      if (plan.kind === 'historical') return false
      return session.outputId === plan.outputId || (session.sourceKind === 'output' && session.sourceId === plan.outputId)
    })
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

  close() {
    for (const id of [...this.watchers.keys()]) this.stopWatcher(id)
    this.lockedState.clear()
    this.extraFilesState.clear()
    for (const dir of [...this.previewDirs]) {
      removePreviewDirectory(dir)
      this.previewDirs.delete(dir)
    }
  }
}
