import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { CommitEditSessionInput, EditSession, ReopenEditSessionInput, StartAttachmentEditInput, StartTemplateEditInput } from '../shared/model'
import { EditorDetector } from './editor-detector'
import { inside, safeFileName, type WorkPackService } from './service'
import { fileDigest } from './storage'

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

function directoryHasLockFile(directory: string): boolean {
  try {
    return fs.readdirSync(directory).some(isEditorLockFileName)
  } catch {
    return false
  }
}

function filePresent(filePath: string): boolean {
  try { return fs.statSync(filePath).isFile() } catch { return false }
}

function normalizeDraftFileName(requested: string | undefined, fallbackOriginal: string): string {
  const base = safeFileName(path.basename(fallbackOriginal))
  if (!requested?.trim()) return base
  const ext = path.extname(base)
  const trimmed = requested.trim()
  const withExt = ext && !path.extname(trimmed) ? `${trimmed}${ext}` : trimmed
  return safeFileName(withExt)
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
      return await fileDigest(destination)
    } catch (error) {
      await fs.promises.rm(destination, { force: true }).catch(() => {})
      if (isBusyError(error)) {
        if (attempt + 1 < DIGEST_RETRY_COUNT) { await sleep(DIGEST_RETRY_DELAY_MS); continue }
        throw new Error('文件仍在外部编辑器中打开，请先保存并关闭该文档后再保存到项目')
      }
      throw error
    }
  }
  throw new Error('文件仍在外部编辑器中打开，请先保存并关闭该文档后再保存到项目')
}

interface WatchEntry {
  watcher: fs.FSWatcher
  timer?: ReturnType<typeof setTimeout>
}

export class EditSessionManager {
  private readonly watchers = new Map<string, WatchEntry>()
  private readonly lockedState = new Map<string, boolean>()
  private readonly debounceMs: number

  constructor(
    private service: WorkPackService,
    private readonly detector: EditorDetector,
    private readonly onChanged?: (session: EditSession) => void,
    options: { debounceMs?: number } = {}
  ) {
    this.debounceMs = options.debounceMs ?? WATCH_DEBOUNCE_MS
  }

  rebindService(nextService: WorkPackService) {
    this.close()
    this.service = nextService
    this.restoreWatchers()
  }

  restoreWatchers() {
    for (const session of this.service.listEditSessions()) {
      this.ensureWatcher(session)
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
    return { ...session, locked: this.lockedState.get(session.id) ?? session.locked }
  }

  private async createAndLaunch(params: {
    projectId: string
    eventId: string
    itemId: string
    sourceKind: 'template' | 'attachment'
    sourceId: string
    sourceFile: string
    fileName: string
    editorId?: string
    cleanupItemOnFailure?: boolean
  }): Promise<EditSession> {
    const projectRoot = this.service.projectPath(params.projectId)
    const sessionId = randomUUID()
    const editingRoot = inside(projectRoot, path.join('.workpack', 'editing'))
    const sessionDir = inside(projectRoot, path.join('.workpack', 'editing', sessionId))
    const safeName = normalizeDraftFileName(params.fileName, path.basename(params.sourceFile))
    const draftFile = inside(projectRoot, path.join('.workpack', 'editing', sessionId, safeName))
    const draftRelativePath = path.relative(projectRoot, draftFile)

    const preference = this.service.editorPreference()
    const editor = await this.detector.resolve(params.editorId, preference)

    let createdDir = false
    let insertedRecord = false
    try {
      await fs.promises.mkdir(editingRoot, { recursive: true })
      await fs.promises.mkdir(sessionDir, { recursive: false })
      createdDir = true
      // Strictly read-only copy from template/attachment into the project's isolated draft folder.
      await fs.promises.copyFile(params.sourceFile, draftFile, fs.constants.COPYFILE_EXCL)
      const initialSha256 = await fileDigest(draftFile)
      const session = this.service.createEditSession({
        id: sessionId,
        projectId: params.projectId,
        eventId: params.eventId,
        itemId: params.itemId,
        sourceKind: params.sourceKind,
        sourceId: params.sourceId,
        fileName: safeName,
        draftPath: draftRelativePath,
        editorId: editor.id,
        initialSha256
      })
      insertedRecord = true
      await this.detector.launch(editor, draftFile)
      this.lockedState.set(session.id, directoryHasLockFile(sessionDir))
      this.ensureWatcher(session)
      const enriched = this.enrichSession(session)
      this.onChanged?.(enriched)
      return enriched
    } catch (error) {
      this.stopWatcher(sessionId)
      this.lockedState.delete(sessionId)
      if (insertedRecord) try { this.service.deleteEditSessionRecord(sessionId) } catch { /* ignore */ }
      if (createdDir) await fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {})
      if (params.cleanupItemOnFailure) try { this.service.deleteItem(params.itemId) } catch { /* ignore */ }
      throw error
    }
  }

  async startTemplateEdit(input: StartTemplateEditInput): Promise<EditSession> {
    const resolved = this.service.resolveTemplateEditTarget(input)
    return this.createAndLaunch({
      projectId: resolved.projectId,
      eventId: resolved.eventId,
      itemId: resolved.itemId,
      sourceKind: 'template',
      sourceId: resolved.templateId,
      sourceFile: resolved.sourceFile,
      fileName: input.fileName ?? resolved.originalFileName,
      editorId: input.editorId,
      cleanupItemOnFailure: resolved.createdItem
    })
  }

  async startAttachmentEdit(input: StartAttachmentEditInput): Promise<EditSession> {
    const resolved = this.service.resolveAttachmentEditTarget(input.attachmentId)
    return this.createAndLaunch({
      projectId: resolved.projectId,
      eventId: resolved.eventId,
      itemId: resolved.itemId,
      sourceKind: 'attachment',
      sourceId: resolved.attachmentId,
      sourceFile: resolved.sourceFile,
      fileName: resolved.originalFileName,
      editorId: input.editorId
    })
  }

  async reopen(input: ReopenEditSessionInput): Promise<EditSession> {
    const current = this.service.getEditSession(input.sessionId)
    const resolved = this.resolveDraftFile(current)
    if (!resolved || !filePresent(resolved.draftFile)) throw new Error('草稿文件已丢失，请放弃该草稿后重新发起编辑')
    const preference = this.service.editorPreference()
    const editor = await this.detector.resolve(input.editorId ?? current.editorId, preference)
    await this.detector.launch(editor, resolved.draftFile)
    if (editor.id !== current.editorId) this.service.updateEditSessionEditor(current.id, editor.id)
    this.ensureWatcher(current)
    return this.probe(current.id)
  }

  async probe(sessionId: string): Promise<EditSession> {
    const previous = this.service.getEditSession(sessionId)
    const previousLocked = this.lockedState.get(sessionId) ?? false
    const resolved = this.resolveDraftFile(previous)
    if (!resolved) {
      const missing: EditSession = { ...previous, fileExists: false, locked: false }
      this.lockedState.set(sessionId, false)
      return missing
    }
    const exists = filePresent(resolved.draftFile)
    const hasLock = exists && directoryHasLockFile(resolved.sessionDir)
    let nextSha = previous.currentSha256
    let busy = false
    if (exists) {
      const digest = await digestWithRetry(resolved.draftFile)
      if (digest.sha256) nextSha = digest.sha256
      busy = digest.busy
    }
    const locked = hasLock || busy
    this.lockedState.set(sessionId, locked)
    let updated = previous
    if (exists && nextSha !== previous.currentSha256) {
      updated = this.service.updateEditSessionDigest(sessionId, nextSha)
    } else {
      updated = { ...previous, fileExists: exists, modified: nextSha !== previous.initialSha256 }
    }
    const enriched: EditSession = { ...updated, fileExists: exists, locked }
    if (
      enriched.currentSha256 !== previous.currentSha256 ||
      enriched.fileExists !== previous.fileExists ||
      enriched.locked !== previousLocked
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
    const session = this.service.getEditSession(input.sessionId)
    const resolved = this.resolveDraftFile(session)
    if (!resolved || !filePresent(resolved.draftFile)) throw new Error('草稿文件不存在，无法保存到项目')

    const stagingDir = inside(resolved.projectRoot, path.join('.workpack', 'editing', `.commit-${randomUUID()}`))
    const targetName = normalizeDraftFileName(input.targetName, session.fileName)
    const stagedFile = path.join(stagingDir, targetName)
    await fs.promises.mkdir(stagingDir, { recursive: true })
    try {
      await stageReadableCopy(resolved.draftFile, stagedFile)
      this.service.commitEditSession(session.id, stagedFile, {
        completePrepTask: input.completePrepTask ?? true
      })
    } finally {
      await fs.promises.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    }

    this.stopWatcher(session.id)
    this.lockedState.delete(session.id)
    try {
      await fs.promises.rm(resolved.sessionDir, { recursive: true, force: true })
    } catch {
      this.service.queueDraftCleanup(resolved.projectRoot, resolved.sessionDir)
    }
  }

  async discard(sessionId: string): Promise<void> {
    const session = this.service.getEditSession(sessionId)
    const resolved = this.resolveDraftFile(session)
    this.stopWatcher(sessionId)
    this.lockedState.delete(sessionId)
    this.service.deleteEditSessionRecord(sessionId)
    if (resolved && fs.existsSync(resolved.sessionDir)) {
      try {
        await fs.promises.rm(resolved.sessionDir, { recursive: true, force: true })
      } catch {
        this.service.queueDraftCleanup(resolved.projectRoot, resolved.sessionDir)
      }
    }
  }

  close() {
    for (const id of [...this.watchers.keys()]) this.stopWatcher(id)
    this.lockedState.clear()
  }
}
