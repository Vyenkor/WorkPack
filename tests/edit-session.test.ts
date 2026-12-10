import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditSessionManager, isEditorLockFileName } from '../src/main/edit-session'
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
  it('recognizes MS Word, WPS, and ONLYOFFICE lock filenames', () => {
    expect(isEditorLockFileName('~$合同模板.docx')).toBe(true)
    expect(isEditorLockFileName('.~合同模板.docx')).toBe(true)
    expect(isEditorLockFileName('.~lock.合同模板.docx#')).toBe(true)
    expect(isEditorLockFileName('合同模板.docx')).toBe(false)
  })

  it('edits template via isolated project draft, saves output into project folder, and never mutates the template original', async () => {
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
      // Must NEVER pass the template original path to the external editor.
      expect(launchedFiles[0]).not.toBe(fixture.templateAssetPath)
      expect(session.modified).toBe(false)

      // Simulate Word/WPS atomic replace save (write temp file then rename over draft).
      const tempFile = path.join(path.dirname(draftFullPath), 'word-save.tmp')
      fs.writeFileSync(tempFile, Buffer.from('PROJECT-A-CUSTOMIZED-CONTRACT'))
      fs.renameSync(tempFile, draftFullPath)

      const probed = await manager.probe(session.id)
      expect(probed.modified).toBe(true)
      expect(probed.currentSha256).not.toBe(probed.initialSha256)

      // Simulate lock file detection while Word/WPS holds the document open.
      const lockFile = path.join(path.dirname(draftFullPath), '~$合同模板.docx')
      fs.writeFileSync(lockFile, 'lock')
      expect((await manager.probe(session.id)).locked).toBe(true)
      fs.unlinkSync(lockFile)
      expect((await manager.probe(session.id)).locked).toBe(false)

      // Commit the edited draft into the project's event item folder.
      await manager.commit({ sessionId: session.id, completePrepTask: true })

      // Draft directory is cleaned up and DB session is removed.
      expect(fs.existsSync(path.dirname(draftFullPath))).toBe(false)
      expect(service.listEditSessions()).toHaveLength(0)

      // New edited file is saved inside the project folder as a distinct attachment (does not overwrite earlier file).
      const after = service.snapshot()
      const item = after.projects[0].events[0].items[0]
      expect(item.attachments).toHaveLength(2)
      const savedAttachment = item.attachments[1]
      const savedFullPath = path.join(fixture.projectFolder, savedAttachment.path)
      expect(fs.readFileSync(savedFullPath, 'utf8')).toBe('PROJECT-A-CUSTOMIZED-CONTRACT')
      expect(item.tasks.find(task => task.position === 0)?.done).toBe(true)

      // Template original remains byte-for-byte identical.
      expect(await fileDigest(fixture.templateAssetPath)).toBe(originalTemplateHash)
    } finally {
      manager.close()
    }
  })

  it('starts a project edit from File Library by creating or reusing the event item and rolls back if editor launch fails', async () => {
    const fixture = makeFixture()
    const secondTemplateSource = path.join(root, '验收单.docx')
    fs.writeFileSync(secondTemplateSource, Buffer.from('ACCEPTANCE-TEMPLATE'))
    service.saveLibraryFile({ name: '现场验收单', purpose: '验收用' })
    const secondTemplateId = service.snapshot().templates.find(t => t.name === '现场验收单')!.id
    service.importLibraryFile(secondTemplateId, [secondTemplateSource])

    const failingDetector = new EditorDetector({
      openWithSystem: async () => { throw new Error('编辑器启动失败') }
    })
    const failingManager = new EditSessionManager(service, failingDetector)
    await expect(failingManager.startTemplateEdit({ eventId: fixture.eventId, templateId: secondTemplateId })).rejects.toThrow('编辑器启动失败')
    // Created item and draft session must both be rolled back cleanly.
    expect(service.snapshot().projects[0].events[0].items).toHaveLength(1)
    expect(service.listEditSessions()).toHaveLength(0)
    failingManager.close()

    const okDetector = new EditorDetector({ openWithSystem: async () => {} })
    const okManager = new EditSessionManager(service, okDetector)
    try {
      const session = await okManager.startTemplateEdit({ eventId: fixture.eventId, templateId: secondTemplateId, fileName: '项目A验收单' })
      expect(session.fileName).toBe('项目A验收单.docx')
      expect(service.snapshot().projects[0].events[0].items).toHaveLength(2)
      await okManager.discard(session.id)
      expect(service.listEditSessions()).toHaveLength(0)
    } finally {
      okManager.close()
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

    // Reopen service (simulating WorkPack restart).
    service = new WorkPackService(dataDir, undefined, { projectRoot })
    const reopenedManager = new EditSessionManager(service, detector)
    try {
      const recovered = await reopenedManager.probeAll()
      expect(recovered).toHaveLength(1)
      expect(recovered[0].id).toBe(session.id)
      expect(recovered[0].modified).toBe(true)

      // Queue a deferred cleanup and verify next launch cleans it.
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

  it('supports editing an isolated copy of an existing attachment without mutating the original attachment', async () => {
    const fixture = makeFixture()
    const attachment = service.snapshot().projects[0].events[0].items[0].attachments[0]
    const attachmentFullPath = path.join(fixture.projectFolder, attachment.path)
    const originalAttachmentHash = await fileDigest(attachmentFullPath)

    const onChanged = vi.fn()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector, onChanged)
    try {
      const session = await manager.startAttachmentEdit({ attachmentId: attachment.id })
      const draftFullPath = path.join(fixture.projectFolder, session.draftPath)
      fs.writeFileSync(draftFullPath, Buffer.from('REVISED-ATTACHMENT-COPY'))
      await manager.probe(session.id)
      await manager.commit({ sessionId: session.id })

      expect(onChanged).toHaveBeenCalled()
      expect(await fileDigest(attachmentFullPath)).toBe(originalAttachmentHash)
      expect(service.snapshot().projects[0].events[0].items[0].attachments).toHaveLength(2)
    } finally {
      manager.close()
    }
  })
})
