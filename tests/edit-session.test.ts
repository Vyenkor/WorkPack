import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditSessionManager, isEditorLockFileName, normalizeDraftFileName } from '../src/main/edit-session'
import { EditorDetector } from '../src/main/editor-detector'
import { WorkPackService } from '../src/main/service'
import { fileDigest } from '../src/main/storage'

let root: string
let dataDir: string
let projectRoot: string
let service: WorkPackService

function makeFixture() {
  const sourceTemplate = path.join(root, '合同模板.docx')
  fs.writeFileSync(sourceTemplate, Buffer.from('TEMPLATE-ORIGINAL-CONTENT-V1'))

  service.saveLibraryFile({ name: '交付合同', purpose: '合同模板' })
  const templateId = service.snapshot().templates[0].id
  service.importLibraryFile(templateId, [sourceTemplate])

  const projectId = service.saveProject({ name: '测试项目A', customer: '客户甲', contact: '', owner: '张三', note: '' })
  const eventId = service.createLibraryEvent({ projectId, templateIds: [templateId], name: '设备交付', date: '2026-12-09', owner: '张三' })
  const snapshot = service.snapshot()
  const project = snapshot.projects[0]
  const item = project.events[0].items[0]
  const templateAssetPath = path.join(service.templateRoot, snapshot.templates[0].assets[0].path)
  return { templateId, projectId, eventId, itemId: item.id, projectFolder: project.folder, templateAssetPath }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-edit-session-'))
  dataDir = path.join(root, 'data')
  projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot, { recursive: true })
  service = new WorkPackService(dataDir, undefined, { projectRoot })
})

afterEach(() => {
  service?.close()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('EditSessionManager', () => {
  it('recognizes MS Word, WPS, and ONLYOFFICE lock filenames and preserves source extensions on rename', () => {
    expect(isEditorLockFileName('~$合同模板.docx')).toBe(true)
    expect(isEditorLockFileName('.~合同模板.docx')).toBe(true)
    expect(isEditorLockFileName('.~lock.合同模板.docx#')).toBe(true)
    expect(isEditorLockFileName('合同模板.docx')).toBe(false)

    expect(normalizeDraftFileName('项目A合同', '合同模板.docx')).toBe('项目A合同.docx')
    expect(normalizeDraftFileName('项目A合同.DOCX', '合同模板.docx')).toBe('项目A合同.docx')
    expect(normalizeDraftFileName('项目A合同 v1.2', '合同模板.docx')).toBe('项目A合同 v1.2.docx')
    expect(() => normalizeDraftFileName('项目A合同.pdf', '合同模板.docx')).toThrow(/保留源格式（\.docx）/)
    expect(() => normalizeDraftFileName('项目A合同.txt', '合同模板.docx')).toThrow(/保留源格式（\.docx）/)
    expect(() => normalizeDraftFileName('.docx', '合同模板.docx')).toThrow(/文件名不能为空/)
  })

  it('edits template via isolated project draft, blocks locked/unsaved commits, saves searchable output, and preserves template original', async () => {
    const fixture = makeFixture()
    const originalTemplateHash = await fileDigest(fixture.templateAssetPath)
    const launchedFiles: string[] = []

    const detector = new EditorDetector({
      openWithSystem: async filePath => { launchedFiles.push(filePath) }
    })
    const manager = new EditSessionManager(service, detector, undefined, { debounceMs: 50 })
    try {
      const session = await manager.startTemplateEdit({ itemId: fixture.itemId })
      expect(launchedFiles).toHaveLength(1)
      const draftFullPath = path.join(fixture.projectFolder, session.draftPath)
      expect(launchedFiles[0]).toBe(draftFullPath)
      expect(session.draftFullPath).toBe(draftFullPath)
      expect(launchedFiles[0]).not.toBe(fixture.templateAssetPath)
      expect(session.modified).toBe(false)

      // 1. Attempting to commit before any external save (or after Save-As to another file) must fail cleanly.
      const saveAsExtra = path.join(path.dirname(draftFullPath), '另存副本.docx')
      fs.writeFileSync(saveAsExtra, Buffer.from('SAVED-ELSEWHERE'))
      await expect(manager.commit({ sessionId: session.id, completePrepTask: true }))
        .rejects.toThrow(new RegExp(path.basename(draftFullPath)))
      fs.unlinkSync(saveAsExtra)
      expect(service.listEditSessions()).toHaveLength(1)
      expect(service.snapshot().projects[0].events[0].items[0].tasks[0].done).toBe(false)
      expect(service.snapshot().outputs).toHaveLength(0)

      // 2. Simulate Word/WPS atomic replace save while lock file is still held.
      const lockFile = path.join(path.dirname(draftFullPath), '~$合同模板.docx')
      fs.writeFileSync(lockFile, 'lock')
      const tempFile = path.join(path.dirname(draftFullPath), 'word-save.tmp')
      fs.writeFileSync(tempFile, Buffer.from('PROJECT-A-CUSTOMIZED-CONTRACT'))
      fs.renameSync(tempFile, draftFullPath)

      const lockedProbe = await manager.probe(session.id)
      expect(lockedProbe.locked).toBe(true)
      expect(lockedProbe.modified).toBe(true)

      // Attempting to commit while document is locked MUST fail and keep draft/session/task intact.
      await expect(manager.commit({ sessionId: session.id, completePrepTask: true }))
        .rejects.toThrow(/打开或处于占用状态/)
      expect(fs.existsSync(draftFullPath)).toBe(true)
      expect(service.listEditSessions()).toHaveLength(1)
      expect(service.snapshot().projects[0].events[0].items[0].tasks[0].done).toBe(false)
      expect(service.snapshot().outputs).toHaveLength(0)

      // 3. Release lock file and commit successfully.
      fs.unlinkSync(lockFile)
      expect((await manager.probe(session.id)).locked).toBe(false)
      await manager.commit({ sessionId: session.id, completePrepTask: true })

      // Draft directory is cleaned up and DB session is removed.
      expect(fs.existsSync(path.dirname(draftFullPath))).toBe(false)
      expect(service.listEditSessions()).toHaveLength(0)

      // New edited file is saved inside project folder AND registered in snapshot.outputs.
      const after = service.snapshot()
      const item = after.projects[0].events[0].items[0]
      expect(item.attachments).toHaveLength(2)
      const savedAttachment = item.attachments[1]
      const savedFullPath = path.join(fixture.projectFolder, savedAttachment.path)
      expect(fs.readFileSync(savedFullPath, 'utf8')).toBe('PROJECT-A-CUSTOMIZED-CONTRACT')
      expect(item.tasks.find(task => task.position === 0)?.done).toBe(true)

      expect(after.outputs).toHaveLength(1)
      const output = after.outputs[0]
      expect(output.projectId).toBe(fixture.projectId)
      expect(output.eventId).toBe(fixture.eventId)
      expect(output.itemId).toBe(fixture.itemId)
      expect(output.attachmentId).toBe(savedAttachment.id)
      expect(output.currentVersion).toBe(1)
      expect(output.exists).toBe(true)
      expect(service.outputPath(output.id)).toBe(savedFullPath)

      // Updating event date keeps output path valid.
      service.updateEvent({ id: fixture.eventId, projectId: fixture.projectId, name: '设备交付', date: '2026-12-10', owner: '张三' })
      expect(service.snapshot().outputs[0].exists).toBe(true)
      expect(fs.readFileSync(service.outputPath(output.id), 'utf8')).toBe('PROJECT-A-CUSTOMIZED-CONTRACT')

      // Template original remains byte-for-byte identical.
      expect(await fileDigest(fixture.templateAssetPath)).toBe(originalTemplateHash)
    } finally {
      manager.close()
    }
  })

  it('rolls back newly created item and tasks when editor detection or rename validation fails from File Library', async () => {
    const fixture = makeFixture()
    const secondTemplateSource = path.join(root, '验收单.docx')
    fs.writeFileSync(secondTemplateSource, Buffer.from('ACCEPTANCE-TEMPLATE'))
    service.saveLibraryFile({ name: '现场验收单', purpose: '验收用' })
    const secondTemplateId = service.snapshot().templates.find(t => t.name === '现场验收单')!.id
    service.importLibraryFile(secondTemplateId, [secondTemplateSource])

    // 1. Unavailable editor chosen from File Library must fail BEFORE leaving any item or task behind.
    const unavailableDetector = new EditorDetector({
      platform: 'win32',
      env: {},
      existsFile: () => false,
      queryRegistry: async () => null
    })
    const unavailableManager = new EditSessionManager(service, unavailableDetector)
    await expect(unavailableManager.startTemplateEdit({
      eventId: fixture.eventId,
      templateId: secondTemplateId,
      editorId: 'wps'
    })).rejects.toThrow(/WPS Office 文字 当前不可用/)
    expect(service.snapshot().projects[0].events[0].items).toHaveLength(1)
    expect(service.listEditSessions()).toHaveLength(0)
    unavailableManager.close()

    // 2. Mismatched extension (.pdf for .docx) must also roll back any created item.
    const okDetector = new EditorDetector({ openWithSystem: async () => {} })
    const okManager = new EditSessionManager(service, okDetector)
    try {
      await expect(okManager.startTemplateEdit({
        eventId: fixture.eventId,
        templateId: secondTemplateId,
        fileName: '项目A验收单.pdf'
      })).rejects.toThrow(/保留源格式（\.docx）/)
      expect(service.snapshot().projects[0].events[0].items).toHaveLength(1)
      expect(service.listEditSessions()).toHaveLength(0)

      // 3. Valid name succeeds and creates the item + session.
      const session = await okManager.startTemplateEdit({ eventId: fixture.eventId, templateId: secondTemplateId, fileName: '项目A验收单' })
      expect(session.fileName).toBe('项目A验收单.docx')
      expect(service.snapshot().projects[0].events[0].items).toHaveLength(2)
      await okManager.discard(session.id)
      expect(service.listEditSessions()).toHaveLength(0)
    } finally {
      okManager.close()
    }
  })

  it('preserves draft files on disk when deleting an item that has an active edit session', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector)
    try {
      const session = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const draftFullPath = path.join(fixture.projectFolder, session.draftPath)
      fs.writeFileSync(draftFullPath, Buffer.from('UNSAVED-USER-DRAFT'))

      service.deleteItem(fixture.itemId)
      manager.pruneWatchers()

      expect(service.listEditSessions()).toHaveLength(0)
      // Draft file on disk MUST remain preserved rather than silently destroyed.
      expect(fs.existsSync(draftFullPath)).toBe(true)
      expect(fs.readFileSync(draftFullPath, 'utf8')).toBe('UNSAVED-USER-DRAFT')
    } finally {
      manager.close()
    }
  })

  it('persists uncommitted edit sessions across restart and cleans deferred draft folders on recovery', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector)
    const session = await manager.startTemplateEdit({ itemId: fixture.itemId })
    const draftFullPath = path.join(fixture.projectFolder, session.draftPath)
    fs.writeFileSync(draftFullPath, Buffer.from('EDITED-BEFORE-RESTART'))
    manager.close()
    service.close()

    service = new WorkPackService(dataDir, undefined, { projectRoot })
    const reopenedManager = new EditSessionManager(service, detector)
    try {
      const recovered = await reopenedManager.probeAll()
      expect(recovered).toHaveLength(1)
      expect(recovered[0].id).toBe(session.id)
      expect(recovered[0].modified).toBe(true)

      const strayDir = path.join(fixture.projectFolder, '.workpack', 'editing', 'stray-session')
      fs.mkdirSync(strayDir, { recursive: true })
      fs.writeFileSync(path.join(strayDir, 'leftover.docx'), 'tmp')
      service.queueDraftCleanup(fixture.projectFolder, strayDir)
      reopenedManager.close()
      service.close()

      service = new WorkPackService(dataDir, undefined, { projectRoot })
      expect(fs.existsSync(strayDir)).toBe(false)
    } finally {
      reopenedManager.close()
    }
  })

  it('keeps independent same-name outputs separate and only bumps version via explicit startOutputEdit', async () => {
    const fixture = makeFixture()
    const onChanged = vi.fn()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector, onChanged)
    try {
      // Create two independent outputs from the same template -> must stay two separate V1 outputs.
      const firstSession = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, firstSession.draftPath), Buffer.from('OUTPUT-FIRST-V1'))
      await manager.commit({ sessionId: firstSession.id })

      const secondSession = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, secondSession.draftPath), Buffer.from('OUTPUT-SECOND-V1'))
      await manager.commit({ sessionId: secondSession.id })

      const twoOutputs = service.snapshot().outputs
      expect(twoOutputs).toHaveLength(2)
      expect(twoOutputs.map(output => output.currentVersion)).toEqual([1, 1])
      expect(twoOutputs[0].id).not.toBe(twoOutputs[1].id)
      expect(fs.readFileSync(service.outputPath(twoOutputs[0].id), 'utf8')).toBe('OUTPUT-FIRST-V1')
      expect(fs.readFileSync(service.outputPath(twoOutputs[1].id), 'utf8')).toBe('OUTPUT-SECOND-V1')

      const firstV1Path = path.join(fixture.projectFolder, twoOutputs[0].path)
      const firstV1Hash = await fileDigest(firstV1Path)

      // Explicitly edit a new version of the first output -> only the first bumps to V2; V1 file stays intact.
      const v2Session = await manager.startOutputEdit({ outputId: twoOutputs[0].id })
      expect(v2Session.outputId).toBe(twoOutputs[0].id)
      fs.writeFileSync(path.join(fixture.projectFolder, v2Session.draftPath), Buffer.from('OUTPUT-FIRST-V2'))
      await manager.commit({ sessionId: v2Session.id })

      expect(onChanged).toHaveBeenCalled()
      expect(await fileDigest(firstV1Path)).toBe(firstV1Hash)
      const after = service.snapshot().outputs
      expect(after).toHaveLength(2)
      const updatedFirst = after.find(output => output.id === twoOutputs[0].id)!
      const unchangedSecond = after.find(output => output.id === twoOutputs[1].id)!
      expect(updatedFirst.currentVersion).toBe(2)
      expect(unchangedSecond.currentVersion).toBe(1)
      expect(fs.readFileSync(service.outputPath(updatedFirst.id), 'utf8')).toBe('OUTPUT-FIRST-V2')
      expect(fs.readFileSync(service.outputPath(unchangedSecond.id), 'utf8')).toBe('OUTPUT-SECOND-V1')
    } finally {
      manager.close()
    }
  })

  it('requires explicit selection when secondary Save-As exists in draft dir and preserves unsubmitted files', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector)
    try {
      const session = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const draftFullPath = path.join(fixture.projectFolder, session.draftPath)
      const sessionDir = path.dirname(draftFullPath)

      // Step 1: modify original tracked draft (so modified === true).
      fs.writeFileSync(draftFullPath, Buffer.from('MODIFIED-ORIGINAL-DRAFT'))
      // Step 2: Save-As a newer copy into the SAME draft directory.
      const saveAsPath = path.join(sessionDir, '合同模板-最新稿.docx')
      fs.writeFileSync(saveAsPath, Buffer.from('LATEST-SAVE-AS-DRAFT'))

      const probed = await manager.probe(session.id)
      expect(probed.modified).toBe(true)
      expect(probed.extraFiles).toEqual(['合同模板-最新稿.docx'])

      // Committing without explicit selection MUST fail and keep BOTH files + session intact.
      await expect(manager.commit({ sessionId: session.id })).rejects.toThrow(/合同模板-最新稿\.docx/)
      expect(fs.existsSync(draftFullPath)).toBe(true)
      expect(fs.existsSync(saveAsPath)).toBe(true)
      expect(service.listEditSessions()).toHaveLength(1)

      // Committing the explicitly selected Save-As copy succeeds and preserves the unsubmitted original draft.
      await manager.commit({ sessionId: session.id, selectedFile: '合同模板-最新稿.docx' })
      expect(service.listEditSessions()).toHaveLength(0)
      const output = service.snapshot().outputs[0]
      expect(output.name).toBe('合同模板-最新稿')
      expect(fs.readFileSync(service.outputPath(output.id), 'utf8')).toBe('LATEST-SAVE-AS-DRAFT')
      expect(fs.existsSync(draftFullPath)).toBe(true)
      expect(fs.readFileSync(draftFullPath, 'utf8')).toBe('MODIFIED-ORIGINAL-DRAFT')
    } finally {
      manager.close()
    }
  })

  it('opens registered outputs via an isolated read-only preview copy without mutating registered version bytes', async () => {
    const fixture = makeFixture()
    const openedPaths: string[] = []
    const detector = new EditorDetector({
      openWithSystem: async filePath => { openedPaths.push(filePath) }
    })
    const manager = new EditSessionManager(service, detector)
    let previewFile = ''
    try {
      const session = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, session.draftPath), Buffer.from('REGISTERED-V1-BYTES'))
      await manager.commit({ sessionId: session.id })

      const output = service.snapshot().outputs[0]
      const registeredPath = service.outputPath(output.id)
      const registeredHash = await fileDigest(registeredPath)

      previewFile = await manager.openOutputPreview(output.id)
      expect(openedPaths.at(-1)).toBe(previewFile)
      expect(previewFile).not.toBe(registeredPath)
      expect(fs.readFileSync(previewFile, 'utf8')).toBe('REGISTERED-V1-BYTES')

      // Even if a viewer forces a write on the preview copy, the registered output stays untouched.
      fs.chmodSync(previewFile, 0o666)
      fs.writeFileSync(previewFile, Buffer.from('TAMPERED-PREVIEW'))
      expect(await fileDigest(registeredPath)).toBe(registeredHash)
      expect(service.snapshot().outputs[0].sha256).toBe(registeredHash)
      expect(service.snapshot().outputs[0].currentVersion).toBe(1)
    } finally {
      manager.close()
    }
    expect(fs.existsSync(path.dirname(previewFile))).toBe(false)
  })
})
