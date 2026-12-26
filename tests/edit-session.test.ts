import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditSessionManager, isEditorLockFileName, normalizeDraftFileName } from '../src/main/edit-session'
import { EditorDetector } from '../src/main/editor-detector'
import { currentSchemaVersion, WorkPackService, libraryDatabaseFile, numberedFileName } from '../src/main/service'
import { createWorkspaceBackup, backupIndexName, backupDatabaseName } from '../src/main/workspace-backup'
import Database from 'better-sqlite3'
import { GitOutputStore } from '../src/main/git-output-store'
import { developmentGit, OutputHistory } from '../src/main/output-history'
import { outputExportName } from '../src/main/output-export-name'
import { fileDigest } from '../src/main/storage'
import { listRetainedCopies } from '../src/main/retained-copies'
import { finalVersion, formatOutputVersion } from '../src/shared/model'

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

afterEach(async () => {
  vi.restoreAllMocks()
  try {
    service?.close()
  } finally {
    if (root) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

async function startDraftBeforeRestart(itemId: string, detector: EditorDetector, content?: string) {
  const manager = new EditSessionManager(service, detector)
  try {
    const draft = await manager.startTemplateEdit({ itemId })
    if (content !== undefined) fs.writeFileSync(draft.draftFullPath, content)
    return draft
  } finally { manager.close() }
}

function removeVersionTableFromBackup(file: string) {
  const db = new Database(file)
  try {
    db.exec('DROP TABLE output_versions')
  } finally { db.close() }
}

// Build pre-Git, one-file-per-version fixtures for the migration and relocation tests.
function legacyManager(detector: EditorDetector) {
  const manager = new EditSessionManager(service, detector)
  vi.spyOn(manager.history, 'save').mockImplementation(async (file, input) => {
    const outputId = input.outputId ?? randomUUID()
    const version = (service.listOutputs().find(row => row.id === outputId)?.currentVersion ?? 0) + 1
    service.recordOutput(file, { ...input, outputId, version })
    return version
  })
  return manager
}

// Pause after resolving the source and before copying the file, so removal
// races exercise the same ownership checks regardless of editor discovery.
function pauseDraftCopy() {
  let release!: () => void, ready!: () => void
  const gate = new Promise<void>(r => { release = r })
  const preparing = new Promise<void>(r => { ready = r })
  const copyFile = fs.promises.copyFile
  const copy = vi.spyOn(fs.promises, 'copyFile').mockImplementationOnce(async (...args) => {
    ready()
    await gate
    return copyFile(...args)
  })
  return { release, preparing, copy }
}

// These scenarios launch real Git processes and Windows file-lock probes for multiple versions.
describe('EditSessionManager', { timeout: 30_000 }, () => {
  it('keeps export names safe, recognizable and within the Windows component limit', () => {
    expect(outputExportName('项目甲', '交付', '客户签字稿.PDF', 2)).toBe('WP_项目甲_交付_客户签字稿_V2.PDF')
    expect(outputExportName('项目/甲', '交付:验收', '原稿.docx', 1)).toBe('WP_项目_甲_交付_验收_原稿_V1.docx')
    const long = outputExportName('项目'.repeat(80), '事项'.repeat(80), '中文😀'.repeat(100) + '.docx', 123)
    expect(long.length).toBeLessThanOrEqual(247)
    expect(long).toMatch(/_V123\.docx$/)
    expect(long).not.toContain('\ufffd')
    expect(long).not.toMatch(/[\uD800-\uDFFF]/u)
    expect(numberedFileName(long, 9999).length).toBeLessThanOrEqual(255)
  })
  it('backs up relocated and removed workspace records, templates, drafts and verified Git history', async () => {
    const { itemId, projectFolder, projectId, templateId } = makeFixture()
    const relocated = path.join(root, '异地项目')
    fs.renameSync(projectFolder, relocated)
    service.relocateProject(projectId, relocated)
    const templates = path.join(root, '外置模板')
    fs.renameSync(service.templateRoot, templates)
    service.templateRoot = templates
    const git = developmentGit()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const source = path.join(root, '签收.docx'), signed = path.join(root, '签字.pdf')
      fs.writeFileSync(source, 'original')
      fs.writeFileSync(signed, 'signed')
      await manager.history.importFile(itemId, null, source)
      const output = service.listOutputs()[0], first = output.versions[0]
      await manager.history.setFinal({ outputId: output.id, versionId: first.id, expectedFinalId: null })
      await manager.history.importFile(itemId, output.id, signed)
      const current = service.listOutputs()[0]
      await manager.history.removeRecord({ kind: 'item', targetId: itemId })
      const secondId = service.createLibraryEvent({ projectId, templateIds: [templateId], name: '补办' })
      const draft = await manager.startTemplateEdit({ eventId: secondId, templateId })
      fs.writeFileSync(path.join(path.dirname(draft.draftFullPath), '~$lock.docx'), 'ignore')
      const extra = path.join('.workpack', 'editing', randomUUID(), '保留稿.docx')
      fs.mkdirSync(path.dirname(path.join(relocated, extra)))
      fs.writeFileSync(path.join(relocated, extra), 'retained')
      fs.writeFileSync(path.join(relocated, '私人文件.txt'), 'exclude')
      fs.writeFileSync(path.join(templates, '未登记.txt'), 'exclude')
      fs.writeFileSync(path.join(relocated, '.workpack', 'outputs-repo', 'unrelated.txt'), 'exclude')
      service.db.pragma('wal_autocheckpoint = 0')
      service.saveDocumentTask({ itemId: draft.itemId, name: '最后一条待办' })
      const backup = await createWorkspaceBackup(service, git, root)
      expect(backup.projects).toBe(1)
      const index = JSON.parse(fs.readFileSync(path.join(backup.folder, backupIndexName), 'utf8'))
      expect(index.files).toHaveLength(backup.files)
      expect(index.projects[0].id).toBe(projectId)
      const folder = path.join(backup.folder, 'projects', projectId)
      expect(fs.existsSync(path.join(folder, '私人文件.txt'))).toBe(false)
      expect(fs.existsSync(path.join(folder, '.workpack', 'outputs-repo', 'unrelated.txt'))).toBe(false)
      expect(fs.existsSync(path.join(backup.folder, 'templates', '未登记.txt'))).toBe(false)
      expect(fs.existsSync(path.join(folder, path.dirname(draft.draftPath), '~$lock.docx'))).toBe(false)
      expect(fs.readFileSync(path.join(folder, extra), 'utf8')).toBe('retained')
      expect(fs.readFileSync(path.join(folder, draft.draftPath), 'utf8')).toBe('TEMPLATE-ORIGINAL-CONTENT-V1')
      expect(fs.readFileSync(path.join(backup.folder, 'templates', templateId, '合同模板.docx'), 'utf8')).toBe('TEMPLATE-ORIGINAL-CONTENT-V1')
      expect(fs.readFileSync(path.join(folder, current.path), 'utf8')).toBe('signed')
      expect(fs.existsSync(path.join(backup.folder, libraryDatabaseFile))).toBe(false)
      const saved = new Database(path.join(backup.folder, backupDatabaseName), { readonly: true })
      try {
        expect(saved.prepare('SELECT id FROM document_tasks WHERE name=?').get('最后一条待办')).toBeTruthy()
        expect(saved.prepare('SELECT target_id FROM record_removals').get()).toEqual({ target_id: itemId })
        expect(saved.prepare('SELECT version_id FROM output_final_changes').get()).toEqual({ version_id: first.id })
        const copied = await GitOutputStore.open(git, folder, projectId, false)
        const old = saved.prepare('SELECT git_commit AS commitId FROM output_versions WHERE id=?').get(first.id) as { commitId: string }
        const exported = path.join(root, '还原第一版.docx')
        await copied.export(old.commitId, { outputId: output.id, version: 1 }, exported)
        expect(fs.readFileSync(exported, 'utf8')).toBe('original')
      } finally { saved.close() }
      const again = await createWorkspaceBackup(service, git, root)
      expect(again.folder).not.toBe(backup.folder)
      expect(fs.existsSync(path.join(backup.folder, backupIndexName))).toBe(true)
    } finally { manager.close() }
  })

  it('blocks unsafe workspace backups and fails cleanly if a registered source changes', async () => {
    const { projectFolder, templateAssetPath, itemId } = makeFixture()
    const git = developmentGit()
    for (const folder of [projectFolder, service.templateRoot, dataDir]) {
      await expect(createWorkspaceBackup(service, git, folder)).rejects.toThrow('之外')
    }
    const alias = path.join(root, '项目别名')
    fs.symlinkSync(projectFolder, alias, 'junction')
    const nested = path.join(projectFolder, '资料')
    fs.mkdirSync(nested)
    const folders = vi.spyOn(service, 'projectFolders').mockReturnValueOnce([alias])
    try { await expect(createWorkspaceBackup(service, git, nested)).rejects.toThrow('之外') }
    finally { folders.mockRestore() }
    await expect(createWorkspaceBackup(service, git, path.join(alias, '资料'))).rejects.toThrow('之外')
    const destination = path.join(root, '备份')
    fs.mkdirSync(destination)
    fs.writeFileSync(path.join(destination, '不要覆盖'), 'keep')
    const copy = fs.promises.copyFile
    const spy = vi.spyOn(fs.promises, 'copyFile').mockImplementationOnce(async (from, to, flags) => {
      await copy(from, to, flags)
      service.saveDocumentTask({ itemId, name: '并发保存' })
    })
    try { await expect(createWorkspaceBackup(service, git, destination)).rejects.toThrow('工作空间有变化') }
    finally { spy.mockRestore() }
    const changed = vi.spyOn(fs.promises, 'copyFile').mockImplementationOnce(async (from, to, flags) => {
      await copy(from, to, flags)
      fs.writeFileSync(templateAssetPath, 'changed')
    })
    try { await expect(createWorkspaceBackup(service, git, destination)).rejects.toThrow('文件有变化') }
    finally { changed.mockRestore() }
    const disk = vi.spyOn(fs.promises, 'copyFile').mockRejectedValueOnce(new Error('磁盘空间不足'))
    try { await expect(createWorkspaceBackup(service, git, destination)).rejects.toThrow('空间不足') }
    finally { disk.mockRestore() }
    expect(fs.readdirSync(destination)).toEqual(['不要覆盖'])
    let modified = ''
    const damaged = createWorkspaceBackup(service, git, destination, progress => {
      if (progress.phase !== 'check') return
      const stage = fs.readdirSync(destination).find(name => name.startsWith('.workpack-backup-'))!
      modified = path.join(destination, stage, backupDatabaseName)
      fs.writeFileSync(modified, 'damaged')
    })
    await expect(damaged).rejects.toThrow('校验失败')
    await expect(damaged).rejects.toThrow('未加密')
    fs.unlinkSync(templateAssetPath)
    await expect(createWorkspaceBackup(service, git, destination)).rejects.toThrow('登记文件')
    expect(fs.readdirSync(destination).sort()).toEqual([path.basename(path.dirname(modified)), '不要覆盖'])
    expect(fs.readdirSync(path.dirname(modified))).toEqual([backupDatabaseName])
    expect(fs.readFileSync(modified, 'utf8')).toBe('damaged')
    expect(fs.readFileSync(path.join(destination, '不要覆盖'), 'utf8')).toBe('keep')
    expect(service.snapshot().projects[0].events[0].items[0].tasks.some(task => task.name === '并发保存')).toBe(true)
  })

  it('completes preparation when a missing attachment makes the task pending again', async () => {
    const { itemId, projectFolder } = makeFixture()
    const source = path.join(root, '材料.docx')
    fs.writeFileSync(source, '内容')
    service.importAttachments(itemId, [source])
    const read = () => service.snapshot().projects[0].events[0].items[0]
    const { id, name } = read().tasks[0]
    service.setDocumentTaskDone({ id, done: true })
    expect(read().tasks[0].done).toBe(true)
    fs.unlinkSync(path.join(projectFolder, read().attachments[0].path))
    expect(read().tasks[0].done).toBe(false)
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      await manager.history.importFile(itemId, null, source, { tasks: [{ id, name }] })
      expect(read().tasks[0].done).toBe(true)
      expect(read().attachments.some(attachment => attachment.exists)).toBe(true)
    } finally { manager.close() }
  })
  it('completes only explicitly selected item tasks with the saved upload', async () => {
    const { itemId, eventId } = makeFixture()
    service.saveDocumentTask({ itemId, name: '核对签字' })
    service.saveDocumentTask({ itemId, name: '核对盖章' })
    service.saveItem({ eventId, name: '其他文件', note: '' })
    const items = service.snapshot().projects[0].events[0].items
    const tasks = items.find(item => item.id === itemId)!.tasks
    const other = items.find(item => item.id !== itemId)!.tasks[0]
    const source = path.join(root, '交付.docx')
    fs.writeFileSync(source, '内容')
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const task = tasks.find(t => t.name === '核对签字')!
    const selected = { id: task.id, name: task.name }
    const readTasks = () => service.snapshot().projects[0].events[0].items.find(item => item.id === itemId)!.tasks
    try {
      await expect(manager.history.importFile(itemId, null, source, { tasks: [] })).rejects.toThrow('请至少选择')
      await expect(manager.history.importFile(itemId, null, source, { tasks: [{ id: other.id, name: other.name }] })).rejects.toThrow('待办')
      expect(service.listOutputs()).toHaveLength(0)
      expect(readTasks().every(t => !t.done)).toBe(true)
      const concurrent = await Promise.allSettled([
        manager.history.importFile(itemId, null, source, { tasks: [selected] }),
        manager.history.importFile(itemId, null, source, { tasks: [selected] })
      ])
      expect(concurrent.filter(result => result.status === 'fulfilled')).toHaveLength(1)
      expect(concurrent.filter(result => result.status === 'rejected')).toHaveLength(1)
      const output = service.listOutputs()[0]
      expect(readTasks().filter(t => t.done).map(t => t.id)).toEqual([task.id])
      await expect(manager.history.importFile(itemId, null, source, { tasks: [selected] })).rejects.toThrow('待办')
      const next = tasks.find(t => t.name === '核对盖章')!
      const nextTask = { id: next.id, name: next.name }
      service.saveDocumentTask({ ...nextTask, itemId, name: '核对签收' })
      await expect(manager.history.importFile(itemId, output.id, source, { tasks: [nextTask], expectedCurrentVersionId: output.versions[0].id })).rejects.toThrow('待办')
      service.saveDocumentTask({ ...nextTask, itemId })
      await expect(manager.history.importFile(itemId, output.id, source, { tasks: [nextTask], expectedCurrentVersionId: 'stale' })).rejects.toThrow('版本')
      service.db.exec(`CREATE TRIGGER fail_task_update BEFORE UPDATE OF done ON document_tasks
        WHEN NEW.id='${next.id}' BEGIN SELECT RAISE(ABORT, 'test failure'); END`)
      await expect(manager.history.importFile(itemId, output.id, source, { tasks: [nextTask], expectedCurrentVersionId: output.versions[0].id })).rejects.toThrow('test failure')
      expect(service.listOutputs()[0].currentVersion).toBe(1)
      expect(readTasks().find(t => t.id === next.id)!.done).toBe(false)
      service.db.exec('DROP TRIGGER fail_task_update')
      await manager.history.importFile(itemId, output.id, source, { tasks: [nextTask], expectedCurrentVersionId: output.versions[0].id })
      expect(service.listOutputs()[0].currentVersion).toBe(2)
      expect(readTasks().find(t => t.id === next.id)!.done).toBe(true)
      expect(service.listOutputs()[0].finalVersionId).toBeFalsy()
    } finally { manager.close() }
  })
  it('commits version details and tasks atomically without writing retired stage records', async () => {
    const { itemId } = makeFixture()
    const source = path.join(root, '验收签收.pdf')
    fs.writeFileSync(source, '签字盖章件')
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const prep = () => service.snapshot().projects[0].events[0].items[0].tasks[0]
    try {
      await manager.history.importFile(itemId, null, source, { tasks: [], details: { note: '原稿', operator: '' } })
      const output = service.listOutputs()[0]
      const version = output.versions[0]
      expect(version.details?.note).toBe('原稿')
      expect(prep().done).toBe(false)
      const task = { id: prep().id, name: prep().name }
      const upload = () => manager.history.importFile(itemId, output.id, source,
        { tasks: [task], details: { note: '签收', operator: '' }, expectedCurrentVersionId: version.id })
      service.db.exec(`CREATE TRIGGER fail_task BEFORE UPDATE OF done ON document_tasks
        WHEN NEW.done=1 BEGIN SELECT RAISE(ABORT, 'task failure'); END`)
      await expect(upload()).rejects.toThrow('task failure')
      expect(service.db.prepare('SELECT COUNT(*) AS n FROM output_stage_changes').get()).toEqual({ n: 0 })
      expect(service.listOutputs()[0].versions).toHaveLength(1)
      expect(prep().done).toBe(false)
      service.db.exec('DROP TRIGGER fail_task')
      await upload()
      expect(prep().done).toBe(true)
      const saved = service.listOutputs()[0]
      expect(saved.versions.map(v => v.details?.note)).toEqual(['原稿', '签收'])
      expect(service.db.prepare('SELECT COUNT(*) AS n FROM output_stage_changes').get()).toEqual({ n: 0 })
      expect(saved.finalVersionId).toBeFalsy()
      await expect(manager.history.importFile(itemId, saved.id, source, {
        tasks: [], details: { note: '旧版本', operator: '' }, expectedCurrentVersionId: version.id
      })).rejects.toThrow('版本已变化')
      expect(service.listOutputs()[0].versions).toHaveLength(2)
    } finally { manager.close() }
  })
  it('shortens only automatic batch names rejected by a byte-limited destination', async () => {
    const { projectId, eventId, itemId } = makeFixture()
    const history = new OutputHistory(service, developmentGit())
    const project = '项目归档'.repeat(8), event = '签收回执'.repeat(8), original = '验收😀记录'.repeat(5) + '.docx'
    service.saveProject({ id: projectId, name: project, customer: '甲', owner: '甲', contact: '', note: '' })
    service.updateEvent({ id: eventId, projectId, name: event, date: '2026-12-09', owner: '' })
    const source = path.join(root, original)
    fs.writeFileSync(source, '原始内容')
    await history.importFile(itemId, null, source)
    const output = service.listOutputs()[0]
    const versionId = output.versions[0].id
    const input = { mode: 'current' as const, items: [{ outputId: output.id, versionId }] }
    const destination = path.join(root, '客户导出')
    fs.mkdirSync(destination)
    const folder = await fs.promises.realpath(destination)
    const attempts: string[] = []
    const copy = fs.promises.copyFile
    const mock = vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (from, to, flags) => {
      if (path.dirname(String(to)) === folder) {
        const file = path.basename(String(to))
        attempts.push(file)
        if (Buffer.byteLength(file) > 255) throw Object.assign(new Error('name too long'), { code: 'ENAMETOOLONG' })
      }
      return copy(from, to, flags)
    })
    try {
      const preferred = outputExportName(project, event, original, 1)
      const [first] = await history.exportBatch(input, destination)
      expect(attempts[0]).toBe(preferred)
      expect(first.fileName).toMatch(/^WP_项目归档.*_签收回执.*_验收😀记录.*_V1[.]docx$/)
      expect(Buffer.byteLength(first.fileName!)).toBeLessThanOrEqual(247)
      expect(first.fileName).not.toMatch(/[\uD800-\uDFFF]/u)
      const [second] = await history.exportBatch(input, destination)
      expect(second.fileName).toBe(numberedFileName(first.fileName!, 2))
      for (const result of [first, second]) expect(fs.readFileSync(path.join(folder, result.fileName!), 'utf8')).toBe('原始内容')

      const selected = '指定文件'.repeat(22) + '.docx'
      await expect(history.exportVersion(versionId, async () => path.join(folder, selected))).rejects.toThrow('缩短')
      expect(attempts.at(-1)).toBe(selected)
      expect(fs.readdirSync(folder)).toHaveLength(2)
    } finally { mock.mockRestore() }
  })
  it('exports selected current or final versions without overwriting or accepting another output version', async () => {
    const { itemId, projectFolder } = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const source = path.join(root, '签收.docx'), signed = path.join(root, '签字.pdf')
      fs.writeFileSync(source, 'original')
      fs.writeFileSync(signed, 'signed')
      await manager.history.importFile(itemId, null, source)
      const first = service.listOutputs()[0]
      await manager.history.setFinal({ outputId: first.id, versionId: first.versions[0].id, expectedFinalId: null })
      await manager.history.importFile(itemId, first.id, signed)
      await manager.history.importFile(itemId, null, source)
      const outputs = service.listOutputs()
      const current = outputs.find(output => output.id === first.id)!
      const other = outputs.find(output => output.id !== first.id)!
      const destination = path.join(root, 'exports')
      fs.mkdirSync(destination)
      const finalInput = { mode: 'final' as const, items: [
        { outputId: current.id, versionId: current.versions[0].id },
        { outputId: other.id, versionId: null },
        { outputId: 'missing', versionId: null }
      ] }
      const result = await manager.history.exportBatch(finalInput, destination)
      expect(result[0].fileName).toMatch(/测试项目A_设备交付_.*_V1\.docx$/)
      expect(fs.readFileSync(path.join(destination, result[0].fileName!), 'utf8')).toBe('original')
      expect(result[1].error).toContain('未指定最终版')
      expect(result[2].error).toBeTruthy()
      const again = await manager.history.exportBatch({ ...finalInput, items: [finalInput.items[0]] }, destination)
      expect(again[0].fileName).toContain(' (2).docx')
      const sameName = await manager.history.exportBatch({ mode: 'current', items: [
        { outputId: other.id, versionId: other.versions[0].id }
      ] }, destination)
      expect(sameName[0].fileName).toContain(' (3).docx')
      expect(fs.readFileSync(path.join(destination, result[0].fileName!), 'utf8')).toBe('original')
      const latest = await manager.history.exportBatch({ mode: 'current', items: [
        { outputId: current.id, versionId: current.versions[1].id },
        { outputId: current.id, versionId: current.versions[0].id },
        { outputId: other.id, versionId: current.versions[1].id }
      ] }, destination)
      expect(latest[0].fileName).toMatch(/_V2\.pdf$/)
      expect(fs.readFileSync(path.join(destination, latest[0].fileName!), 'utf8')).toBe('signed')
      expect(latest[1].error).toContain('已变更')
      expect(latest[2].error).toContain('已变更')
      await expect(manager.history.exportBatch(finalInput, path.join(projectFolder, '.workpack'))).rejects.toThrow(/目录/)
      const reserved = vi.spyOn(service, 'exportPathIsReserved').mockResolvedValue(true)
      const denied = await manager.history.exportBatch({ mode: 'current', items: [{ outputId: current.id, versionId: current.versions[1].id }] }, destination)
      expect(denied[0].error).toContain('已登记')
      reserved.mockRestore()
      const verify = vi.spyOn(service, 'verifyOutputCopy').mockImplementationOnce(() => { throw new Error('文件内容与已登记记录不一致。') })
      const tampered = await manager.history.exportBatch({ mode: 'current', items: [{ outputId: current.id, versionId: current.versions[1].id }] }, destination)
      expect(tampered[0].error).toContain('不一致')
      verify.mockRestore()
      const lookup = vi.spyOn(service, 'savedOutputVersion').mockImplementationOnce(() => { throw new Error('找不到历史版本文件。') })
      const missing = await manager.history.exportBatch({ mode: 'current', items: [{ outputId: current.id, versionId: current.versions[1].id }] }, destination)
      expect(missing[0].error).toContain('找不到')
      lookup.mockRestore()
    } finally { manager.close() }
  })

  it('hides linked legacy copies while keeping ordinary files and their editing rules independent', async () => {
    const { itemId } = makeFixture()
    const manager = legacyManager(new EditorDetector({ openWithSystem: async () => {} }))
    const file = path.join(root, '说明.docx')
    const item = () => service.snapshot().projects[0].events[0].items[0]
    try {
      fs.writeFileSync(file, 'ordinary')
      service.importAttachments(itemId, [file])
      const independent = item().attachments[0]
      fs.writeFileSync(file, 'first')
      await manager.history.importFile(itemId, null, file)
      const output = service.listOutputs()[0], old = output.versions[0]
      fs.writeFileSync(file, 'second')
      await manager.history.importFile(itemId, output.id, file)
      const current = service.currentOutputVersion(output.id)
      service.db.prepare("UPDATE output_versions SET source='unverified_legacy' WHERE id=?").run(old.id)
      expect(item().attachments).toHaveLength(3)
      expect(service.attachmentNeedsReadOnlyPreview(independent.id)).toBe(true)
      await manager.history.removeRecord({ kind: 'output', targetId: output.id, expectedVersionId: current.id })
      expect(item().attachments).toEqual([independent])
      expect(service.attachmentNeedsReadOnlyPreview(independent.id)).toBe(false)
      expect(() => service.attachmentPath(old.attachmentId!)).toThrow('记录不存在')
      expect(() => service.removeAttachment(old.attachmentId!)).toThrow('记录不存在')
      expect(() => service.resolveOutputVersion({ action: 'confirm', versionId: old.id })).toThrow()
      expect(fs.readFileSync(service.attachmentPath(independent.id), 'utf8')).toBe('ordinary')
      service.restoreRecord(service.snapshot().removed![0].id)
      expect(item().attachments).toHaveLength(3)
      expect(fs.readFileSync(service.attachmentPath(old.attachmentId!), 'utf8')).toBe('first')
      expect(service.itemHasPendingOutputHistory(itemId)).toBe(true)
    } finally { manager.close() }
  })

  it('removes just one output, protects drafts, and preserves history through rescheduling and nested removals', async () => {
    const { projectId, eventId, itemId, projectFolder } = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const source = path.join(root, '交付清单.docx')
    const item = () => service.snapshot().projects[0].events[0].items[0]
    const removed = (id: string) => service.snapshot().removed!.find(r => r.targetId === id)!
    try {
      fs.writeFileSync(source, 'v1')
      await manager.history.importFile(itemId, null, source)
      const first = service.listOutputs()[0], version = first.versions[0]
      await manager.history.setFinal({ outputId: first.id, versionId: version.id, expectedFinalId: null })
      fs.writeFileSync(source, 'v2')
      await manager.history.importFile(itemId, first.id, source)
      const output = service.listOutputs()[0]
      const target = { kind: 'output' as const, targetId: output.id, expectedVersionId: service.currentOutputVersion(output.id).id }
      const currentPath = path.join(projectFolder, output.path)
      const draft = await manager.startOutputEdit({ outputId: first.id })
      await expect(manager.history.removeRecord(target)).rejects.toThrow('草稿')
      await manager.discard(draft.id)
      await expect(manager.history.removeRecord({ ...target, expectedVersionId: version.id })).rejects.toThrow('当前产出版本已变化')
      const prep = item().tasks.find(task => task.position === 0)!
      service.setDocumentTaskDone({ id: prep.id, done: true })
      // importFile validates synchronously, stages asynchronously and only then joins the project queue.
      const head = () => service.db.prepare('SELECT head, pending FROM output_git_heads WHERE project_id=?').get(projectId)
      const beforeRemoval = head()
      const lateUpload = expect(manager.history.importFile(itemId, output.id, source)).rejects.toThrow('找不到当前产出版本')
      await manager.history.removeRecord(target)
      await lateUpload
      expect(head()).toEqual(beforeRemoval)
      expect(item().attachments).toEqual([])
      expect(item().tasks.find(task => task.id === prep.id)?.done).toBe(false)
      expect(() => service.setDocumentTaskDone({ id: prep.id, done: true })).toThrow('请先添加文件')
      expect(service.listOutputs()).toEqual([])
      expect(service.listOutputs(eventId)).toEqual([])
      expect(removed(output.id)).toMatchObject({ itemId, currentVersion: 2, name: output.name, blockedBy: null })
      expect(fs.readFileSync(currentPath, 'utf8')).toBe('v2')
      expect(() => service.removeAttachment(output.attachmentId!)).toThrow('记录不存在')
      expect(() => service.updateOutputVersionLabel({ versionId: version.id, label: '更改' })).toThrow('记录不存在')
      await expect(manager.history.importFile(itemId, output.id, source)).rejects.toThrow('记录不存在')
      expect(() => service.deleteItem(itemId)).toThrow()
      for (const [sourceKind, sourceId] of [['output', output.id], ['attachment', output.attachmentId!]] as const) {
        expect(() => service.createEditSession({
          id: randomUUID(), projectId, eventId, itemId, sourceKind, sourceId,
          fileName: '旧窗口.docx', draftPath: 'test.docx', editorId: 'system', initialSha256: output.sha256
        })).toThrow('草稿来源已变更')
      }
      const removalId = removed(output.id).id
      service.restoreRecord(removalId)
      expect(item().tasks.find(task => task.id === prep.id)?.done).toBe(true)
      await manager.history.removeRecord(target)
      expect(() => service.restoreRecord(removalId)).toThrow('移除记录已变化')
      service.updateEvent({ id: eventId, projectId, name: '验收改期', date: '2027-01-17', owner: '' })
      fs.writeFileSync(source, 'separate')
      await manager.history.importFile(itemId, null, source)
      const separate = service.listOutputs()[0]
      expect(separate.id).not.toBe(output.id)
      expect(item().tasks.find(task => task.id === prep.id)?.done).toBe(false)
      expect(item().attachments.map(file => file.id)).toEqual([separate.attachmentId])
      expect(fs.readFileSync(path.join(projectFolder, separate.path), 'utf8')).toBe('separate')
      for (const [kind, targetId] of [['item', itemId], ['event', eventId], ['project', projectId]] as const) {
        await manager.history.removeRecord({ kind, targetId })
        expect(removed(output.id).blockedBy).toBe(kind)
        expect(() => service.restoreRecord(removed(output.id).id)).toThrow('请先恢复所属')
      }
      for (const id of [projectId, eventId, itemId]) service.restoreRecord(removed(id).id)
      expect(service.listOutputs().map(row => row.id)).toEqual([separate.id])
      service.restoreRecord(removed(output.id).id)
      const restored = service.listOutputs().find(row => row.id === output.id)!
      expect(restored.path).not.toBe(separate.path)
      expect(restored.path).not.toBe(output.path)
      expect(fs.readFileSync(path.join(projectFolder, restored.path), 'utf8')).toBe('v2')
      expect(restored.finalVersionId).toBe(version.id)
      const exported = path.join(root, '交付最终版.docx')
      await manager.history.exportFinal(output.id, version.id, async () => exported)
      expect(fs.readFileSync(exported, 'utf8')).toBe('v1')
      service.setDocumentTaskDone({ id: prep.id, done: true })
      await manager.history.removeRecord(target)
      expect(item().tasks.find(task => task.id === prep.id)?.done).toBe(true)
      await manager.history.removeRecord({ kind: 'output', targetId: separate.id, expectedVersionId: separate.versions[0].id })
      service.importAttachments(itemId, [source])
      expect(item().tasks.find(task => task.id === prep.id)?.done).toBe(false)
      service.restoreRecord(removed(output.id).id)
      expect(item().tasks.find(task => task.id === prep.id)?.done).toBe(false)
      expect(item().attachments).toHaveLength(2)
    } finally { manager.close() }
  }, 60_000)

  it('restores independently removed outputs and parents without rewriting files or history', async () => {
    const { projectId, eventId, itemId, templateId, projectFolder } = makeFixture()
    const editor = new EditorDetector({ openWithSystem: async () => {} })
    let manager = new EditSessionManager(service, editor)
    const project = { kind: 'project' as const, targetId: projectId }
    const event = { kind: 'event' as const, targetId: eventId }
    const item = { kind: 'item' as const, targetId: itemId }
    const removed = (targetId: string) => service.snapshot().removed!.find(r => r.targetId === targetId)!
    const head = () => service.db.prepare('SELECT head, pending FROM output_git_heads WHERE project_id=?').get(projectId)
    try {
      const doc = path.join(root, '签收单.docx'), pdf = path.join(root, '盖章.pdf'), file = path.join(root, '参考.docx')
      fs.writeFileSync(doc, 'first')
      fs.writeFileSync(pdf, 'second')
      fs.writeFileSync(file, 'attachment')
      service.importAttachments(itemId, [file])
      service.saveDocumentTask({ itemId, name: '寄出原件' })
      await manager.history.importFile(itemId, null, doc)
      const original = service.listOutputs()[0]
      const v1 = original.versions[0]
      await manager.history.importFile(itemId, original.id, pdf)
      await manager.history.setFinal({ outputId: original.id, versionId: v1.id, expectedFinalId: null })
      manager.close()
      service.db.exec('DROP TABLE record_removals; PRAGMA user_version = 7;')
      service.close()
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      manager = new EditSessionManager(service, editor)
      expect(service.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
      expect(service.snapshot().removed).toEqual([])
      const current = service.listOutputs()[0]
      const currentPath = path.join(projectFolder, current.path)
      const extra = path.join(path.dirname(currentPath), '手工复核记录.txt')
      fs.writeFileSync(extra, 'unmanaged')
      const before = service.snapshot()
      const checklist = before.projects[0].events[0].items[0]
      const task = checklist.tasks.find(t => t.name === '寄出原件')!
      const attachment = checklist.attachments.find(a => a.name === '参考.docx')!
      const gitState = head()
      const session = await manager.startOutputEdit({ outputId: current.id })
      for (const target of [item, event, project]) await expect(manager.history.removeRecord(target)).rejects.toThrow('草稿')
      await manager.discard(session.id)
      await manager.history.removeRecord(item)
      const firstRemoval = removed(itemId)
      expect(firstRemoval.templateId).toBe(templateId)
      expect(() => service.resolveTemplateEditTarget({ eventId, templateId })).toThrow('文件项已移除')
      expect(service.snapshot().projects[0].events[0].items).toEqual([])
      expect(service.listOutputs(eventId)).toEqual([])
      expect(service.listOutputs()).toEqual([])
      expect(() => service.setDocumentTaskDone({ id: task.id, done: true })).toThrow('记录不存在')
      expect(() => service.removeAttachment(attachment.id)).toThrow('记录不存在')
      expect(() => service.updateOutputVersionLabel({ versionId: v1.id, label: '误改' })).toThrow('记录不存在')
      await expect(manager.history.importFile(itemId, current.id, doc)).rejects.toThrow('记录不存在')
      await expect(manager.history.removeRecord(item)).rejects.toThrow('记录不存在')
      expect(() => service.deleteEvent(eventId)).toThrow()
      expect(() => service.deleteProject(projectId)).toThrow()
      await manager.history.removeRecord(event)
      expect(removed(itemId).blockedBy).toBe('event')
      expect(service.snapshot().projects[0].events).toEqual([])
      await manager.history.removeRecord(project)
      expect(service.snapshot().projects).toEqual([])
      expect(service.snapshot().removed).toHaveLength(3)
      expect(removed(eventId).blockedBy).toBe('project')
      expect(() => service.restoreRecord(firstRemoval.id)).toThrow('先恢复所属项目')
      expect(head()).toEqual(gitState)
      expect(fs.readFileSync(currentPath, 'utf8')).toBe('second')
      expect(fs.readFileSync(path.join(projectFolder, attachment.path), 'utf8')).toBe('attachment')
      expect(fs.readFileSync(extra, 'utf8')).toBe('unmanaged')
      manager.close()
      service.close()
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      manager = new EditSessionManager(service, editor)
      expect(service.snapshot().projects).toEqual([])
      service.restoreRecord(removed(projectId).id)
      expect(service.snapshot().projects[0].events).toEqual([])
      expect(() => service.restoreRecord(firstRemoval.id)).toThrow('先恢复所属事项')
      service.restoreRecord(removed(eventId).id)
      expect(service.snapshot().projects[0].events[0].items).toEqual([])
      service.restoreRecord(firstRemoval.id)
      expect(service.snapshot().removed).toEqual([])
      expect(service.snapshot().projects[0].events[0].items[0]).toEqual(checklist)
      expect(service.listOutputs()[0].versions).toEqual(current.versions)
      expect(finalVersion(service.listOutputs()[0])?.id).toBe(v1.id)
      await manager.history.exportVersion(v1.id, async () => path.join(root, '原件.docx'))
      expect(fs.readFileSync(path.join(root, '原件.docx'), 'utf8')).toBe('first')
      await manager.history.removeRecord(item)
      expect(() => service.restoreRecord(firstRemoval.id)).toThrow('移除记录已变化')
      service.restoreRecord(removed(itemId).id)
      expect(head()).toEqual(gitState)
    } finally { manager.close() }
  })

  it.each([false, true])('rolls back a new template item after parent removal unless someone edited it (%s)', async changed => {
    const { itemId, eventId } = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = legacyManager(detector)
    const source = path.join(root, '复核表.docx')
    fs.writeFileSync(source, 'file')
    await manager.history.importFile(itemId, null, source)
    service.saveLibraryFile({ name: '复核表', purpose: '核对清单' })
    const templateId = service.snapshot().templates.find(template => template.name === '复核表')!.id
    service.importLibraryFile(templateId, [source])
    const { release, preparing, copy } = pauseDraftCopy()
    try {
      const opening = manager.startTemplateEdit({ eventId, templateId })
      await preparing
      const created = service.snapshot().projects[0].events[0].items.find(item => item.templateId === templateId)!
      if (changed) service.saveDocumentTask({ itemId: created.id, name: '补发回执' })
      await manager.history.removeRecord({ kind: 'event', targetId: eventId })
      release()
      await expect(opening).rejects.toThrow('草稿所属')
      service.restoreRecord(service.snapshot().removed![0].id)
      const restored = service.snapshot().projects[0].events[0]
      expect(restored.templateIds.includes(templateId)).toBe(changed)
      expect(restored.items.some(item => item.id === created.id)).toBe(changed)
      if (changed) expect(restored.items.find(item => item.id === created.id)?.tasks.at(-1)?.name).toBe('补发回执')
      expect(service.listEditSessions()).toHaveLength(0)
    } finally { release(); copy.mockRestore(); manager.close() }
  })

  it('leaves a hidden output intact when a legacy attachment is claimed by a visible backup', async () => {
    const { itemId, eventId } = makeFixture()
    const manager = legacyManager(new EditorDetector({ openWithSystem: async () => {} }))
    const backup = path.join(root, 'before.sqlite')
    const source = path.join(root, '交付单.docx')
    try {
      fs.writeFileSync(source, 'visible-v1')
      await manager.history.importFile(itemId, null, source)
      const visible = service.listOutputs()[0]
      service.backupDatabase(backup)
      fs.writeFileSync(source, 'visible-v2')
      await manager.history.importFile(itemId, visible.id, source)
      service.saveItem({ eventId, name: '原始归档', note: '' })
      const other = service.snapshot().projects[0].events[0].items.find(item => item.id !== itemId)!
      fs.writeFileSync(source, 'another-output')
      await manager.history.importFile(other.id, null, source)
      const hidden = service.listOutputs().find(output => output.itemId === other.id)!
      const prior = hidden.versions[0]
      fs.writeFileSync(source, 'updated')
      await manager.history.importFile(other.id, hidden.id, source)
      service.recordOutputFinal({ outputId: hidden.id, versionId: prior.id, expectedFinalId: null }, prior.sha256)
      // Simulate a manually linked row in an older workspace with a cross-item attachment.
      service.db.prepare('DELETE FROM output_versions WHERE id=?').run(visible.versions[0].id)
      service.db.prepare("UPDATE output_versions SET source='user_confirmed', attachment_id=? WHERE id=?")
        .run(visible.attachmentId, prior.id)
      await manager.history.removeRecord({ kind: 'item', targetId: other.id })
      const result = service.reconcileOutputHistoryFromBackup(backup)
      expect(result.revoked).toBe(0)
      service.restoreRecord(service.snapshot().removed![0].id)
      const restored = service.listOutputs().find(output => output.id === hidden.id)!
      expect(finalVersion(restored)?.id).toBe(prior.id)
      expect(service.listOutputs().find(output => output.id === visible.id)?.pendingVersions).toContain(1)
    } finally { manager.close() }
  })

  it('keeps the project while the first imported Git version is being published', async () => {
    const { projectId, itemId } = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const file = path.join(root, '首版.docx')
    fs.writeFileSync(file, 'ready')
    const publish = GitOutputStore.prototype.publish
    const spy = vi.spyOn(GitOutputStore.prototype, 'publish').mockImplementationOnce(async function (this: GitOutputStore, prepared) {
      expect(() => service.deleteProject(projectId)).toThrow('保存')
      return publish.call(this, prepared)
    })
    try {
      await manager.history.importFile(itemId, null, file)
      expect(spy).toHaveBeenCalled()
      expect(service.listOutputs()).toHaveLength(1)
    } finally { spy.mockRestore(); manager.close() }
  })

  it('preserves archived item paths through rescheduling and restores offline projects by identity', async () => {
    const { projectId, eventId, itemId, projectFolder } = makeFixture()
    const manager = legacyManager(new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const file = path.join(root, '交接.docx')
      fs.writeFileSync(file, 'original')
      await manager.history.importFile(itemId, null, file)
      const output = service.listOutputs()[0]
      for (const remove of [() => service.deleteItem(itemId), () => service.deleteEvent(eventId), () => service.deleteProject(projectId)]) {
        expect(remove).toThrow('已有产出')
      }
      await manager.history.removeRecord({ kind: 'item', targetId: itemId })
      service.updateEvent({ id: eventId, projectId, name: '改期', date: '2027-01-18', owner: '' })
      service.restoreRecord(service.snapshot().removed![0].id)
      const moved = service.listOutputs()[0]
      expect(moved.id).toBe(output.id)
      expect(moved.path).toContain('2027-01-18')
      expect(fs.readFileSync(path.join(projectFolder, moved.path), 'utf8')).toBe('original')
      await manager.history.removeRecord({ kind: 'project', targetId: projectId })
      const newLocation = path.join(projectRoot, '已移动')
      fs.renameSync(projectFolder, newLocation)
      const fields = { customer: '客户', contact: '', owner: '负责人', note: '' }
      const other = service.saveProject({ ...fields, name: '另一个项目' })
      expect(() => service.saveProject({ ...fields, id: other, name: path.basename(projectFolder) })).toThrow('已移除')
      expect(fs.existsSync(projectFolder)).toBe(false)
      service.restoreRecord(service.snapshot().removed![0].id)
      expect(service.snapshot().projects.find(project => project.id === projectId)?.folderExists).toBe(false)
      expect(fs.existsSync(projectFolder)).toBe(false)
      service.relocateProject(projectId, newLocation)
      expect(service.listOutputs()[0].exists).toBe(true)
    } finally { manager.close() }
  })

  it('confirms stale drafts inside the project queue and preserves them on cancellation', async () => {
    const { itemId } = makeFixture()
    const confirm = vi.fn<(version: number) => Promise<boolean>>().mockResolvedValue(false)
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }), undefined, { confirmCurrent: confirm })
    try {
      const first = await manager.startTemplateEdit({ itemId })
      fs.writeFileSync(first.draftFullPath, 'V1')
      await manager.commit({ sessionId: first.id })
      const output = service.listOutputs()[0]
      const a = await manager.startOutputEdit({ outputId: output.id })
      const b = await manager.startOutputEdit({ outputId: output.id })
      fs.writeFileSync(a.draftFullPath, 'A')
      fs.writeFileSync(b.draftFullPath, 'B')
      const results = await Promise.allSettled([manager.commit({ sessionId: a.id }), manager.commit({ sessionId: b.id })])
      expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
      const remaining = results[0].status === 'rejected' ? a : b
      const remainingText = remaining.id === a.id ? 'A' : 'B'
      expect(confirm).toHaveBeenCalledWith(2)
      expect(service.listOutputs()[0].currentVersion).toBe(2)
      expect(service.getEditSession(remaining.id).fileExists).toBe(true)
      expect(fs.readFileSync(remaining.draftFullPath, 'utf8')).toBe(remainingText)
      confirm.mockResolvedValue(true)
      await manager.commit({ sessionId: remaining.id })
      expect(service.listOutputs()[0].currentVersion).toBe(3)
      const historical = await manager.startOutputEdit({ outputId: output.id, versionId: output.versions[0].id })
      fs.writeFileSync(historical.draftFullPath, 'historical edit')
      await manager.commit({ sessionId: historical.id })
      expect(service.listOutputs()[0].currentVersion).toBe(4)
      expect(confirm).toHaveBeenCalledTimes(2)
    } finally { manager.close() }
  })
  it('requires confirmation for an older persisted session and rechecks the version after confirmation', async () => {
    const { itemId } = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    let manager = new EditSessionManager(service, detector)
    try {
      const first = await manager.startTemplateEdit({ itemId })
      fs.writeFileSync(first.draftFullPath, 'V1')
      await manager.commit({ sessionId: first.id })
      const output = service.listOutputs()[0]
      await manager.history.restore(output.versions[0].id)
      const draft = await manager.startOutputEdit({ outputId: output.id })
      fs.writeFileSync(draft.draftFullPath, 'draft')
      service.db.exec('ALTER TABLE edit_sessions DROP COLUMN base_current_version_id')
      manager.close()
      service.close()
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      const confirm = vi.fn<(version: number) => Promise<boolean>>(async () => {
        // Simulate a current-version change while confirmation is open.
        service.db.prepare('UPDATE outputs SET current_version=1 WHERE id=?').run(output.id)
        return true
      })
      manager = new EditSessionManager(service, detector, undefined, { confirmCurrent: confirm })
      await expect(manager.commit({ sessionId: draft.id })).rejects.toThrow('当前版本已变化')
      expect(confirm).toHaveBeenCalledWith(2)
      expect(service.getEditSession(draft.id).fileExists).toBe(true)
      service.db.prepare('UPDATE outputs SET current_version=2 WHERE id=?').run(output.id)
      confirm.mockResolvedValue(false)
      await expect(manager.commit({ sessionId: draft.id })).rejects.toThrow()
      expect(service.listOutputs()[0].currentVersion).toBe(2)
    } finally { manager.close() }
  })
  it('creates a name-only event and edits an attachment without a template', async () => {
    const projectId = service.saveProject({ name: '收件', customer: '客户', contact: '', owner: '负责人', note: '' })
    expect(() => service.createLibraryEvent({ projectId, name: '   ' })).toThrow()
    expect(() => service.createLibraryEvent({ projectId, name: '签收', date: '2026-02-30' })).toThrow()
    const eventId = service.createLibraryEvent({ projectId, name: '签收' })
    const event = () => service.snapshot().projects[0].events[0]
    expect(event()).toMatchObject({ name: '签收', templateId: '', templateIds: [], items: [], date: '', owner: '' })
    service.saveItem({ eventId, name: '客户签收单', note: '' })
    const source = path.join(root, '客户签收单.docx')
    fs.writeFileSync(source, 'original')
    service.importAttachments(event().items[0].id, [source])
    const attachmentId = event().items[0].attachments[0].id
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const draft = await manager.startAttachmentEdit({ attachmentId })
      fs.writeFileSync(draft.draftFullPath, 'edited')
      await manager.commit({ sessionId: draft.id })
      const output = service.listOutputs()[0]
      expect(output.currentVersion).toBe(1)
      service.saveLibraryFile({ name: '回执', purpose: '' })
      const templateId = service.snapshot().templates[0].id
      for (const date of ['2026-12-18', '']) {
        service.updateEvent({ id: eventId, projectId, name: '签收确认', date, owner: '', addTemplateIds: [templateId] })
        expect(event().items).toHaveLength(2)
        expect(event().templateId).toBe(templateId)
        expect(fs.readFileSync(service.attachmentPath(attachmentId), 'utf8')).toBe('original')
        expect(fs.readFileSync(service.outputPath(output.id), 'utf8')).toBe('edited')
      }
      expect(fs.readFileSync(source, 'utf8')).toBe('original')
    } finally { manager.close() }
  })
  it('upgrades a pre-stage workspace without exposing or recording stages', async () => {
    const { itemId, eventId } = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    let manager = new EditSessionManager(service, detector)
    try {
      const first = path.join(root, '合同.docx')
      const signed = path.join(root, '签字盖章.pdf')
      fs.writeFileSync(first, 'draft contract')
      fs.writeFileSync(signed, 'signed and stamped')
      await manager.history.importFile(itemId, null, first)
      const output = service.listOutputs()[0]
      const v1 = output.versions[0]
      const current = () => service.listOutputs(eventId)[0]
      await manager.history.setFinal({ outputId: output.id, versionId: v1.id, expectedFinalId: null })
      service.updateOutputVersionLabel({ versionId: v1.id, label: '留档原稿' })
      manager.close()
      service.db.exec('DROP TABLE output_stage_changes; PRAGMA user_version=6;')
      service.close()
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      manager = new EditSessionManager(service, detector)
      expect(current().versions[0]).toMatchObject({ label: '留档原稿', sha256: v1.sha256 })
      expect(current().versions[0]).not.toHaveProperty('stages')
      await manager.history.importFile(itemId, output.id, signed)
      const v2 = current().versions[1]
      expect(v2).not.toHaveProperty('stageRevision')
      expect(current().finalVersionId).toBe(v1.id)
      expect(service.db.prepare('SELECT COUNT(*) AS n FROM output_stage_changes').get()).toEqual({ n: 0 })
    } finally { manager.close() }
  }, 60_000)

  it('keeps a selected final version through upload, restore, restart and project rename', async () => {
    const { itemId, eventId, projectId } = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    let manager = new EditSessionManager(service, detector)
    try {
      const source = path.join(root, '签收单.docx')
      const signed = path.join(root, '签字.pdf')
      const stamped = path.join(root, '盖章.png')
      fs.writeFileSync(source, 'Word')
      fs.writeFileSync(signed, 'signed')
      fs.writeFileSync(stamped, 'stamped')
      await manager.history.importFile(itemId, null, source)
      const outputId = service.listOutputs()[0].id
      const current = () => service.listOutputs(eventId).find(o => o.id === outputId)!
      const select = (versionId: string | null, expectedFinalId: string | null) =>
        manager.history.setFinal({ outputId, versionId, expectedFinalId })
      const first = current().versions[0]
      expect(finalVersion(current())).toBeUndefined()
      await select(first.id, null)
      await manager.history.importFile(itemId, outputId, signed)
      await manager.history.importFile(itemId, outputId, stamped)
      expect(finalVersion(current())?.version).toBe(1)
      const second = current().versions[1]
      await expect(select(second.id, null)).rejects.toThrow('最终版已变更')
      await select(second.id, first.id)
      await select(second.id, second.id)
      await manager.history.restore(first.id)
      expect(current().currentVersion).toBe(4)
      expect(finalVersion(current())?.version).toBe(2)
      await manager.history.importFile(itemId, null, source)
      const other = service.listOutputs().find(o => o.id !== outputId)!
      await expect(select(other.versions[0].id, second.id)).rejects.toThrow('不属于')
      expect(other.finalVersionId).toBeNull()
      manager.close()
      service.close()
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      manager = new EditSessionManager(service, detector)
      service.saveProject({ id: projectId, name: '调整后项目', customer: '客户乙', contact: '', owner: '李工', note: '' })
      expect(finalVersion(current())?.id).toBe(second.id)
      const destination = path.join(root, '交付.pdf')
      await expect(manager.history.exportFinal(outputId, first.id, async () => destination)).rejects.toThrow('最终版已变更')
      await expect(manager.history.exportFinal(outputId, second.id, async () => undefined)).resolves.toBe(false)
      await manager.history.exportFinal(outputId, second.id, async suggested => {
        expect(suggested).toBe('WP_调整后项目_设备交付_签字_V2.pdf')
        return destination
      })
      expect(fs.readFileSync(destination, 'utf8')).toBe('signed')
      expect(fs.readFileSync(service.outputPath(outputId), 'utf8')).toBe('Word')
      await expect(manager.history.exportFinal(outputId, second.id, async () => destination)).rejects.toThrow(/同名/)
      await expect(manager.history.deleteVersion({ outputId, versionId: second.id })).rejects.toThrow('最终版')
      expect(() => service.resolveOutputVersion({ action: 'unlink', versionId: second.id })).toThrow('最终版')
      expect(() => service.deleteItem(itemId)).toThrow('最终版')
      expect(() => service.deleteEvent(eventId)).toThrow('最终版')
      expect(() => service.deleteProject(projectId)).toThrow('最终版')
      const obsolete = path.join(root, '撤销.pdf')
      await expect(manager.history.exportFinal(outputId, second.id, async () => {
        await select(null, second.id)
        return obsolete
      })).rejects.toThrow('最终版已变更')
      expect(fs.existsSync(obsolete)).toBe(false)
      expect(current().finalVersionId).toBeNull()
      const changes = service.db.prepare('SELECT version, sha256 FROM output_final_changes WHERE output_id=? ORDER BY sequence').all(outputId)
      expect(changes).toEqual([{ version: 1, sha256: first.sha256 }, { version: 2, sha256: second.sha256 }, { version: null, sha256: null }])
      await manager.history.deleteVersion({ outputId, versionId: second.id })
      expect(current().versions.find(v => v.id === second.id)?.status).toBe('deleted')
    } finally { manager.close() }
  }, 60_000)

  it('migrates saved outputs without guessing a final version and verifies legacy bytes before selection', async () => {
    const { itemId } = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    let manager = legacyManager(detector)
    try {
      const draft = await manager.startTemplateEdit({ itemId })
      fs.writeFileSync(draft.draftFullPath, 'legacy')
      await manager.commit({ sessionId: draft.id })
      manager.close()
      service.db.exec('DROP TABLE output_final_changes; PRAGMA user_version = 5;')
      service.close()
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      manager = new EditSessionManager(service, detector)
      const output = service.snapshot().outputs[0]
      expect(output.finalVersionId).toBeNull()
      const version = output.versions[0]
      const input = { outputId: output.id, versionId: version.id, expectedFinalId: null }
      const file = service.outputPath(output.id)
      fs.writeFileSync(file, 'external change')
      await expect(manager.history.setFinal(input)).rejects.toThrow('不一致')
      fs.writeFileSync(file, 'legacy')
      service.db.prepare("UPDATE output_versions SET source='unverified_legacy' WHERE id=?").run(version.id)
      await expect(manager.history.setFinal(input)).rejects.toThrow('核对')
      service.resolveOutputVersion({ action: 'confirm', versionId: version.id })
      await manager.history.setFinal(input)
      expect(service.snapshot().outputs[0].finalVersionId).toBe(version.id)
      fs.unlinkSync(file)
      await expect(manager.history.exportFinal(output.id, version.id, async () => path.join(root, '缺失.docx'))).rejects.toThrow('找不到')
      await manager.history.setFinal({ outputId: output.id, versionId: null, expectedFinalId: version.id })
      expect(service.snapshot().outputs[0].finalVersionId).toBeNull()
    } finally { manager.close() }
  })

  it('archives signed copies across formats and counts imports separately for each output', async () => {
    const { itemId } = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const draft = await manager.startTemplateEdit({ itemId })
      fs.writeFileSync(draft.draftFullPath, 'word original')
      await manager.commit({ sessionId: draft.id })
      const original = service.listOutputs()[0]
      const signed = path.join(root, '签字.pdf')
      const stamped = path.join(root, '盖章.png')
      fs.writeFileSync(signed, 'signed pdf')
      fs.writeFileSync(stamped, 'stamped image')
      const history = manager.history
      await expect(history.importFile(itemId, original.id, signed)).resolves.toBe(2)
      const second = service.listOutputs()[0].versions.find(v => v.version === 2)!
      expect(second.label).toBe('添加文件1')
      service.updateOutputVersionLabel({ versionId: second.id, label: '已签字' })
      await history.importFile(itemId, original.id, stamped)
      await history.importFile(itemId, null, signed)
      const outputs = service.listOutputs()
      expect(outputs).toHaveLength(2)
      const current = outputs.find(o => o.id === original.id)!
      expect(current.fileName).toBe('盖章.png')
      expect(current.versions.map(v => v.label)).toEqual(['', '已签字', '添加文件2'])
      expect(outputs.find(o => o.id !== original.id)!.versions[0].label).toBe('添加文件1')
      for (const [index, ext] of ['docx', 'pdf', 'png'].entries()) {
        const copy = path.join(root, 'export.' + ext)
        await history.exportVersion(current.versions[index].id, async name => {
          expect(path.extname(name)).toBe('.' + ext)
          expect(name).toBe([
            'WP_测试项目A_设备交付_合同模板_V1.docx',
            'WP_测试项目A_设备交付_签字_V2.pdf',
            'WP_测试项目A_设备交付_盖章_V3.png'
          ][index])
          return copy
        })
        expect(fs.readFileSync(copy, 'utf8')).toBe(['word original', 'signed pdf', 'stamped image'][index])
      }
      await history.restore(current.versions[0].id)
      expect(path.extname(service.outputPath(original.id))).toBe('.docx')
      await history.importFile(itemId, original.id, signed)
      expect(service.listOutputs().find(o => o.id === original.id)!.versions.at(-1)!.label).toBe('添加文件3')
      expect(fs.readFileSync(signed, 'utf8')).toBe('signed pdf')
      expect(fs.readFileSync(stamped, 'utf8')).toBe('stamped image')
    } finally { manager.close() }
  })
  it('recognizes MS Word, WPS, and ONLYOFFICE lock filenames and preserves source extensions on rename', () => {
    expect(isEditorLockFileName('~$合同模板.docx')).toBe(true)
    expect(isEditorLockFileName('.~合同模板.docx')).toBe(true)
    expect(isEditorLockFileName('.~lock.合同模板.docx#')).toBe(true)
    expect(isEditorLockFileName('合同模板.docx')).toBe(false)

    expect(normalizeDraftFileName('项目A合同', '合同模板.docx')).toBe('项目A合同.docx')
    expect(normalizeDraftFileName('项目A合同.DOCX', '合同模板.docx')).toBe('项目A合同.docx')
    expect(normalizeDraftFileName('项目A合同 v1.2', '合同模板.docx')).toBe('项目A合同 v1.2.docx')
    expect(() => normalizeDraftFileName('项目A合同.pdf', '合同模板.docx')).toThrow(/请保留 \.docx 扩展名/)
    expect(() => normalizeDraftFileName('项目A合同.txt', '合同模板.docx')).toThrow(/请保留 \.docx 扩展名/)
    expect(() => normalizeDraftFileName('.docx', '合同模板.docx')).toThrow(/请输入文件名/)
  })

  it('keeps arbitrary attachments as records but unifies supported open, template edit, and output write types', () => {
    const fixture = makeFixture()
    const rtf = path.join(root, '说明.rtf'), markdown = path.join(root, '说明.md')
    fs.writeFileSync(rtf, 'rtf body')
    fs.writeFileSync(markdown, 'markdown body')
    service.importAttachments(fixture.itemId, [rtf, markdown])
    const attachments = service.snapshot().projects[0].events[0].items[0].attachments
    const rtfAttachment = attachments.find(file => file.name === '说明.rtf')!
    const markdownAttachment = attachments.find(file => file.name === '说明.md')!
    expect(service.attachmentPath(rtfAttachment.id)).toBe(path.join(fixture.projectFolder, rtfAttachment.path))
    expect(() => service.attachmentPath(markdownAttachment.id)).toThrow('项目文件夹')

    service.saveLibraryFile({ name: 'Markdown 模板', purpose: '' })
    const unsupportedTemplate = service.snapshot().templates.find(template => template.name === 'Markdown 模板')!
    service.importLibraryFile(unsupportedTemplate.id, [markdown])
    const itemCount = service.snapshot().projects[0].events[0].items.length
    expect(() => service.resolveTemplateEditTarget({ eventId: fixture.eventId, templateId: unsupportedTemplate.id })).toThrow('项目文件夹')
    expect(service.snapshot().projects[0].events[0].items).toHaveLength(itemCount)
    expect(service.listEditSessions()).toHaveLength(0)

    const attachmentCount = service.snapshot().projects[0].events[0].items[0].attachments.length
    expect(() => service.recordOutput(markdown, {
      itemId: fixture.itemId,
      projectId: fixture.projectId,
      outputId: randomUUID(),
      version: 1,
      sha256: '0'.repeat(64),
      imported: true
    })).toThrow('项目文件夹')
    expect(service.listOutputs()).toHaveLength(0)
    expect(service.snapshot().projects[0].events[0].items[0].attachments).toHaveLength(attachmentCount)
  })

  it('keeps unsupported legacy drafts on disk without launching the editor', async () => {
    const fixture = makeFixture()
    const launch = vi.fn(async () => {})
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: launch }))
    const id = randomUUID()
    const draftPath = path.join('.workpack', 'editing', id, '旧稿.md')
    const file = path.join(fixture.projectFolder, draftPath)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'legacy')
    service.createEditSession({
      id, projectId: fixture.projectId, eventId: fixture.eventId, itemId: fixture.itemId,
      sourceKind: 'template', sourceId: fixture.templateId, editorId: 'system',
      draftPath, fileName: path.basename(file), initialSha256: await fileDigest(file)
    })
    try {
      await expect(manager.reopen({ sessionId: id })).rejects.toThrow('草稿文件夹')
      expect(launch).not.toHaveBeenCalled()
      expect(service.getEditSession(id).fileExists).toBe(true)
      expect(fs.readFileSync(file, 'utf8')).toBe('legacy')
    } finally { manager.close() }
  })

  it('rejects an unsupported Save-As file before preparing output history and preserves the draft', async () => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const save = vi.spyOn(manager.history, 'save')
    try {
      const session = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const unsupported = path.join(path.dirname(session.draftFullPath), '说明.md')
      fs.writeFileSync(unsupported, 'markdown body')
      await expect(manager.commit({ sessionId: session.id, selectedFile: '说明.md' })).rejects.toThrow('项目文件夹')
      expect(save).not.toHaveBeenCalled()
      expect(service.listOutputs()).toHaveLength(0)
      expect(service.listEditSessions().map(entry => entry.id)).toEqual([session.id])
      expect(fs.existsSync(session.draftFullPath)).toBe(true)
      expect(fs.existsSync(unsupported)).toBe(true)
    } finally { manager.close() }
  })

  it('retains the busy file diagnostic and the draft after exhausting copy retries', async () => {
    const { itemId } = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const session = await manager.startTemplateEdit({ itemId })
      fs.writeFileSync(session.draftFullPath, 'draft remains')
      const busy = Object.assign(new Error('busy ' + session.draftFullPath), { code: 'EBUSY' })
      const copy = vi.spyOn(fs.promises, 'copyFile').mockRejectedValue(busy)
      try {
        await expect(manager.commit({ sessionId: session.id })).rejects.toMatchObject({
          message: '文档占用中。请在编辑器中保存并关闭文档，再保存到项目。', cause: busy
        })
        expect(copy).toHaveBeenCalledTimes(3)
      } finally { copy.mockRestore() }
      expect(fs.readFileSync(session.draftFullPath, 'utf8')).toBe('draft remains')
      expect(service.listEditSessions()).toHaveLength(1)
      expect(service.listOutputs()).toHaveLength(0)
    } finally { manager.close() }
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
      expect(service.editSessionFolder(session.id)).toBe(path.dirname(draftFullPath))
      expect(launchedFiles[0]).not.toBe(fixture.templateAssetPath)
      expect(session.modified).toBe(false)

      // 1. Attempting to commit before any external save (or after Save-As to another file) must fail cleanly.
      const saveAsExtra = path.join(path.dirname(draftFullPath), '另存副本.docx')
      fs.writeFileSync(saveAsExtra, Buffer.from('SAVED-ELSEWHERE'))
      await expect(manager.commit({ sessionId: session.id, completePrepTask: true }))
        .rejects.toThrow(path.basename(saveAsExtra))
      fs.unlinkSync(saveAsExtra)
      await expect(manager.commit({ sessionId: session.id, completePrepTask: true }))
        .rejects.toThrow('草稿内容未变')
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
      expect(manager.snapshot().editSessions.find(row => row.id === session.id)?.locked).toBe(true)
      await manager.rebindService(service)
      expect(manager.snapshot().editSessions.find(row => row.id === session.id)?.locked).toBe(true)
      expect(lockedProbe.modified).toBe(true)

      // Attempting to commit while document is locked MUST fail and keep draft/session/task intact.
      await expect(manager.commit({ sessionId: session.id, completePrepTask: true }))
        .rejects.toThrow(/文档占用中/)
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
      expect(item.attachments).toHaveLength(1)
      const savedAttachment = item.attachments[0]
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

      // Missing draft folder raises a clear error instead of returning a broken path.
      const missingSession = service.createEditSession({
        id: '00000000-0000-4000-8000-000000000099',
        projectId: fixture.projectId,
        eventId: fixture.eventId,
        itemId: fixture.itemId,
        sourceKind: 'template',
        sourceId: fixture.templateId,
        fileName: 'missing.docx',
        draftPath: path.join('.workpack', 'editing', 'missing-session-dir', 'missing.docx'),
        editorId: 'system',
        initialSha256: originalTemplateHash
      })
      try {
        expect(() => service.editSessionFolder(missingSession.id)).toThrow(/找不到草稿文件夹/)
      } finally {
        service.deleteEditSessionRecord(missingSession.id)
      }
    } finally {
      manager.close()
    }
  })

  it('selects the editor once per new template, attachment or output draft', async () => {
    const { itemId } = makeFixture()
    const file = path.join(root, '源文件.docx')
    fs.writeFileSync(file, '文件')
    service.importAttachments(itemId, [file])
    const attachment = service.snapshot().projects[0].events[0].items[0].attachments[0]
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const resolve = vi.spyOn(detector, 'resolve')
    const manager = legacyManager(detector)
    try {
      await manager.history.importFile(itemId, null, file)
      const outputId = service.listOutputs()[0].id
      await manager.startTemplateEdit({ itemId })
      await manager.startAttachmentEdit({ attachmentId: attachment.id })
      await manager.startOutputEdit({ outputId })
      expect(resolve).toHaveBeenCalledTimes(3)
      expect(service.listEditSessions().map(row => row.editorId)).toEqual(['system', 'system', 'system'])
    } finally { manager.close() }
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
    try {
      await expect(unavailableManager.startTemplateEdit({
        eventId: fixture.eventId,
        templateId: secondTemplateId,
        editorId: 'wps'
      })).rejects.toThrow(/WPS Office 文字 不可用/)
      expect(service.snapshot().projects[0].events[0].items).toHaveLength(1)
      expect(service.listEditSessions()).toHaveLength(0)
    } finally { unavailableManager.close() }

    // 2. Mismatched extension (.pdf for .docx) must also roll back any created item.
    const okDetector = new EditorDetector({ openWithSystem: async () => {} })
    const okManager = new EditSessionManager(service, okDetector)
    try {
      await expect(okManager.startTemplateEdit({
        eventId: fixture.eventId,
        templateId: secondTemplateId,
        fileName: '项目A验收单.pdf'
      })).rejects.toThrow(/请保留 \.docx 扩展名/)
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

  it('protects an item and its draft until the session is handled', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector)
    try {
      const session = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const draftFullPath = path.join(fixture.projectFolder, session.draftPath)
      fs.writeFileSync(draftFullPath, Buffer.from('UNSAVED-USER-DRAFT'))

      expect(() => service.deleteItem(fixture.itemId)).toThrow('草稿')
      expect(service.listEditSessions()).toHaveLength(1)
      expect(fs.existsSync(draftFullPath)).toBe(true)
      expect(fs.readFileSync(draftFullPath, 'utf8')).toBe('UNSAVED-USER-DRAFT')
      await manager.discard(session.id)
      service.deleteItem(fixture.itemId)
      expect(service.snapshot().projects[0].events[0].items).toHaveLength(0)
    } finally {
      manager.close()
    }
  })

  it('protects project and matter drafts after restart and leaves unrelated records deletable', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const session = await startDraftBeforeRestart(fixture.itemId, detector, '待恢复草稿')
    const draft = session.draftFullPath
    const otherEvent = service.createLibraryEvent({ projectId: fixture.projectId, templateIds: [fixture.templateId], name: '其他事项', date: '', owner: '' })
    service.close()
    service = new WorkPackService(dataDir, undefined, { projectRoot })
    const manager = new EditSessionManager(service, detector)
    try {
      for (const remove of [
        () => service.deleteProject(fixture.projectId),
        () => service.deleteEvent(fixture.eventId),
        () => service.deleteItem(fixture.itemId)
      ]) expect(remove).toThrow('草稿')
      expect(service.listEditSessions().map(s => s.id)).toEqual([session.id])
      expect(fs.readFileSync(draft, 'utf8')).toBe('待恢复草稿')
      expect(fs.existsSync(fixture.projectFolder)).toBe(true)
      service.deleteEvent(otherEvent)
      await manager.discard(session.id)
      service.deleteEvent(fixture.eventId)
      service.deleteProject(fixture.projectId)
    } finally { manager.close() }
  })

  it('protects an output draft and its saved history from parent deletion', async () => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const initial = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(initial.draftFullPath, '已保存版本')
      await manager.commit({ sessionId: initial.id })
      const output = service.listOutputs()[0]
      const session = await manager.startOutputEdit({ outputId: output.id })
      fs.writeFileSync(session.draftFullPath, '待保存版本')
      expect(() => service.deleteProject(fixture.projectId)).toThrow('草稿')
      expect(() => service.deleteEvent(fixture.eventId)).toThrow('草稿')
      expect(() => service.deleteItem(fixture.itemId)).toThrow('草稿')
      expect(service.listOutputs()[0].versions.map(v => v.id)).toEqual(output.versions.map(v => v.id))
      expect(fs.readFileSync(session.draftFullPath, 'utf8')).toBe('待保存版本')
      await manager.discard(session.id)
      expect(() => service.deleteItem(fixture.itemId)).toThrow('已有产出')
      await manager.history.removeRecord({ kind: 'item', targetId: fixture.itemId })
      expect(service.listOutputs()).toHaveLength(0)
      service.restoreRecord(service.snapshot().removed![0].id)
      expect(service.listOutputs()[0].versions).toEqual(output.versions)
    } finally { manager.close() }
  })

  it('rejects a draft created after its target was removed during editor preparation', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const { release, preparing, copy } = pauseDraftCopy()
    const manager = new EditSessionManager(service, detector)
    try {
      const opening = manager.startTemplateEdit({ itemId: fixture.itemId })
      await preparing
      service.deleteItem(fixture.itemId)
      release()
      await expect(opening).rejects.toThrow('草稿所属')
      expect(service.listEditSessions()).toHaveLength(0)
      expect(fs.existsSync(fixture.templateAssetPath)).toBe(true)
    } finally { release(); copy.mockRestore(); manager.close() }
  })

  it('rejects an attachment draft if its source is removed during editor preparation', async () => {
    const fixture = makeFixture()
    const source = path.join(root, '附件.docx')
    fs.writeFileSync(source, '附件内容')
    service.importAttachments(fixture.itemId, [source])
    const attachment = service.snapshot().projects[0].events[0].items[0].attachments[0]
    // Keep the shared file on disk while removing the source record.
    service.db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?, ?)').run(
      randomUUID(), fixture.itemId, attachment.name, attachment.path, new Date().toISOString()
    )
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const { release, preparing, copy } = pauseDraftCopy()
    const manager = new EditSessionManager(service, detector)
    try {
      const opening = manager.startAttachmentEdit({ attachmentId: attachment.id })
      await preparing
      service.removeAttachment(attachment.id)
      release()
      await expect(opening).rejects.toThrow('草稿来源')
      expect(service.listEditSessions()).toHaveLength(0)
    } finally { release(); copy.mockRestore(); manager.close() }
  })

  it('persists uncommitted edit sessions across restart and cleans deferred draft folders on recovery', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const session = await startDraftBeforeRestart(fixture.itemId, detector, 'EDITED-BEFORE-RESTART')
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
      const leftoverFile = path.join(strayDir, 'leftover.docx')
      fs.writeFileSync(leftoverFile, 'tmp')
      service.queueDraftCleanup(fixture.projectFolder, strayDir, leftoverFile)

      const strayDirWithSaveAs = path.join(fixture.projectFolder, '.workpack', 'editing', 'stray-with-saveas')
      fs.mkdirSync(path.join(strayDirWithSaveAs, '最终稿'), { recursive: true })
      const trackedLeftover = path.join(strayDirWithSaveAs, 'tracked.docx')
      const preservedSubfolderCopy = path.join(strayDirWithSaveAs, '最终稿', '另存件.docx')
      fs.writeFileSync(trackedLeftover, 'tracked')
      fs.writeFileSync(preservedSubfolderCopy, 'KEEP-ME-SAFE')
      service.queueDraftCleanup(fixture.projectFolder, strayDirWithSaveAs, trackedLeftover)

      reopenedManager.close()
      service.close()

      service = new WorkPackService(dataDir, undefined, { projectRoot })
      expect(fs.existsSync(strayDir)).toBe(false)
      expect(fs.existsSync(trackedLeftover)).toBe(false)
      expect(fs.existsSync(preservedSubfolderCopy)).toBe(true)
      expect(fs.readFileSync(preservedSubfolderCopy, 'utf8')).toBe('KEEP-ME-SAFE')
    } finally {
      reopenedManager.close()
    }
  })

  it('preserves edits made after a save when delayed draft cleanup resumes at startup', async () => {
    const { itemId, projectFolder } = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const draft = await manager.startTemplateEdit({ itemId })
      fs.writeFileSync(draft.draftFullPath, 'saved version')
      const unlink = fs.promises.unlink
      const lock = vi.spyOn(fs.promises, 'unlink').mockImplementation(async file => {
        if (file === draft.draftFullPath) throw Object.assign(new Error('locked'), { code: 'EBUSY' })
        return unlink(file)
      })
      try { await manager.commit({ sessionId: draft.id }) }
      finally { lock.mockRestore() }
      expect(service.db.prepare("SELECT 1 FROM pending_operations WHERE kind='cleanup-edit-draft'").get()).toBeTruthy()
      manager.close()
      service.close()
      fs.writeFileSync(draft.draftFullPath, 'late editor save')
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      expect(fs.readFileSync(draft.draftFullPath, 'utf8')).toBe('late editor save')
      expect(fs.readFileSync(service.outputPath(service.listOutputs()[0].id), 'utf8')).toBe('saved version')
      expect(await listRetainedCopies(projectFolder, new Set())).toMatchObject([{ name: draft.fileName }])
      expect(service.db.prepare('SELECT 1 FROM pending_operations').get()).toBeUndefined()
    } finally { manager.close() }
  })

  it('keeps replacements and legacy entries without proof during delayed draft cleanup', async () => {
    const { projectFolder } = makeFixture()
    const dir = path.join(projectFolder, '.workpack', 'editing', randomUUID())
    fs.mkdirSync(dir, { recursive: true })
    const [replaced, legacy, unchanged] = ['replaced', 'legacy', 'unchanged'].map(name => path.join(dir, name + '.docx'))
    for (const file of [replaced, legacy, unchanged]) {
      fs.writeFileSync(file, 'original')
      service.queueDraftCleanup(projectFolder, dir, file)
    }
    service.db.prepare("UPDATE pending_operations SET payload=? WHERE json_extract(payload, '$.draftFile')=?")
      .run(JSON.stringify({ root: projectFolder, draftDir: dir, draftFile: legacy }), legacy)
    service.close()
    fs.renameSync(replaced, path.join(root, 'moved.docx'))
    fs.writeFileSync(replaced, 'original')
    service = new WorkPackService(dataDir, undefined, { projectRoot })
    expect(fs.existsSync(unchanged)).toBe(false)
    expect(fs.readFileSync(replaced, 'utf8')).toBe('original')
    expect(fs.readFileSync(legacy, 'utf8')).toBe('original')
    const retained = await listRetainedCopies(projectFolder, new Set())
    expect(retained.map(file => file.name).sort()).toEqual(['legacy.docx', 'replaced.docx'])
    expect(service.db.prepare('SELECT 1 FROM pending_operations').get()).toBeUndefined()
  })

  it('does not prune a replacement folder when resuming cleanup of a nested Save As draft', () => {
    const { projectFolder } = makeFixture()
    const sessionDir = path.join(projectFolder, '.workpack', 'editing', randomUUID())
    const file = path.join(sessionDir, '终稿', '记录.docx')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'draft')
    service.queueDraftCleanup(projectFolder, sessionDir, file)
    service.close()

    const replacement = path.join(root, '新目录')
    fs.mkdirSync(path.join(replacement, '终稿'), { recursive: true })
    fs.renameSync(sessionDir, path.join(root, '旧目录'))
    fs.symlinkSync(replacement, sessionDir, 'junction')
    service = new WorkPackService(dataDir, undefined, { projectRoot })
    expect(fs.existsSync(path.join(replacement, '终稿'))).toBe(true)
    expect(service.db.prepare('SELECT 1 FROM pending_operations').get()).toBeUndefined()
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
      expect(twoOutputs[1].versions[0].originalName).toBe(firstSession.fileName)
      expect(twoOutputs[1].versions[0].fileName).not.toBe(firstSession.fileName)
      expect(fs.readFileSync(service.outputPath(twoOutputs[0].id), 'utf8')).toBe('OUTPUT-FIRST-V1')
      expect(fs.readFileSync(service.outputPath(twoOutputs[1].id), 'utf8')).toBe('OUTPUT-SECOND-V1')

      const firstV1Path = path.join(fixture.projectFolder, twoOutputs[0].path)
      const firstV1Hash = await fileDigest(firstV1Path)

      // Explicitly edit a new version of the first output -> only the first bumps to V2; V1 remains readable from the archive.
      const v2Session = await manager.startOutputEdit({ outputId: twoOutputs[0].id })
      expect(v2Session.outputId).toBe(twoOutputs[0].id)
      fs.writeFileSync(path.join(fixture.projectFolder, v2Session.draftPath), Buffer.from('OUTPUT-FIRST-V2'))
      await manager.commit({ sessionId: v2Session.id })

      expect(onChanged).toHaveBeenCalled()
      expect(service.outputPath(twoOutputs[0].id)).toBe(firstV1Path)
      expect(await fileDigest(await manager.openOutputVersionPreview(twoOutputs[0].versions[0].id))).toBe(firstV1Hash)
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

  it.each(['close', 'launch error', 'replacement'])('cleans only the read-only preview and preserves nearby Save-As documents on %s', async scenario => {
    const { itemId, templateAssetPath } = makeFixture()
    service.importAttachments(itemId, [templateAssetPath])
    const attachment = service.snapshot().projects[0].events[0].items[0].attachments[0]
    let preview = ''
    const manager = new EditSessionManager(service, new EditorDetector({
      openWithSystem: async file => {
        preview = file
        const folder = path.dirname(file)
        // The file is read-only, but the editor can still save another document in its folder.
        expect(fs.statSync(file).mode & 0o200).toBe(0)
        fs.writeFileSync(path.join(folder, '另存稿.docx'), 'edits')
        fs.chmodSync(path.join(folder, '另存稿.docx'), 0o444)
        fs.mkdirSync(path.join(folder, '签收'))
        fs.writeFileSync(path.join(folder, '签收', '确认稿.docx'), 'signed')
        if (scenario === 'replacement') {
          fs.chmodSync(file, 0o600)
          fs.renameSync(file, path.join(root, 'preview.docx'))
          fs.writeFileSync(file, 'replacement')
        }
        if (scenario === 'launch error') throw new Error('viewer failed')
      }
    }))
    try {
      if (scenario === 'launch error') await expect(manager.openAttachmentPreview(attachment.id)).rejects.toThrow('viewer failed')
      else await manager.openAttachmentPreview(attachment.id)
      manager.close()
      const folder = path.dirname(preview)
      if (scenario === 'replacement') expect(fs.readFileSync(preview, 'utf8')).toBe('replacement')
      else expect(fs.existsSync(preview)).toBe(false)
      expect(fs.readFileSync(path.join(folder, '另存稿.docx'), 'utf8')).toBe('edits')
      expect(fs.statSync(path.join(folder, '另存稿.docx')).mode & 0o200).toBe(0)
      expect(fs.readFileSync(path.join(folder, '签收', '确认稿.docx'), 'utf8')).toBe('signed')
    } finally {
      manager.close()
      if (preview) {
        const folder = path.dirname(preview)
        // Windows requires the test's read-only Save As file to be writable before removal.
        const saved = path.join(folder, '另存稿.docx')
        if (fs.existsSync(saved)) fs.chmodSync(saved, 0o600)
        if (fs.existsSync(path.join(folder, '签收'))) fs.chmodSync(path.join(folder, '签收'), 0o700)
        fs.rmSync(folder, { recursive: true, force: true })
      }
    }
  })

  it('opens registered outputs via an isolated read-only preview copy without mutating registered version bytes', async () => {
    const fixture = makeFixture()
    const openedPaths: string[] = []
    const detector = new EditorDetector({
      openWithSystem: async filePath => { openedPaths.push(filePath) }
    })
    const manager = new EditSessionManager(service, detector)
    let previewFile: string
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
      await manager.rebindService(service)
      const other = new WorkPackService(path.join(root, 'other'), undefined, { projectRoot })
      try {
        await manager.rebindService(other)
        expect(manager.snapshot().editSessions).toHaveLength(0)
        expect(fs.existsSync(previewFile)).toBe(true)
        await manager.rebindService(service)
      } finally { other.close() }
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

  it('detects and preserves Save-As files inside nested draft subfolders on both commit and discard', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector)
    try {
      // Case A: Commit original tracked draft while a newer file exists inside a subfolder -> subfolder file preserved.
      const sessionA = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const draftA = path.join(fixture.projectFolder, sessionA.draftPath)
      const sessionDirA = path.dirname(draftA)
      fs.writeFileSync(draftA, Buffer.from('TRACKED-DRAFT-A'))
      const nestedFileA = path.join(sessionDirA, '最终稿', '最新合同.docx')
      fs.mkdirSync(path.dirname(nestedFileA), { recursive: true })
      fs.writeFileSync(nestedFileA, Buffer.from('SUBFOLDER-SAVE-AS-A'))

      const nestedLock = path.join(sessionDirA, '最终稿', '~$最新合同.docx')
      fs.writeFileSync(nestedLock, 'lock')
      expect((await manager.probe(sessionA.id)).locked).toBe(true)
      fs.unlinkSync(nestedLock)

      const probedA = await manager.probe(sessionA.id)
      expect(probedA.locked).toBe(false)
      expect(probedA.extraFiles).toEqual(['最终稿/最新合同.docx'])

      await expect(manager.commit({ sessionId: sessionA.id })).rejects.toThrow(/最终稿\/最新合同\.docx/)
      expect(fs.existsSync(draftA)).toBe(true)
      expect(fs.existsSync(nestedFileA)).toBe(true)

      await manager.commit({ sessionId: sessionA.id, selectedFile: '合同模板.docx' })
      expect(fs.existsSync(draftA)).toBe(false)
      expect(fs.existsSync(nestedFileA)).toBe(true)
      expect(fs.readFileSync(nestedFileA, 'utf8')).toBe('SUBFOLDER-SAVE-AS-A')

      // Case B: Explicitly commit the subfolder Save-As copy -> subfolder file moved in, empty subfolder pruned, original draft kept.
      const sessionB = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const draftB = path.join(fixture.projectFolder, sessionB.draftPath)
      const sessionDirB = path.dirname(draftB)
      fs.writeFileSync(draftB, Buffer.from('TRACKED-DRAFT-B'))
      const nestedFileB = path.join(sessionDirB, '最终稿', '定稿合同.docx')
      fs.mkdirSync(path.dirname(nestedFileB), { recursive: true })
      fs.writeFileSync(nestedFileB, Buffer.from('SUBFOLDER-FINAL-B'))

      await manager.commit({ sessionId: sessionB.id, selectedFile: '最终稿/定稿合同.docx' })
      expect(fs.existsSync(nestedFileB)).toBe(false)
      expect(fs.existsSync(path.dirname(nestedFileB))).toBe(false)
      expect(fs.existsSync(draftB)).toBe(true)
      expect(fs.readFileSync(draftB, 'utf8')).toBe('TRACKED-DRAFT-B')
      const committedB = service.snapshot().outputs.find(output => output.name === '定稿合同')
      expect(committedB).toBeTruthy()
      expect(fs.readFileSync(service.outputPath(committedB!.id), 'utf8')).toBe('SUBFOLDER-FINAL-B')

      // Case C: Discard session when subfolder Save-As exists -> only tracked draft is removed, subfolder copy preserved.
      const sessionC = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const draftC = path.join(fixture.projectFolder, sessionC.draftPath)
      const sessionDirC = path.dirname(draftC)
      const nestedFileC = path.join(sessionDirC, '最终稿', '放弃保留稿.docx')
      fs.mkdirSync(path.dirname(nestedFileC), { recursive: true })
      fs.writeFileSync(nestedFileC, Buffer.from('SUBFOLDER-DISCARD-KEEP-C'))

      const retained = async () => (await listRetainedCopies(fixture.projectFolder, service.activeEditSessionIds(fixture.projectId)))
        .map(file => file.name).sort()
      expect(await retained()).toEqual(['最新合同.docx', '合同模板.docx'].sort())

      await manager.discard(sessionC.id)
      expect(service.listEditSessions()).toHaveLength(0)
      expect(fs.existsSync(draftC)).toBe(false)
      expect(fs.existsSync(nestedFileC)).toBe(true)
      expect(fs.readFileSync(nestedFileC, 'utf8')).toBe('SUBFOLDER-DISCARD-KEEP-C')
      expect(await retained()).toEqual(['最新合同.docx', '合同模板.docx', '放弃保留稿.docx'].sort())
    } finally {
      manager.close()
    }
  })

  it('protects historical V1 via isolated read-only preview after V2 is published and across event date moves', async () => {
    const fixture = makeFixture()
    const openedPaths: string[] = []
    const detector = new EditorDetector({
      openWithSystem: async filePath => { openedPaths.push(filePath) }
    })
    const manager = new EditSessionManager(service, detector)
    const previewFiles: string[] = []
    try {
      // Commit V1
      const v1Session = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, v1Session.draftPath), Buffer.from('HISTORY-PROTECT-V1'))
      await manager.commit({ sessionId: v1Session.id })

      const afterV1 = service.snapshot().outputs[0]
      expect(afterV1.versions).toHaveLength(1)
      const v1AttachmentId = afterV1.attachmentId!
      const v1Path = service.outputPath(afterV1.id)
      const v1Hash = await fileDigest(v1Path)

      // Publish V2 via startOutputEdit
      const v2Session = await manager.startOutputEdit({ outputId: afterV1.id })
      fs.writeFileSync(path.join(fixture.projectFolder, v2Session.draftPath), Buffer.from('HISTORY-PROTECT-V2'))
      await manager.commit({ sessionId: v2Session.id })

      const afterV2 = service.snapshot().outputs[0]
      expect(afterV2.currentVersion).toBe(2)
      expect(afterV2.versions).toHaveLength(2)
      const v2AttachmentId = afterV2.attachmentId!
      const v2Path = service.outputPath(afterV2.id)
      const v2Hash = await fileDigest(v2Path)

      expect(service.outputVersionForAttachment(v1AttachmentId)).toBeNull()
      const v1Version = afterV2.versions[0]
      expect(v1Version).toMatchObject({ archived: true, attachmentId: null, path: '', exists: true })
      const v2Version = service.outputVersionForAttachment(v2AttachmentId)
      expect(v1Version?.version).toBe(1)
      expect(v2Version?.version).toBe(2)

      // Opening BOTH historical V1 and current V2 must use isolated preview copies.
      const v1Preview = await manager.openOutputVersionPreview(v1Version!.id)
      const v2Preview = await manager.openOutputVersionPreview(v2Version!.id)
      previewFiles.push(v1Preview, v2Preview)

      expect(v1Preview).not.toBe(v1Path)
      expect(v2Preview).not.toBe(v2Path)
      expect(fs.readFileSync(v1Preview, 'utf8')).toBe('HISTORY-PROTECT-V1')
      expect(fs.readFileSync(v2Preview, 'utf8')).toBe('HISTORY-PROTECT-V2')
      expect(openedPaths.slice(-2)).toEqual([v1Preview, v2Preview])

      // Mutating both preview copies must never mutate the stored V1 or V2 project files.
      fs.chmodSync(v1Preview, 0o666)
      fs.writeFileSync(v1Preview, Buffer.from('TAMPERED-V1'))
      fs.chmodSync(v2Preview, 0o666)
      fs.writeFileSync(v2Preview, Buffer.from('TAMPERED-V2'))
      expect(v2Path).toBe(v1Path)
      expect(await fileDigest(await manager.openOutputVersionPreview(v1Version.id))).toBe(v1Hash)
      expect(await fileDigest(v2Path)).toBe(v2Hash)

      // Moving the event date keeps BOTH historical V1 and current V2 version paths valid.
      service.updateEvent({ id: fixture.eventId, projectId: fixture.projectId, name: '设备交付', date: '2026-12-11', owner: '张三' })
      expect(fs.readFileSync(await manager.openOutputVersionPreview(v1Version.id), 'utf8')).toBe('HISTORY-PROTECT-V1')
      expect(fs.readFileSync(service.outputVersionPath(v2Version!.id), 'utf8')).toBe('HISTORY-PROTECT-V2')
    } finally {
      manager.close()
    }
    for (const previewFile of previewFiles) {
      expect(fs.existsSync(path.dirname(previewFile))).toBe(false)
    }
  })

  it('edits archived versions without hard links and never overwrites an existing destination', async () => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const link = vi.spyOn(fs.promises, 'link')
    try {
      const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(draft.draftFullPath, 'first')
      await manager.commit({ sessionId: draft.id, targetName: '合同.docx' })
      const first = service.listOutputs()[0]
      const next = await manager.startOutputEdit({ outputId: first.id })
      fs.writeFileSync(next.draftFullPath, 'second')
      await manager.commit({ sessionId: next.id })
      link.mockRejectedValue(Object.assign(new Error('no links'), { code: 'ENOTSUP' }))
      const versionId = first.versions[0].id
      const edit = await manager.startOutputEdit({ outputId: first.id, versionId })
      expect(fs.readFileSync(edit.draftFullPath, 'utf8')).toBe('first')
      const current = service.outputPath(first.id)
      await expect(manager.history.copy(service.savedOutputVersion(versionId).target, current)).rejects.toMatchObject({ code: 'EEXIST' })
      expect(fs.readFileSync(current, 'utf8')).toBe('second')
    } finally { link.mockRestore(); manager.close() }
  })

  it.each([
    { scenario: 'locked original', original: 'first', copy: 'second' },
    { scenario: 'recreated original', original: 'external', copy: 'second' },
    { scenario: 'locked numbered copy', original: 'second', copy: 'second' },
    { scenario: 'modified numbered copy', original: null, copy: 'external edit' },
    { scenario: 'deleted numbered copy', original: 'second', copy: null }
  ])('keeps attachment records consistent during cleanup with a $scenario', async ({ scenario, original, copy }) => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const unlink = fs.unlinkSync
    const mock = vi.spyOn(fs, 'unlinkSync')
    try {
      const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(draft.draftFullPath, 'first')
      await manager.commit({ sessionId: draft.id, targetName: '合同.docx' })
      const first = service.listOutputs()[0]
      const file = service.outputPath(first.id)
      const numbered = path.join(path.dirname(file), '合同 (1).docx')
      const next = await manager.startOutputEdit({ outputId: first.id })
      fs.writeFileSync(next.draftFullPath, 'second')
      mock.mockImplementation(target => {
        if ((scenario === 'locked original' && target === file) || (scenario === 'locked numbered copy' && target === numbered)) {
          throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        }
        // Simulate another process deleting the file just before our unlink.
        if (target === numbered && scenario === 'deleted numbered copy') unlink(numbered)
        unlink(target)
        if (target === file && scenario === 'recreated original') fs.writeFileSync(file, 'external', { flag: 'wx' })
        if (target === file && scenario === 'modified numbered copy') fs.writeFileSync(numbered, 'external edit')
      })
      await manager.commit({ sessionId: next.id })
      const promoted = original === 'second'
      if (scenario === 'modified numbered copy') expect(() => service.outputPath(first.id)).toThrow(/内容与已登记记录不一致/)
      else expect(service.outputPath(first.id)).toBe(promoted ? file : numbered)
      const contents = (target: string) => fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null
      expect(contents(file)).toBe(original)
      expect(contents(numbered)).toBe(copy)
      if (scenario.startsWith('locked')) {
        expect(service.attachmentPath(first.attachmentId!)).toBe(promoted ? numbered : file)
      } else {
        expect(service.db.prepare('SELECT id FROM attachments WHERE id=?').get(first.attachmentId)).toBeUndefined()
      }
    } finally { mock.mockRestore(); manager.close() }
  })

  it.each(['before copying', 'partial copy', 'after switching paths'])(
    'recovers interrupted attachment cleanup %s without losing the active version or an unrelated file',
    async phase => {
      const fixture = makeFixture()
      const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
      let oldId: string, original: string, numbered: string
      try {
        const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
        fs.writeFileSync(draft.draftFullPath, 'first')
        await manager.commit({ sessionId: draft.id, targetName: '合同.docx' })
        const first = service.listOutputs()[0]
        oldId = first.attachmentId!
        original = service.outputPath(first.id)
        numbered = path.join(path.dirname(original), '合同 (1).docx')
        const next = await manager.startOutputEdit({ outputId: first.id })
        fs.writeFileSync(next.draftFullPath, 'second')

        // Leave the last committed database state on disk, including the cleanup journal.
        service.db.exec(`CREATE TEMP TRIGGER interrupt_retirement BEFORE DELETE ON attachments
          WHEN old.id='${oldId}' BEGIN SELECT RAISE(ABORT, 'interrupted'); END`)
        const copy = fs.promises.copyFile
        const hook = vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (from, to, flags) => {
          if (String(to) !== original || phase === 'after switching paths') return copy(from, to, flags)
          if (phase === 'partial copy') fs.writeFileSync(original, 'unrelated bytes', { flag: 'wx' })
          throw new Error('copy interrupted')
        })
        try { await manager.commit({ sessionId: next.id }) } finally { hook.mockRestore() }
        expect(service.listOutputs()[0].currentVersion).toBe(2)
        expect(service.db.prepare('SELECT id FROM attachments WHERE id=?').get(oldId)).toBeTruthy()
      } finally { manager.close() }
      service.close()
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      const output = service.listOutputs()[0]
      expect(service.db.prepare('SELECT id FROM attachments WHERE id=?').get(oldId)).toBeUndefined()
      expect(service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
      const active = phase === 'after switching paths' ? original : numbered
      expect(service.outputPath(output.id)).toBe(active)
      expect(fs.readFileSync(active, 'utf8')).toBe('second')
      if (phase === 'partial copy') expect(fs.readFileSync(original, 'utf8')).toBe('unrelated bytes')
      const item = service.snapshot().projects[0].events[0].items[0]
      expect(item.attachments.map(a => a.id)).toEqual([output.attachmentId])
      const backup = await createWorkspaceBackup(service, developmentGit(), root)
      expect(fs.readFileSync(path.join(backup.folder, 'projects', fixture.projectId, output.path), 'utf8')).toBe('second')
      expect(output.versions[0]).toMatchObject({ version: 1, archived: true })
    }
  )

  it('does not adopt an externally edited copy while reclaiming the original name', async () => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(draft.draftFullPath, 'first')
      await manager.commit({ sessionId: draft.id, targetName: '合同.docx' })
      const first = service.listOutputs()[0]
      const original = service.outputPath(first.id)
      const numbered = path.join(path.dirname(original), '合同 (1).docx')
      const next = await manager.startOutputEdit({ outputId: first.id })
      fs.writeFileSync(next.draftFullPath, 'second')
      const copy = fs.promises.copyFile
      const hook = vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (from, to, flags) => {
        await copy(from, to, flags)
        if (String(to) === original) fs.writeFileSync(original, 'unrelated edit')
      })
      try { await manager.commit({ sessionId: next.id }) } finally { hook.mockRestore() }
      expect(fs.readFileSync(original, 'utf8')).toBe('unrelated edit')
      expect(service.outputPath(first.id)).toBe(numbered)
      expect(fs.readFileSync(numbered, 'utf8')).toBe('second')
      expect(service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
      expect(service.db.prepare('SELECT id FROM attachments WHERE id=?').get(first.attachmentId)).toBeUndefined()
    } finally { manager.close() }
  })

  it.each(['single', 'batch'] as const)('protects missing library templates during %s output exports', async mode => {
    const { itemId } = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const signed = path.join(root, '签字稿.docx')
      fs.writeFileSync(signed, 'signed')
      await manager.history.importFile(itemId, null, signed)
      const output = service.listOutputs()[0], version = output.versions[0]
      const name = mode === 'batch'
        ? outputExportName('测试项目A', '设备交付', path.basename(signed), 1) : '空白表格.docx'
      service.saveLibraryFile({ name: '客户表', purpose: '' })
      const template = service.listTemplates().find(t => t.name === '客户表')!
      const source = path.join(root, name)
      fs.writeFileSync(source, 'blank form')
      service.importLibraryFile(template.id, [source])
      const asset = () => service.listTemplates().find(t => t.id === template.id)!.assets[0]
      const missing = path.join(service.templateRoot, asset().path)
      fs.unlinkSync(missing)
      const alias = path.join(root, 'template-folder')
      fs.symlinkSync(path.dirname(missing), alias, 'junction')
      if (mode === 'single') {
        await expect(manager.history.exportVersion(version.id, async () => path.join(alias, name))).rejects.toThrow(/模板文件/)
      } else {
        const [result] = await manager.history.exportBatch({
          mode: 'current', items: [{ outputId: output.id, versionId: version.id }]
        }, alias)
        expect(result.error).toContain('模板文件')
      }
      expect(fs.existsSync(missing)).toBe(false)
      expect(asset().exists).toBe(false)
      const separate = path.join(alias, '其他副本.docx')
      expect(await manager.history.exportVersion(version.id, async () => separate)).toBe(true)
      expect(fs.readFileSync(separate, 'utf8')).toBe('signed')
    } finally { manager.close() }
  })

  it('blocks exports to a missing attachment in another project through a directory alias', async () => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(draft.draftFullPath, 'first')
      await manager.commit({ sessionId: draft.id })
      const version = service.listOutputs()[0].versions[0]
      const projectId = service.saveProject({ name: '项目B', customer: '乙', owner: '乙', contact: '', note: '' })
      service.createLibraryEvent({ projectId, templateIds: [fixture.templateId], name: '签约', date: '2026-12-10', owner: '乙' })
      const targetItem = service.snapshot().projects.find(p => p.id === projectId)!.events[0].items[0]
      const seedDoc = path.join(root, '项目B原附件.docx')
      fs.writeFileSync(seedDoc, 'seed-doc')
      service.importAttachments(targetItem.id, [seedDoc])
      const project = service.snapshot().projects.find(p => p.id === projectId)!
      const attachment = project.events[0].items[0].attachments[0]
      const missing = service.attachmentPath(attachment.id)
      fs.unlinkSync(missing)
      const alias = path.join(root, 'alias')
      fs.symlinkSync(project.folder, alias, 'junction')
      await expect(manager.history.exportVersion(version.id, async () => path.join(alias, attachment.path))).rejects.toThrow(/项目文件/)
      expect(fs.existsSync(missing)).toBe(false)
      expect(await manager.history.exportVersion(version.id, async () => path.join(alias, '副本.docx'))).toBe(true)
    } finally { manager.close() }
  })

  it('exports an exact saved version with no change to history, the current file, drafts or the Git ref', async () => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const bytes = Buffer.from([0xff, 0, 13, 10, 128])
      fs.writeFileSync(draft.draftFullPath, bytes)
      await manager.commit({ sessionId: draft.id, targetName: '货物签收单.docx' })
      const first = service.listOutputs()[0]
      const second = await manager.startOutputEdit({ outputId: first.id })
      fs.writeFileSync(second.draftFullPath, 'saved V2')
      await manager.commit({ sessionId: second.id })
      const currentFile = service.outputPath(first.id)
      fs.writeFileSync(currentFile, 'outside changes')
      const before = service.listOutputs()
      const [v1, v2] = before[0].versions
      const store = await GitOutputStore.open(developmentGit(), fixture.projectFolder, fixture.projectId, false)
      const head = await store.head()
      const choose = vi.fn<(name: string) => Promise<string | undefined>>().mockResolvedValue(undefined)
      expect(await manager.history.exportVersion(v1.id, choose)).toBe(false)
      expect(choose).toHaveBeenCalledWith('WP_测试项目A_设备交付_货物签收单_V1.docx')
      const copy = path.join(root, '发给客户.docx')
      expect(await manager.history.exportVersion(v1.id, async () => path.join(root, '发给客户'))).toBe(true)
      expect(fs.readFileSync(copy)).toEqual(bytes)
      await expect(manager.history.exportVersion(v2.id, async () => copy)).rejects.toMatchObject({
        message: '已存在同名文件，请更换文件名或位置。', cause: expect.objectContaining({ code: 'EEXIST' })
      })
      expect(fs.readFileSync(copy)).toEqual(bytes)
      await expect(manager.history.exportVersion(v1.id, async () => currentFile)).rejects.toThrow(/项目文件/)
      await expect(manager.history.exportVersion(v1.id, async () => copy + '.pdf')).rejects.toThrow(/扩展名/)
      await expect(manager.history.exportVersion(v1.id, async () => path.join(store.repository, 'copy.docx'))).rejects.toThrow(/目录/)
      const saved = path.join(root, '第二版.docx')
      await manager.history.exportVersion(v2.id, async () => saved)
      expect(fs.readFileSync(saved, 'utf8')).toBe('saved V2')
      expect(fs.readFileSync(currentFile, 'utf8')).toBe('outside changes')
      expect(await store.head()).toBe(head)
      expect(service.listOutputs()).toEqual(before)
      expect(service.listEditSessions()).toHaveLength(0)
      service.db.prepare('UPDATE output_versions SET sha256=? WHERE id=?').run('0'.repeat(64), v1.id)
      const invalid = path.join(root, '失败.docx')
      await expect(manager.history.exportVersion(v1.id, async () => invalid)).rejects.toThrow(/不一致/)
      expect(fs.existsSync(invalid)).toBe(false)
    } finally { manager.close() }
  })

  it('reserves both existing and missing output paths when the project root has an alias', async () => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(draft.draftFullPath, 'first')
      await manager.commit({ sessionId: draft.id })
      const first = service.listOutputs()[0]
      const next = await manager.startOutputEdit({ outputId: first.id })
      fs.writeFileSync(next.draftFullPath, 'current')
      await manager.commit({ sessionId: next.id })
      const current = service.outputPath(first.id)

      // Model a persisted short root even on volumes without Windows 8.3 names.
      const alias = path.join(root, 'PROJEC~1')
      fs.symlinkSync(fixture.projectFolder, alias, 'junction')
      service.db.prepare('UPDATE projects SET folder=? WHERE id=?').run(alias, fixture.projectId)
      const exportFirst = () => manager.history.exportVersion(first.versions[0].id, async () => current)
      await expect.soft(exportFirst()).rejects.toThrow(/项目文件/)
      expect(fs.readFileSync(current, 'utf8')).toBe('current')
      fs.unlinkSync(current)
      await expect(exportFirst()).rejects.toThrow(/项目文件/)
      expect(fs.existsSync(current)).toBe(false)
    } finally { manager.close() }
  })

  it('exports verified legacy files and rejects changed or unconfirmed bytes before releasing a copy', async () => {
    const fixture = makeFixture()
    const manager = legacyManager(new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const session = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(session.draftFullPath, 'legacy')
      await manager.commit({ sessionId: session.id })
      const output = service.listOutputs()[0]
      const id = output.versions[0].id
      const file = path.join(root, '原件.docx')
      await manager.history.exportVersion(id, async () => file)
      expect(fs.readFileSync(file, 'utf8')).toBe('legacy')
      fs.writeFileSync(service.outputPath(output.id), 'changed')
      const invalid = path.join(root, '不应导出.docx')
      const choose = vi.fn(async () => invalid)
      await expect(manager.history.exportVersion(id, choose)).rejects.toThrow(/不一致/)
      service.db.prepare("UPDATE output_versions SET source='unverified_legacy' WHERE id=?").run(id)
      await expect(manager.history.exportVersion(id, choose)).rejects.toThrow(/核对/)
      expect(choose).toHaveBeenCalledTimes(1)
      expect(fs.existsSync(invalid)).toBe(false)
    } finally { manager.close() }
  })

  it.each(['recover', 'probeAll'] as const)('retries a failed %s on the same workspace without resetting a healthy binding', async step => {
    const other = new WorkPackService(path.join(root, 'other'), undefined, { projectRoot })
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const recovery = vi.spyOn(OutputHistory.prototype, 'recover')
    const probe = vi.spyOn(manager, 'probeAll')
    try {
      const failure = new Error('temporary read failure')
      if (step === 'recover') recovery.mockRejectedValueOnce(failure)
      else probe.mockRejectedValueOnce(failure)
      await expect(manager.rebindService(other)).rejects.toThrow(failure)
      expect(manager.needsRebind).toBe(true)
      expect(probe).toHaveBeenCalledTimes(1)
      await manager.rebindService(other)
      expect(manager.needsRebind).toBe(false)
      await manager.rebindService(other)
      expect(recovery).toHaveBeenCalledTimes(2)
      expect(probe).toHaveBeenCalledTimes(2)
    } finally {
      recovery.mockRestore()
      probe.mockRestore()
      manager.close()
      other.close()
    }
  })

  it('detects external draft writes after switching back without a focus or manual refresh', async () => {
    const fixture = makeFixture()
    const other = new WorkPackService(path.join(root, 'other'), undefined, { projectRoot })
    const changed = vi.fn()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }),
      changed, { debounceMs: 30 })
    try {
      const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
      await manager.rebindService(other)
      await manager.rebindService(service)
      changed.mockClear()
      fs.writeFileSync(path.join(fixture.projectFolder, draft.draftPath), '切回后保存')
      await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(
        expect.objectContaining({ id: draft.id, modified: true })
      ), { timeout: 5000 })
      expect(service.getEditSession(draft.id).modified).toBe(true)
    } finally {
      manager.close()
      other.close()
    }
  })

  it('rebinds open draft watchers when a missing project is relocated to a renamed directory', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const draft = await startDraftBeforeRestart(fixture.itemId, detector)
    const moved = path.join(root, '已转交的存档')
    fs.renameSync(fixture.projectFolder, moved)
    const manager = new EditSessionManager(service, detector, undefined, { debounceMs: 30 })
    try {
      manager.restoreWatchers()
      expect(service.getEditSession(draft.id).fileExists).toBe(false)
      service.relocateProject(fixture.projectId, moved)
      await manager.rebindProjectWatchers(fixture.projectId)
      const file = path.join(moved, draft.draftPath)
      expect(service.getEditSession(draft.id).draftFullPath).toBe(file)
      fs.writeFileSync(file, '重新定位后修改的内容')
      await vi.waitFor(() => expect(service.getEditSession(draft.id).modified).toBe(true), { timeout: 5000 })
      await manager.discard(draft.id)
    } finally { manager.close() }
  })

  it('restores archived bytes after restart and project rename without overwriting edits or touching the user repository', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const marker = path.join(fixture.projectFolder, '.git', 'HEAD')
    fs.mkdirSync(path.dirname(marker))
    fs.writeFileSync(marker, 'ref: refs/heads/user')
    let manager = new EditSessionManager(service, detector)
    try {
      const v1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const original = Buffer.from([0, 255, 13, 10, 42, 128, 0])
      fs.writeFileSync(v1.draftFullPath, original)
      await manager.commit({ sessionId: v1.id })
      const first = service.listOutputs()[0]
      const v2 = await manager.startOutputEdit({ outputId: first.id })
      fs.writeFileSync(v2.draftFullPath, 'second')
      await manager.commit({ sessionId: v2.id })
      expect(fs.readFileSync(marker, 'utf8')).toBe('ref: refs/heads/user')
      expect(service.listOutputs()[0].fileName).toBe(first.fileName)
      expect(fs.readdirSync(path.dirname(service.outputPath(first.id)))).toEqual(['合同模板.docx'])
      manager.close()
      service.close()
      const moved = path.join(root, '跨目录改名')
      fs.renameSync(fixture.projectFolder, moved)
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      service.relocateProject(fixture.projectId, moved)
      expect(fs.readFileSync(service.outputPath(first.id), 'utf8')).toBe('second')
      expect(service.snapshot().projects[0].events[0].items[0].attachments[0].exists).toBe(true)
      service.saveProject({ id: fixture.projectId, name: '改名后 项目', customer: '甲', owner: '乙', contact: '', note: '' })
      manager = new EditSessionManager(service, detector)
      const draft = await manager.startOutputEdit({ outputId: first.id, versionId: first.versions[0].id })
      expect(fs.readFileSync(draft.draftFullPath)).toEqual(original)
      await manager.discard(draft.id)
      const modified = service.outputPath(first.id)
      fs.writeFileSync(modified, 'unsaved external changes')
      expect(await manager.history.restore(first.versions[0].id)).toBe(3)
      expect(fs.readFileSync(modified, 'utf8')).toBe('unsaved external changes')
      expect(fs.readFileSync(service.outputPath(first.id))).toEqual(original)
      const versions = service.listOutputs()[0].versions
      expect(versions.map(v => v.version)).toEqual([1, 2, 3])
      expect(fs.readFileSync(await manager.openOutputVersionPreview(versions[1].id), 'utf8')).toBe('second')
      fs.unlinkSync(service.outputPath(first.id))
      expect(await manager.history.restore(versions[2].id)).toBe(4)
      expect(fs.readFileSync(service.outputPath(first.id))).toEqual(original)
      expect(service.listOutputs()[0].versions.map(v => v.restoredFrom)).toEqual([undefined, undefined, 1, 3])
    } finally { manager.close() }
  })

  it('rewinds interrupted Git publication, retains failed drafts, and refuses a missing or diverged repository', async () => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(draft.draftFullPath, 'version one')
      service.db.exec("CREATE TEMP TRIGGER fail_save BEFORE INSERT ON outputs BEGIN SELECT RAISE(ABORT, 'disk full'); END")
      await expect(manager.commit({ sessionId: draft.id })).rejects.toThrow('disk full')
      const store = await GitOutputStore.open(developmentGit(), fixture.projectFolder, fixture.projectId, false)
      expect(await store.head()).toBeNull()
      expect(service.listOutputs()).toHaveLength(0)
      expect(fs.readFileSync(draft.draftFullPath, 'utf8')).toBe('version one')
      service.db.exec('DROP TRIGGER fail_save')
      await manager.commit({ sessionId: draft.id })
      const output = service.listOutputs()[0]
      const next = await manager.startOutputEdit({ outputId: output.id })
      fs.writeFileSync(next.draftFullPath, 'version two')
      const head = await store.head()
      const prepared = await store.prepare(next.draftFullPath, { projectId: fixture.projectId,
        outputId: output.id, operationId: randomUUID(), version: 2, originalName: next.fileName,
        format: '.docx', sha256: await fileDigest(next.draftFullPath) }, head)
      await store.publish(prepared)
      await expect(manager.commit({ sessionId: next.id })).rejects.toThrow(/不一致/)
      expect(await store.head()).toBe(prepared.commit)
      service.db.prepare('UPDATE output_git_heads SET pending=? WHERE project_id=?').run(prepared.commit, fixture.projectId)
      await manager.history.recover()
      expect(await store.head()).toBe(head)
      fs.renameSync(store.repository, store.repository + '-offline')
      const choose = vi.fn(async () => undefined)
      await expect(manager.history.exportVersion(output.versions[0].id, choose)).rejects.toThrow(/仓库缺失/)
      expect(choose).not.toHaveBeenCalled()
      expect(service.listOutputs()[0].versions[0]).toMatchObject({ exists: true, archiveMissing: true })
      await expect(manager.commit({ sessionId: next.id })).rejects.toThrow(/仓库缺失/)
      expect(fs.existsSync(store.repository)).toBe(false)
      expect(fs.readFileSync(service.outputPath(output.id), 'utf8')).toBe('version one')
      expect(fs.readFileSync(next.draftFullPath, 'utf8')).toBe('version two')
      fs.renameSync(store.repository + '-offline', store.repository)
      await manager.commit({ sessionId: next.id })
      expect(service.listOutputs()[0].currentVersion).toBe(2)
    } finally { manager.close() }
  })

  it('shows interrupted saves only after a failed rewind and retries once without losing the draft', async () => {
    const { itemId, projectId, projectFolder } = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const history = manager.history
    try {
      const source = path.join(root, '交付.docx')
      fs.writeFileSync(source, 'first version')
      await history.importFile(itemId, null, source)
      const output = service.listOutputs()[0]
      const store = await GitOutputStore.open(developmentGit(), projectFolder, projectId, false)
      const original = await store.head()
      const draft = await manager.startOutputEdit({ outputId: output.id })
      fs.writeFileSync(draft.draftFullPath, 'unsaved edits')
      const publish = GitOutputStore.prototype.publish
      const during = vi.spyOn(GitOutputStore.prototype, 'publish').mockImplementationOnce(async function (this: GitOutputStore, prepared) {
        expect(history.pendingRecoveries()).toEqual([])
        return publish.call(this, prepared)
      })
      vi.spyOn(service, 'recordOutput').mockImplementationOnce(() => { throw new Error('write failed') })
      vi.spyOn(GitOutputStore.prototype, 'rollback').mockRejectedValueOnce(new Error('offline'))
      await expect(manager.commit({ sessionId: draft.id })).rejects.toThrow('write failed')
      expect(during).toHaveBeenCalledTimes(1)
      expect(history.pendingRecoveries()).toEqual([{ id: projectId, name: '测试项目A', folder: projectFolder }])
      expect(() => service.removeRecord({ kind: 'project', targetId: projectId })).toThrow('重试恢复')
      fs.mkdirSync(path.join(root, 'backup'))
      await expect(history.backupWorkspace(path.join(root, 'backup'), () => {})).rejects.toThrow('工作台')
      const published = await store.head()
      expect(published).not.toBe(original)
      const journal = service.db.prepare('UPDATE output_git_heads SET pending=? WHERE project_id=?')
      journal.run('f'.repeat(40), projectId)
      await expect(history.retryRecovery(projectId)).rejects.toThrow('无法核对')
      expect(await store.head()).toBe(published)
      expect(history.pendingRecoveries()).toHaveLength(1)
      journal.run(published, projectId)
      await expect(Promise.all([history.retryRecovery(projectId), history.retryRecovery(projectId)])).resolves.toEqual([true, false])
      expect(history.pendingRecoveries()).toEqual([])
      expect(await store.head()).toBe(original)
      expect(service.listOutputs()[0].versions).toHaveLength(1)
      expect(fs.readFileSync(service.outputPath(output.id), 'utf8')).toBe('first version')
      expect(fs.readFileSync(draft.draftFullPath, 'utf8')).toBe('unsaved edits')
    } finally { vi.restoreAllMocks(); manager.close() }
  })

  it('keeps the changed draft when an editor saves again during publication', async () => {
    const fixture = makeFixture()
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    const publish = GitOutputStore.prototype.publish
    const hook = vi.spyOn(GitOutputStore.prototype, 'publish')
    try {
      const draft = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(draft.draftFullPath, 'original draft')
      hook.mockImplementationOnce(async function (this: GitOutputStore, prepared) {
        await publish.call(this, prepared)
        fs.writeFileSync(draft.draftFullPath, 'last minute edits')
      })
      await expect(manager.commit({ sessionId: draft.id })).rejects.toThrow('稿件已变化')
      expect(service.listOutputs()).toHaveLength(0)
      expect(service.getEditSession(draft.id).fileExists).toBe(true)
      await manager.commit({ sessionId: draft.id })
      const output = service.listOutputs()[0]
      expect(output.currentVersion).toBe(1)
      expect(fs.readFileSync(service.outputPath(output.id), 'utf8')).toBe('last minute edits')
    } finally { hook.mockRestore(); manager.close() }
  })

  it('serializes concurrent saves, checks archive integrity and never replaces an unrelated file', async () => {
    const fixture = makeFixture()
    const confirmCurrent = vi.fn(async () => true)
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }), undefined, { confirmCurrent })
    try {
      const session = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(session.draftFullPath, 'v1')
      await manager.commit({ sessionId: session.id })
      const first = service.listOutputs()[0]
      const drafts = await Promise.all([1, 2].map(() => manager.startOutputEdit({ outputId: first.id })))
      drafts.forEach((d, i) => fs.writeFileSync(d.draftFullPath, 'bytes-' + i))
      await Promise.all(drafts.map(d => manager.commit({ sessionId: d.id })))
      expect(confirmCurrent).toHaveBeenCalledWith(2)
      const versions = service.listOutputs()[0].versions
      expect(versions.map(v => v.version)).toEqual([1, 2, 3])
      const read = await Promise.all(versions.map(v => manager.openOutputVersionPreview(v.id)))
      expect(versions.map(v => v.fileName)).toEqual([first.fileName, first.fileName, first.fileName])
      expect(read.map(f => fs.readFileSync(f, 'utf8')).sort()).toEqual(['bytes-0', 'bytes-1', 'v1'])
      service.db.prepare('UPDATE output_versions SET sha256=? WHERE id=?').run('0'.repeat(64), versions[0].id)
      await expect(manager.history.restore(versions[0].id)).rejects.toThrow(/不一致/)
      expect(service.listOutputs()[0].currentVersion).toBe(3)
    } finally { manager.close() }
  })

  it('migrates only explicitly linked current version without guessing, protects pending-history attachments via preview, and supports manual resolution', async () => {
    const fixture = makeFixture()
    const openedPaths: string[] = []
    const detector = new EditorDetector({
      openWithSystem: async filePath => { openedPaths.push(filePath) }
    })
    const preSeed = path.join(root, '旧预置附件.docx')
    fs.writeFileSync(preSeed, Buffer.from('PRE-SEED-PLAIN-ATTACHMENT'))
    service.importAttachments(fixture.itemId, [preSeed])
    const initialAttachmentId = service.snapshot().projects[0].events[0].items[0].attachments[0].id
    const manager = legacyManager(detector)
    let v1AttachmentId: string
    let ordinaryAttachmentId: string
    let v2AttachmentId = ''
    let v3AttachmentId: string
    let mainOutputId = ''
    let v2Path: string
    try {
      // 1. Create V1
      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('LEGACY-MAIN-V1'))
      await manager.commit({ sessionId: s1.id })
      const afterV1 = service.snapshot().outputs[0]
      mainOutputId = afterV1.id
      v1AttachmentId = afterV1.attachmentId!

      // 2. Upload an ordinary same-name attachment BETWEEN V1 and V2
      const ordinaryUpload = path.join(root, '合同模板.docx')
      fs.writeFileSync(ordinaryUpload, Buffer.from('ORDINARY-UPLOAD-BETWEEN-V1-AND-V2'))
      service.importAttachments(fixture.itemId, [ordinaryUpload])
      const itemAttachmentsAfterUpload = service.snapshot().projects[0].events[0].items[0].attachments
      ordinaryAttachmentId = itemAttachmentsAfterUpload.at(-1)!.id

      // 3. Create V2 and V3
      const s2 = await manager.startOutputEdit({ outputId: mainOutputId })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('LEGACY-MAIN-V2'))
      await manager.commit({ sessionId: s2.id })
      v2AttachmentId = service.snapshot().outputs.find(o => o.id === mainOutputId)!.attachmentId!
      v2Path = service.outputPath(mainOutputId)

      const s3 = await manager.startOutputEdit({ outputId: mainOutputId })
      fs.writeFileSync(path.join(fixture.projectFolder, s3.draftPath), Buffer.from('LEGACY-MAIN-V3'))
      await manager.commit({ sessionId: s3.id })
      v3AttachmentId = service.snapshot().outputs.find(o => o.id === mainOutputId)!.attachmentId!
    } finally {
      manager.close()
    }

    // Simulate upgrading from a legacy workspace before `output_versions` existed.
    service.db.exec('DROP TABLE output_versions')
    service.close()

    service = new WorkPackService(dataDir, undefined, { projectRoot })
    const upgradedManager = new EditSessionManager(service, detector)
    let previewFile: string
    try {
      const mainOutput = service.snapshot().outputs.find(o => o.id === mainOutputId)!
      // Step 1: ONLY current version (V3) is migrated; V1 and V2 stay pending, and the ordinary upload is NOT misclassified!
      expect(mainOutput.currentVersion).toBe(3)
      expect(mainOutput.versions.map(v => v.version)).toEqual([3])
      expect(mainOutput.versions[0].attachmentId).toBe(v3AttachmentId)
      expect(mainOutput.versions[0].status).toBe('confirmed')
      expect(mainOutput.pendingVersions).toEqual([1, 2])
      expect(service.outputVersionForAttachment(ordinaryAttachmentId)).toBeNull()
      expect(service.outputVersionForAttachment(v1AttachmentId)).toBeNull()
      expect(service.outputVersionForAttachment(v2AttachmentId)).toBeNull()
      expect(service.outputVersionForAttachment(initialAttachmentId)).toBeNull()

      // Step 2: While historical gaps exist, ALL attachments on this item require isolated read-only preview
      // and healthy attachments cannot be overwritten via relocateAttachment.
      expect(service.itemHasPendingOutputHistory(fixture.itemId)).toBe(true)
      expect(service.attachmentNeedsReadOnlyPreview(v2AttachmentId)).toBe(true)
      expect(service.attachmentNeedsReadOnlyPreview(ordinaryAttachmentId)).toBe(true)
      previewFile = await upgradedManager.openAttachmentPreview(v2AttachmentId)
      expect(previewFile).not.toBe(v2Path)
      expect(openedPaths.at(-1)).toBe(previewFile)
      expect(fs.readFileSync(previewFile, 'utf8')).toBe('LEGACY-MAIN-V2')

      const replacement = path.join(root, 'replace-attempt.docx')
      fs.writeFileSync(replacement, Buffer.from('REPLACE-ATTEMPT'))
      expect(() => service.relocateAttachment(v2AttachmentId, replacement)).toThrow(/请先确认此文件项的历史版本/)

      // Step 3 (manual resolution): user explicitly assigns real V1 and real V2.
      service.resolveOutputVersion({ action: 'assign', outputId: mainOutputId, version: 1, attachmentId: v1AttachmentId })
      service.resolveOutputVersion({ action: 'assign', outputId: mainOutputId, version: 2, attachmentId: v2AttachmentId })

      const resolvedOutput = service.snapshot().outputs.find(o => o.id === mainOutputId)!
      expect(resolvedOutput.pendingVersions).toEqual([])
      expect(resolvedOutput.versions.map(v => v.version)).toEqual([1, 2, 3])
      expect(resolvedOutput.versions.map(v => v.attachmentId)).toEqual([v1AttachmentId, v2AttachmentId, v3AttachmentId])
      expect(resolvedOutput.versions.every(v => v.status === 'confirmed')).toBe(true)
      expect(service.outputVersionForAttachment(ordinaryAttachmentId)).toBeNull()
      expect(service.itemHasPendingOutputHistory(fixture.itemId)).toBe(false)
    } finally {
      upgradedManager.close()
    }
    expect(fs.existsSync(path.dirname(previewFile))).toBe(false)
  })

  it('keeps removed V1 as pending without misclassifying different-name attachments and supports marking missing', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = legacyManager(detector)
    let outputId = ''
    let unrelatedAttachmentId: string
    try {
      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('V1-TO-REMOVE'))
      await manager.commit({ sessionId: s1.id })
      const afterV1 = service.snapshot().outputs[0]
      outputId = afterV1.id
      const v1AttachmentId = afterV1.attachmentId!

      // Remove V1 attachment record, upload an unrelated different-name file, then create V2.
      service.db.prepare('DELETE FROM attachments WHERE id=?').run(v1AttachmentId)
      const unrelated = path.join(root, '说明材料.docx')
      fs.writeFileSync(unrelated, Buffer.from('UNRELATED-DOC'))
      service.importAttachments(fixture.itemId, [unrelated])
      unrelatedAttachmentId = service.snapshot().projects[0].events[0].items[0].attachments.at(-1)!.id

      const s2 = await manager.startOutputEdit({ outputId })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('V2-CONTENT'))
      await manager.commit({ sessionId: s2.id })
    } finally {
      manager.close()
    }

    service.db.exec('DROP TABLE output_versions')
    service.close()

    service = new WorkPackService(dataDir, undefined, { projectRoot })
    const afterUpgrade = service.snapshot().outputs.find(o => o.id === outputId)!
    expect(afterUpgrade.currentVersion).toBe(2)
    expect(afterUpgrade.versions.map(v => v.version)).toEqual([2])
    expect(afterUpgrade.pendingVersions).toEqual([1])
    expect(service.outputVersionForAttachment(unrelatedAttachmentId)).toBeNull()
    expect(service.attachmentNeedsReadOnlyPreview(unrelatedAttachmentId)).toBe(true)

    // User marks V1 as having no original file to link -> resolves gap cleanly without touching unrelated attachment.
    service.resolveOutputVersion({ action: 'dismiss', outputId, version: 1 })
    const settled = service.snapshot().outputs.find(o => o.id === outputId)!
    expect(settled.pendingVersions).toEqual([])
    expect(settled.versions.find(v => v.version === 1)?.status).toBe('missing')
    expect(service.outputVersionForAttachment(unrelatedAttachmentId)).toBeNull()
    expect(service.itemHasPendingOutputHistory(fixture.itemId)).toBe(false)
  })

  it('flags pre-source heuristic rows as unverified and repairs mis-migrated workspaces via backup or manual unlink', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = legacyManager(detector)
    const v2BackupPath = path.join(root, 'backup-at-v2.sqlite')
    let outputId = ''
    let v1AttachmentId: string
    let ordinaryAttachmentId: string
    let realV2AttachmentId: string
    let v3AttachmentId: string
    try {
      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('REPAIR-V1'))
      await manager.commit({ sessionId: s1.id })
      outputId = service.snapshot().outputs[0].id
      v1AttachmentId = service.snapshot().outputs[0].attachmentId!

      const ordinaryFile = path.join(root, '合同模板.docx')
      fs.writeFileSync(ordinaryFile, Buffer.from('ORDINARY-MISLINKED-FILE'))
      service.importAttachments(fixture.itemId, [ordinaryFile])
      ordinaryAttachmentId = service.snapshot().projects[0].events[0].items[0].attachments.at(-1)!.id

      const s2 = await manager.startOutputEdit({ outputId })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('REPAIR-V2-REAL'))
      await manager.commit({ sessionId: s2.id })
      realV2AttachmentId = service.snapshot().outputs[0].attachmentId!

      // Take a pre-upgrade style backup right at V2 (without output_versions, like commit 9ec81c5).
      service.backupDatabase(v2BackupPath)

      const s3 = await manager.startOutputEdit({ outputId })
      fs.writeFileSync(path.join(fixture.projectFolder, s3.draftPath), Buffer.from('REPAIR-V3'))
      await manager.commit({ sessionId: s3.id })
      v3AttachmentId = service.snapshot().outputs[0].attachmentId!
    } finally {
      manager.close()
    }

    // Strip `output_versions` from the backup so it represents a true pre-upgrade backup.
    removeVersionTableFromBackup(v2BackupPath)

    // Simulate a workspace that was already mis-migrated by the earlier heuristic build (no `source` column,
    // where the ordinary attachment was wrongly linked as V2 instead of realV2AttachmentId).
    const ordinaryAtt = service.db.prepare('SELECT * FROM attachments WHERE id=?').get(ordinaryAttachmentId) as Record<string, string>
    const v1Att = service.db.prepare('SELECT * FROM attachments WHERE id=?').get(v1AttachmentId) as Record<string, string>
    const v3Att = service.db.prepare('SELECT * FROM attachments WHERE id=?').get(v3AttachmentId) as Record<string, string>
    service.db.exec(`
      DROP TABLE output_versions;
      CREATE TABLE output_versions (
        id TEXT PRIMARY KEY,
        output_id TEXT NOT NULL REFERENCES outputs(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL,
        file_name TEXT NOT NULL,
        path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(output_id, version)
      );
    `)
    const { randomUUID } = await import('node:crypto')
    const legacyV1Id = randomUUID()
    const legacyWrongV2Id = randomUUID()
    const legacyV3Id = randomUUID()
    const insertOld = service.db.prepare('INSERT INTO output_versions VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    insertOld.run(legacyV1Id, outputId, 1, v1AttachmentId, v1Att.name, v1Att.path, 'hash-v1', v1Att.created_at)
    insertOld.run(legacyWrongV2Id, outputId, 2, ordinaryAttachmentId, ordinaryAtt.name, ordinaryAtt.path, 'hash-wrong', ordinaryAtt.created_at)
    insertOld.run(legacyV3Id, outputId, 3, v3AttachmentId, v3Att.name, v3Att.path, 'hash-v3', v3Att.created_at)
    service.close()

    // Reopen in the fixed version: pre-source historical rows (V1, wrong V2) are marked unverified.
    service = new WorkPackService(dataDir, undefined, { projectRoot })
    const flagged = service.snapshot().outputs.find(o => o.id === outputId)!
    expect(flagged.versions.find(v => v.version === 1)?.status).toBe('unverified')
    expect(flagged.versions.find(v => v.version === 2)?.status).toBe('unverified')
    expect(flagged.versions.find(v => v.version === 3)?.status).toBe('confirmed')
    // Confirmed V3 cannot be unlinked.
    expect(() => service.resolveOutputVersion({ action: 'unlink', versionId: legacyV3Id })).toThrow(/手动关联的历史版本和待核对的版本可撤回关联/)

    // Reconciling with the V2 backup automatically revokes the mis-linked ordinary attachment and confirms real V2,
    // while leaving unverified V1 (not proven by the V2-only backup) for explicit user confirmation.
    const report = service.reconcileOutputHistoryFromBackup(v2BackupPath)
    expect(report.revoked).toBe(1)
    expect(report.confirmed).toBe(1)
    expect(report.mismatched).toBe(0)
    expect(report.remainingPending).toBe(1)

    const afterBackup = service.snapshot().outputs.find(o => o.id === outputId)!
    expect(service.outputVersionForAttachment(ordinaryAttachmentId)).toBeNull()
    expect(afterBackup.versions.find(v => v.version === 2)?.attachmentId).toBe(realV2AttachmentId)
    expect(afterBackup.versions.find(v => v.version === 2)?.status).toBe('confirmed')
    expect(afterBackup.versions.find(v => v.version === 1)?.status).toBe('unverified')

    // User manually unlinks V1 and re-assigns it (and confirmed rows cannot be unlinked).
    service.resolveOutputVersion({ action: 'unlink', versionId: legacyV1Id })
    expect(service.snapshot().outputs.find(o => o.id === outputId)!.pendingVersions).toEqual([1])
    service.resolveOutputVersion({ action: 'assign', outputId, version: 1, attachmentId: v1AttachmentId })

    const finalOutput = service.snapshot().outputs.find(o => o.id === outputId)!
    expect(finalOutput.pendingVersions).toEqual([])
    expect(finalOutput.versions.map(v => [v.version, v.attachmentId, v.status])).toEqual([
      [1, v1AttachmentId, 'confirmed'],
      [2, realV2AttachmentId, 'confirmed'],
      [3, v3AttachmentId, 'confirmed']
    ])
    expect(service.itemHasPendingOutputHistory(fixture.itemId)).toBe(false)
  })

  it('keeps content-relocated V1 unverified on backup reconciliation when disk SHA-256 mismatches, and allows revoking or backup-overriding manual mis-picks', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = legacyManager(detector)
    const v1BackupPath = path.join(root, 'backup-at-v1.sqlite')
    let outputId: string
    let v1AttachmentId: string
    let ordinaryAttachmentId: string
    let originalV1Sha: string
    let originalV1SavedCopy: string
    try {
      // 1. Create V1 and take a true pre-upgrade backup at V1.
      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('TRUE-ORIGINAL-V1-CONTENT'))
      await manager.commit({ sessionId: s1.id })

      const afterV1 = service.snapshot().outputs[0]
      outputId = afterV1.id
      v1AttachmentId = afterV1.attachmentId!
      originalV1Sha = afterV1.sha256
      originalV1SavedCopy = path.join(root, 'original-v1-copy.docx')
      fs.copyFileSync(service.outputPath(outputId), originalV1SavedCopy)

      service.backupDatabase(v1BackupPath)

      // Upload an ordinary attachment as well.
      const ordinaryDoc = path.join(root, '普通补充材料.docx')
      fs.writeFileSync(ordinaryDoc, Buffer.from('ORDINARY-EXTRA-DOC'))
      service.importAttachments(fixture.itemId, [ordinaryDoc])
      ordinaryAttachmentId = service.snapshot().projects[0].events[0].items[0].attachments.at(-1)!.id

      // Create V2 so V1 becomes historical.
      const s2 = await manager.startOutputEdit({ outputId })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('NEW-V2-CONTENT'))
      await manager.commit({ sessionId: s2.id })
    } finally {
      manager.close()
    }

    removeVersionTableFromBackup(v1BackupPath)

    // Simulate what happened in the old version BEFORE output_versions existed:
    // V1's attachment record was relocated to a different file with WRONG content, and output_versions didn't exist yet.
    const wrongRelocatedFile = path.join(fixture.projectFolder, '事项', fs.readdirSync(path.join(fixture.projectFolder, '事项'))[0], fixture.itemId, '错误替换文件.docx')
    fs.writeFileSync(wrongRelocatedFile, Buffer.from('WRONG-REPLACED-V1-FILE'))
    const wrongRelPath = path.relative(fixture.projectFolder, wrongRelocatedFile)
    const wrongSha = await fileDigest(wrongRelocatedFile)
    // Remove the old V1 file from the item folder so only the wrong relocated file exists at v1AttachmentId.
    const oldV1RelPath = (service.db.prepare('SELECT path FROM attachments WHERE id=?').get(v1AttachmentId) as { path: string }).path
    fs.unlinkSync(path.join(fixture.projectFolder, oldV1RelPath))
    service.db.prepare('UPDATE attachments SET name=?, path=? WHERE id=?').run('错误替换文件.docx', wrongRelPath, v1AttachmentId)
    service.db.exec('DROP TABLE output_versions')
    service.close()

    // Reopen in the new version -> V1 is pending (`pendingVersions: [1]`).
    service = new WorkPackService(dataDir, undefined, { projectRoot })
    expect(service.snapshot().outputs[0].pendingVersions).toEqual([1])

    // P1 check: Reconciling with the true V1 backup MUST check disk SHA-256!
    // Since v1AttachmentId now points to `错误替换文件.docx` whose SHA-256 != originalV1Sha,
    // it MUST NOT mark it confirmed and MUST NOT overwrite its sha256 with originalV1Sha!
    const mismatchReport = service.reconcileOutputHistoryFromBackup(v1BackupPath)
    expect(mismatchReport.confirmed).toBe(0)
    expect(mismatchReport.mismatched).toBe(1)
    expect(mismatchReport.remainingPending).toBe(1)

    const afterMismatch = service.snapshot().outputs[0]
    const unverifiedV1 = afterMismatch.versions.find(v => v.version === 1)!
    expect(unverifiedV1.status).toBe('unverified')
    expect(unverifiedV1.sha256).toBe(wrongSha)
    expect(unverifiedV1.sha256).not.toBe(originalV1Sha)
    expect(service.itemHasPendingOutputHistory(fixture.itemId)).toBe(true)

    // P2 check (part A - manual unlink): User unlinks unverified V1, then accidentally assigns `ordinaryAttachmentId` as V1.
    // Even after `assign`, `reversible` MUST be true so the user can manually unlink their mistake!
    service.resolveOutputVersion({ action: 'unlink', versionId: unverifiedV1.id })
    service.resolveOutputVersion({ action: 'assign', outputId, version: 1, attachmentId: ordinaryAttachmentId })
    const misPicked = service.snapshot().outputs[0].versions.find(v => v.version === 1)!
    expect(misPicked.attachmentId).toBe(ordinaryAttachmentId)
    expect(misPicked.status).toBe('confirmed')
    expect(misPicked.reversible).toBe(true)
    // Recorded V2 is NOT reversible.
    expect(service.snapshot().outputs[0].versions.find(v => v.version === 2)!.reversible).toBe(false)

    // Manual unlink of the mis-picked user_confirmed row works cleanly!
    service.resolveOutputVersion({ action: 'unlink', versionId: misPicked.id })
    expect(service.snapshot().outputs[0].pendingVersions).toEqual([1])
    expect(service.outputVersionForAttachment(ordinaryAttachmentId)).toBeNull()

    // P2 check (part B - backup override of wrong manual pick):
    // User again wrongly assigns `ordinaryAttachmentId` as V1, then restores the true V1 file onto v1AttachmentId's path
    // and runs backup reconciliation -> backup MUST override `user_confirmed` mis-pick, revoke `ordinaryAttachmentId`,
    // and confirm the true V1!
    service.resolveOutputVersion({ action: 'assign', outputId, version: 1, attachmentId: ordinaryAttachmentId })
    fs.copyFileSync(originalV1SavedCopy, wrongRelocatedFile)

    // A backup cannot silently replace an explicitly selected manual version.
    const review = new EditSessionManager(service, detector)
    try {
      const selected = service.listOutputs()[0].versions.find(v => v.version === 1)!
      await review.history.setFinal({ outputId, versionId: selected.id, expectedFinalId: null })
      const protectedReport = service.reconcileOutputHistoryFromBackup(v1BackupPath)
      expect(protectedReport.protectedFinals).toBe(1)
      expect(protectedReport.revoked).toBe(0)
      expect(finalVersion(service.listOutputs()[0])?.attachmentId).toBe(ordinaryAttachmentId)
      await review.history.setFinal({ outputId, versionId: null, expectedFinalId: selected.id })
    } finally { review.close() }

    const fixedReport = service.reconcileOutputHistoryFromBackup(v1BackupPath)
    expect(fixedReport.revoked).toBe(1)
    expect(fixedReport.confirmed).toBe(1)
    expect(fixedReport.mismatched).toBe(0)
    expect(fixedReport.remainingPending).toBe(0)

    const afterFix = service.snapshot().outputs[0]
    expect(service.outputVersionForAttachment(ordinaryAttachmentId)).toBeNull()
    const confirmedV1 = afterFix.versions.find(v => v.version === 1)!
    expect(confirmedV1.attachmentId).toBe(v1AttachmentId)
    expect(confirmedV1.status).toBe('confirmed')
    expect(confirmedV1.sha256).toBe(originalV1Sha)
    // Backup-verified row is now immutable (`recorded` -> `reversible === false`).
    expect(confirmedV1.reversible).toBe(false)
  })

  it('prevents relocateAttachment from replacing registered output version content while allowing exact-hash recovery when missing', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = legacyManager(detector)
    try {
      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('IMMUTABLE-V1-BYTES'))
      await manager.commit({ sessionId: s1.id })

      const afterV1 = service.snapshot().outputs[0]
      const v1AttachmentId = afterV1.attachmentId!
      const v1Path = service.outputPath(afterV1.id)
      const v1Hash = await fileDigest(v1Path)

      const s2 = await manager.startOutputEdit({ outputId: afterV1.id })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('IMMUTABLE-V2-BYTES'))
      await manager.commit({ sessionId: s2.id })

      const differentFile = path.join(root, 'tampered.docx')
      fs.writeFileSync(differentFile, Buffer.from('DIFFERENT-CONTENT-NOT-V1'))

      // 1. While V1 exists on disk, relocating it with ANY file must be rejected.
      expect(() => service.relocateAttachment(v1AttachmentId, differentFile)).toThrow(/Version 1 文件仍在。请选择「编辑新版本」/)
      expect(fs.readFileSync(service.outputVersionPath(service.outputVersionForAttachment(v1AttachmentId)!.id), 'utf8')).toBe('IMMUTABLE-V1-BYTES')

      // 2. If V1 goes missing on disk, relocating with different content MUST STILL be rejected.
      const backupExactV1 = path.join(root, 'v1-backup.docx')
      fs.copyFileSync(v1Path, backupExactV1)
      fs.unlinkSync(v1Path)

      expect(() => service.relocateAttachment(v1AttachmentId, differentFile)).toThrow(/恢复 Version 1 需要该版本的原件/)

      // 3. Relocating the missing V1 with the exact original bytes succeeds and preserves V1's hash and version.
      service.relocateAttachment(v1AttachmentId, backupExactV1)
      const recoveredV1 = service.outputVersionForAttachment(v1AttachmentId)!
      expect(recoveredV1.version).toBe(1)
      expect(recoveredV1.sha256).toBe(v1Hash)
      const recoveredPath = service.outputVersionPath(recoveredV1.id)
      expect(path.basename(recoveredPath)).toBe(path.basename(backupExactV1))
      expect(await fileDigest(recoveredPath)).toBe(v1Hash)
      expect(fs.readFileSync(recoveredPath, 'utf8')).toBe('IMMUTABLE-V1-BYTES')
    } finally {
      manager.close()
    }
  })

  it('recovers unattached V1 from original backup path and opens isolated preview by versionId', async () => {
    const fixture = makeFixture()
    const opened: string[] = []
    const detector = new EditorDetector({
      openWithSystem: async target => {
        opened.push(target)
      }
    })
    const manager = legacyManager(detector)
    const v1BackupPath = path.join(root, 'backup-v1-unattached.sqlite')
    let outputId = ''
    let v1AttachmentId: string
    let originalV1Sha: string
    let originalV1FileName: string
    try {
      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('KEPT-ON-DISK-V1-BYTES'))
      await manager.commit({ sessionId: s1.id })

      const afterV1 = service.snapshot().outputs[0]
      outputId = afterV1.id
      v1AttachmentId = afterV1.attachmentId!
      originalV1Sha = afterV1.sha256
      originalV1FileName = afterV1.fileName
      service.backupDatabase(v1BackupPath)

      const s2 = await manager.startOutputEdit({ outputId })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('LATEST-V2-BYTES'))
      await manager.commit({ sessionId: s2.id })
    } finally {
      manager.close()
    }

    removeVersionTableFromBackup(v1BackupPath)

    // Keep the original V1 file intact on disk, while pointing v1AttachmentId to another file.
    const itemDir = path.join(fixture.projectFolder, '事项', fs.readdirSync(path.join(fixture.projectFolder, '事项'))[0], fixture.itemId)
    const otherFile = path.join(itemDir, '另一份文件.docx')
    fs.writeFileSync(otherFile, Buffer.from('OTHER-ATTACHMENT-BYTES'))
    const otherRelPath = path.relative(fixture.projectFolder, otherFile)
    service.db.prepare('UPDATE attachments SET name=?, path=? WHERE id=?').run('另一份文件.docx', otherRelPath, v1AttachmentId)
    service.db.exec('DROP TABLE output_versions')
    service.close()

    service = new WorkPackService(dataDir, undefined, { projectRoot })
    expect(service.snapshot().outputs[0].pendingVersions).toEqual([1])

    const report = service.reconcileOutputHistoryFromBackup(v1BackupPath)
    expect(report).toEqual({ confirmed: 1, revoked: 0, mismatched: 0, remainingPending: 0 })

    const recoveredOutput = service.snapshot().outputs.find(o => o.id === outputId)!
    const recoveredV1 = recoveredOutput.versions.find(v => v.version === 1)!
    expect(recoveredV1.attachmentId).toBeNull()
    expect(recoveredV1.status).toBe('confirmed')
    expect(recoveredV1.exists).toBe(true)
    expect(recoveredV1.fileName).toBe(originalV1FileName)
    expect(recoveredV1.sha256).toBe(originalV1Sha)
    expect(service.outputVersionForAttachment(v1AttachmentId)).toBeNull()

    const previewManager = new EditSessionManager(service, detector)
    try {
      const previewPath = await previewManager.openOutputVersionPreview(recoveredV1.id)
      expect(opened).toContain(previewPath)
      expect(previewPath.startsWith(fixture.projectFolder)).toBe(false)
      expect(path.basename(path.dirname(previewPath))).toMatch(/^workpack-output-preview-/)
      expect(fs.readFileSync(previewPath, 'utf8')).toBe('KEPT-ON-DISK-V1-BYTES')

      // Create another independent output to verify cross-output versionId rejection.
      const otherS1 = await previewManager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, otherS1.draftPath), Buffer.from('OTHER-OUTPUT-V1'))
      await previewManager.commit({ sessionId: otherS1.id })
      const otherOutputId = service.snapshot().outputs.find(o => o.id !== outputId)!.id
      await expect(previewManager.startOutputEdit({ outputId: otherOutputId, versionId: recoveredV1.id }))
        .rejects.toThrow(/所选历史版本不属于该产出文件/)

      // Starting a new version from recovered V1 uses V1's bytes (not V2's) and commits V3 cleanly.
      const s3 = await previewManager.startOutputEdit({ outputId, versionId: recoveredV1.id })
      const s3DraftFull = path.join(fixture.projectFolder, s3.draftPath)
      expect(fs.readFileSync(s3DraftFull, 'utf8')).toBe('KEPT-ON-DISK-V1-BYTES')
      fs.writeFileSync(s3DraftFull, Buffer.from('BRANCHED-FROM-V1-TO-V3'))
      await previewManager.commit({ sessionId: s3.id })

      const afterV3 = service.snapshot().outputs.find(o => o.id === outputId)!
      expect(afterV3.currentVersion).toBe(3)
      expect(afterV3.versions.map(v => v.version)).toEqual([1, 2, 3])
      expect(fs.readFileSync(service.outputVersionPath(afterV3.versions[0].id), 'utf8')).toBe('KEPT-ON-DISK-V1-BYTES')
      expect(fs.readFileSync(service.outputVersionPath(afterV3.versions[1].id), 'utf8')).toBe('LATEST-V2-BYTES')
      expect(fs.readFileSync(service.outputVersionPath(afterV3.versions[2].id), 'utf8')).toBe('BRANCHED-FROM-V1-TO-V3')

      // Relocating unattached V1: rejects while file exists, rejects wrong-content replacement, restores on exact bytes.
      const wrongFile = path.join(root, 'wrong-v1.docx')
      fs.writeFileSync(wrongFile, Buffer.from('WRONG-CONTENT'))
      expect(() => service.relocateOutputVersion(recoveredV1.id, wrongFile)).toThrow(/Version 1 文件仍在/)

      const v1DiskPath = service.outputVersionPath(recoveredV1.id)
      const movedV1Backup = path.join(root, 'moved-v1-original.docx.bak')
      fs.renameSync(v1DiskPath, movedV1Backup)
      expect(service.snapshot().outputs.find(o => o.id === outputId)!.versions.find(v => v.version === 1)!.exists).toBe(false)

      const beforeFailedRecovery = service.snapshot().outputs
      const versionDir = path.dirname(v1DiskPath)
      const filesBeforeFailedRecovery = fs.readdirSync(versionDir)
      expect(() => service.relocateOutputVersion(recoveredV1.id, wrongFile)).toThrow(/恢复 Version 1 需要该版本的原件/)

      const changingBackup = path.join(root, 'changing-v1.docx')
      fs.copyFileSync(movedV1Backup, changingBackup)
      const copy = vi.spyOn(service, 'copyFile').mockImplementationOnce((source, destination, mode) => {
        fs.writeFileSync(source, 'CHANGED-BEFORE-COPY')
        fs.copyFileSync(source, destination, mode)
      })
      try {
        expect(() => service.relocateOutputVersion(recoveredV1.id, changingBackup)).toThrow(/恢复 Version 1 需要该版本的原件/)
      } finally {
        copy.mockRestore()
      }
      expect(service.snapshot().outputs).toEqual(beforeFailedRecovery)
      expect(fs.readdirSync(versionDir)).toEqual(filesBeforeFailedRecovery)

      service.relocateOutputVersion(recoveredV1.id, movedV1Backup)
      const relocatedV1 = service.snapshot().outputs.find(o => o.id === outputId)!.versions.find(v => v.version === 1)!
      expect(relocatedV1.exists).toBe(true)
      expect(relocatedV1.attachmentId).toBeNull()
      expect(relocatedV1.fileName).toBe(path.basename(v1DiskPath))
      expect(await fileDigest(service.outputVersionPath(relocatedV1.id))).toBe(relocatedV1.sha256)
      const relocatedPreview = await previewManager.openOutputVersionPreview(relocatedV1.id)
      expect(fs.readFileSync(relocatedPreview, 'utf8')).toBe('KEPT-ON-DISK-V1-BYTES')
    } finally {
      previewManager.close()
    }
  })

  it('reserves missing historical version paths against new commits/uploads and enforces SHA-256 on version open and recovery', async () => {
    const fixture = makeFixture()
    const opened: string[] = []
    const detector = new EditorDetector({
      openWithSystem: async filePath => { opened.push(filePath) }
    })
    const manager = legacyManager(detector)
    try {
      // 1. Save V1 and branch V1 -> V2 so they occupy distinct project paths.
      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('OUTPUT-V1-BYTES'))
      await manager.commit({ sessionId: s1.id })

      const afterV1 = service.snapshot().outputs[0]
      const s2 = await manager.startOutputEdit({ outputId: afterV1.id })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('OUTPUT-V2-BYTES'))
      await manager.commit({ sessionId: s2.id })

      const afterV2 = service.snapshot().outputs.find(o => o.id === afterV1.id)!
      const v1 = afterV2.versions.find(v => v.version === 1)!
      const v2 = afterV2.versions.find(v => v.version === 2)!
      const v2OriginalFullPath = path.join(fixture.projectFolder, v2.path)
      expect(v2.path).not.toBe(v1.path)

      // 2. Move V2 out of the project directory (keeping its filename) while keeping V1 intact.
      const movedOutDir = path.join(root, 'moved-out')
      fs.mkdirSync(movedOutDir, { recursive: true })
      const movedV2 = path.join(movedOutDir, path.basename(v2OriginalFullPath))
      fs.renameSync(v2OriginalFullPath, movedV2)
      expect(fs.existsSync(v2OriginalFullPath)).toBe(false)
      expect(service.snapshot().outputs.find(o => o.id === afterV1.id)!.versions.find(v => v.version === 2)!.exists).toBe(false)

      // 3. Branch from V1 -> commit V3; must NOT reuse V2's missing registered path.
      const s3 = await manager.startOutputEdit({ outputId: afterV1.id, versionId: v1.id })
      const s3DraftFull = path.join(fixture.projectFolder, s3.draftPath)
      expect(fs.readFileSync(s3DraftFull, 'utf8')).toBe('OUTPUT-V1-BYTES')
      fs.writeFileSync(s3DraftFull, Buffer.from('OUTPUT-V3-FROM-V1-BYTES'))
      await manager.commit({ sessionId: s3.id })

      const afterV3 = service.snapshot().outputs.find(o => o.id === afterV1.id)!
      const v3 = afterV3.versions.find(v => v.version === 3)!
      expect(v3.path).not.toBe(v2.path)
      expect(afterV3.versions.find(v => v.version === 2)!.exists).toBe(false)
      expect(afterV3.versions.find(v => v.version === 2)!.path).toBe(v2.path)
      expect(fs.readFileSync(service.outputVersionPath(v1.id), 'utf8')).toBe('OUTPUT-V1-BYTES')
      expect(fs.readFileSync(service.outputVersionPath(v3.id), 'utf8')).toBe('OUTPUT-V3-FROM-V1-BYTES')

      // 4. While V2 is still missing, new independent commits and manual uploads must also skip V2's path.
      const sOther = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, sOther.draftPath), Buffer.from('INDEPENDENT-OUTPUT-BYTES'))
      await manager.commit({ sessionId: sOther.id })
      const otherOutput = service.snapshot().outputs.find(o => o.id !== afterV1.id)!
      expect(otherOutput.path).not.toBe(v2.path)

      const uploadDir = path.join(root, 'upload-collision')
      fs.mkdirSync(uploadDir, { recursive: true })
      const uploadFile = path.join(uploadDir, path.basename(v2.path))
      fs.writeFileSync(uploadFile, Buffer.from('UPLOADED-FILE-BYTES'))
      service.importAttachments(fixture.itemId, [uploadFile])
      const updatedItem = service.snapshot().projects[0].events[0].items[0]
      const uploadedAtt = updatedItem.attachments.find(a => a.name === path.basename(v2.path) && a.id !== v2.attachmentId)
      expect(uploadedAtt).toBeDefined()
      expect(uploadedAtt!.path).not.toBe(v2.path)
      expect(fs.existsSync(v2OriginalFullPath)).toBe(false)

      // 5. Relocate V2 back to its original path cleanly.
      service.relocateOutputVersion(v2.id, movedV2)
      const relocatedV2 = service.snapshot().outputs.find(o => o.id === afterV1.id)!.versions.find(v => v.version === 2)!
      expect(relocatedV2.exists).toBe(true)
      expect(relocatedV2.contentMismatch).toBe(false)
      expect(relocatedV2.path).toBe(v2.path)
      const v2Preview = await manager.openOutputVersionPreview(v2.id)
      expect(fs.readFileSync(v2Preview, 'utf8')).toBe('OUTPUT-V2-BYTES')

      // 6. The current matter check reports the mismatch; open and edit also verify it independently.
      fs.writeFileSync(v2OriginalFullPath, Buffer.from('TAMPERED-V2-BYTES'))
      await service.checkEventOutputContents(fixture.eventId)
      const tamperedOutput = service.snapshot().outputs.find(o => o.id === afterV1.id)!
      const tamperedV2 = tamperedOutput.versions.find(v => v.version === 2)!
      expect(tamperedV2.exists).toBe(true)
      expect(tamperedV2.contentMismatch).toBe(true)
      expect(tamperedOutput.versions.find(v => v.version === 1)!.contentMismatch).toBe(false)
      expect(tamperedOutput.versions.find(v => v.version === 3)!.contentMismatch).toBe(false)
      expect(() => service.outputVersionPath(v2.id)).toThrow(/文件内容与已登记记录不一致/)
      await expect(manager.openOutputVersionPreview(v2.id)).rejects.toThrow(/文件内容与已登记记录不一致/)
      await expect(manager.startOutputEdit({ outputId: afterV1.id, versionId: v2.id })).rejects.toThrow(/文件内容与已登记记录不一致/)

      // The same checks apply to the current version.
      const v3FullPath = path.join(fixture.projectFolder, v3.path)
      fs.writeFileSync(v3FullPath, Buffer.from('TAMPERED-V3-BYTES'))
      await service.checkEventOutputContents(fixture.eventId)
      const tamperedV3Output = service.snapshot().outputs.find(o => o.id === afterV1.id)!
      expect(tamperedV3Output.contentMismatch).toBe(true)
      expect(tamperedV3Output.versions.find(v => v.version === 3)!.contentMismatch).toBe(true)
      expect(() => service.outputPath(afterV1.id)).toThrow(/文件内容与已登记记录不一致/)
      await expect(manager.openOutputPreview(afterV1.id)).rejects.toThrow(/文件内容与已登记记录不一致/)
      fs.writeFileSync(v3FullPath, Buffer.from('OUTPUT-V3-FROM-V1-BYTES'))

      // 7. Relocating V2 even while tampered bytes occupy V2's old path must succeed onto a clean path without touching tampered file.
      service.relocateOutputVersion(v2.id, movedV2)
      const recoveredV2 = service.snapshot().outputs.find(o => o.id === afterV1.id)!.versions.find(v => v.version === 2)!
      expect(recoveredV2.exists).toBe(true)
      expect(recoveredV2.contentMismatch).toBe(false)
      expect(recoveredV2.path).not.toBe(v2.path)
      expect(fs.readFileSync(v2OriginalFullPath, 'utf8')).toBe('TAMPERED-V2-BYTES')
      const recoveredPreview = await manager.openOutputVersionPreview(v2.id)
      expect(fs.readFileSync(recoveredPreview, 'utf8')).toBe('OUTPUT-V2-BYTES')

      // A good source and cached digest cannot authorize a different copy.
      await service.checkEventOutputContents(fixture.eventId)
      const copyFile = fs.promises.copyFile
      const changedCopy = async (source: Parameters<typeof copyFile>[0], destination: Parameters<typeof copyFile>[1], mode?: number) => {
        await copyFile(source, destination, mode)
        await fs.promises.writeFile(destination, 'CONTENTS-CHANGED-DURING-COPY')
      }
      const copy = vi.spyOn(fs.promises, 'copyFile').mockImplementationOnce(changedCopy).mockImplementationOnce(changedCopy)
      const launchCount = opened.length
      try {
        await expect(manager.openOutputVersionPreview(v2.id)).rejects.toThrow(/文件内容与已登记记录不一致/)
        await expect(manager.startOutputEdit({ outputId: afterV1.id, versionId: v2.id })).rejects.toThrow(/文件内容与已登记记录不一致/)
        expect(copy).toHaveBeenCalledTimes(2)
      } finally {
        copy.mockRestore()
      }
      expect(opened).toHaveLength(launchCount)
      expect(service.listEditSessions()).toHaveLength(0)
      expect(fs.readFileSync(service.outputVersionPath(v2.id), 'utf8')).toBe('OUTPUT-V2-BYTES')
    } finally {
      manager.close()
    }
  })

  it('reads no output contents on snapshot, checks only the selected matter, and rechecks changed files', async () => {
    const fixture = makeFixture()
    service.createLibraryEvent({ projectId: fixture.projectId, templateIds: [fixture.templateId], name: '其他事项', date: '2026-12-10', owner: '张三' })
    const staged = path.join(root, '产出.docx')
    fs.writeFileSync(staged, 'ORIGINAL')
    const sha256 = await fileDigest(staged)
    for (const event of service.snapshot().projects[0].events) {
      const id = randomUUID()
      service.createEditSession({ id, projectId: fixture.projectId, eventId: event.id, itemId: event.items[0].id, sourceKind: 'template', sourceId: fixture.templateId, fileName: '产出.docx', draftPath: '产出.docx', editorId: 'system', initialSha256: '' })
      service.recordOutput(staged, { sessionId: id, itemId: event.items[0].id, projectId: fixture.projectId, outputId: randomUUID(), version: 1, sha256 })
    }

    const outputs = service.snapshot().outputs
    const output = outputs.find(record => record.eventId === fixture.eventId)!
    const fullPath = path.join(fixture.projectFolder, output.path)
    const read = vi.spyOn(fs, 'readFileSync')
    const stream = vi.spyOn(fs, 'createReadStream')
    try {
      expect(service.snapshot().outputs).toHaveLength(2)
      for (const record of outputs) expect(read).not.toHaveBeenCalledWith(path.join(fixture.projectFolder, record.path))
      expect(stream).not.toHaveBeenCalled()

      const checked = await service.checkEventOutputContents(fixture.eventId)
      expect(checked.map(record => record.id)).toEqual([output.id])
      expect(checked[0].contentMismatch).toBe(false)
      expect(stream.mock.calls.map(([file]) => file)).toEqual([fullPath])

      await service.checkEventOutputContents(fixture.eventId)
      expect(stream).toHaveBeenCalledTimes(1)

      fs.writeFileSync(fullPath, 'REPLACED-CONTENT')
      const canceled = service.checkEventOutputContents(fixture.eventId)
      await service.checkEventOutputContents(null)
      expect(await canceled).toEqual([])
      expect(service.snapshot().outputs.find(record => record.id === output.id)!.contentMismatch).toBe(false)

      const rechecked = await service.checkEventOutputContents(fixture.eventId)
      expect(rechecked[0].contentMismatch).toBe(true)
      expect(rechecked[0].versions[0].contentMismatch).toBe(true)
      expect(service.snapshot().outputs.find(record => record.id === output.id)!.contentMismatch).toBe(true)
      expect(stream.mock.calls.every(([file]) => file === fullPath)).toBe(true)
    } finally {
      stream.mockRestore()
      read.mockRestore()
    }
  })

  it('allows editing and committing from read-only sources and read-only drafts when not locked', async () => {
    const fixture = makeFixture()
    const originalTemplateHash = await fileDigest(fixture.templateAssetPath)
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector)
    const originalModes = new Map<string, number>()
    function makeReadOnly(file: string) {
      originalModes.set(file, fs.statSync(file).mode & 0o777)
      fs.chmodSync(file, 0o444)
    }
    try {
      // 1. Mark template original read-only (0o444).
      makeReadOnly(fixture.templateAssetPath)
      expect((fs.statSync(fixture.templateAssetPath).mode & 0o200) === 0).toBe(true)

      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const draft1Full = path.join(fixture.projectFolder, s1.draftPath)
      // Draft must be made writable while template original stays read-only & untouched.
      expect((fs.statSync(draft1Full).mode & 0o200) !== 0).toBe(true)
      expect((fs.statSync(fixture.templateAssetPath).mode & 0o200) === 0).toBe(true)
      expect(await fileDigest(fixture.templateAssetPath)).toBe(originalTemplateHash)

      const probeInitial = await manager.probe(s1.id)
      expect(probeInitial.locked).toBe(false)

      fs.writeFileSync(draft1Full, Buffer.from('EDITED-FROM-READONLY-TEMPLATE'))
      const probeModified = await manager.probe(s1.id)
      expect(probeModified.locked).toBe(false)
      expect(probeModified.modified).toBe(true)

      await manager.commit({ sessionId: s1.id, completePrepTask: true })
      const output1 = service.snapshot().outputs[0]
      expect(fs.readFileSync(service.outputPath(output1.id), 'utf8')).toBe('EDITED-FROM-READONLY-TEMPLATE')

      // 2. Even if an edited draft itself has read-only mode (0o444) with no lock file, probe() and commit() must succeed.
      const s2 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      const draft2Full = path.join(fixture.projectFolder, s2.draftPath)
      fs.writeFileSync(draft2Full, Buffer.from('EDITED-READONLY-DRAFT-BYTES'))
      makeReadOnly(draft2Full)

      const probeReadOnlyDraft = await manager.probe(s2.id)
      expect(probeReadOnlyDraft.locked).toBe(false)
      expect(probeReadOnlyDraft.modified).toBe(true)

      await manager.commit({ sessionId: s2.id, completePrepTask: true })
      expect(fs.existsSync(path.dirname(draft2Full))).toBe(false)
      const output2 = service.snapshot().outputs.find(o => o.id !== output1.id)!
      expect(fs.readFileSync(service.outputPath(output2.id), 'utf8')).toBe('EDITED-READONLY-DRAFT-BYTES')
      expect((fs.statSync(service.outputPath(output2.id)).mode & 0o200) !== 0).toBe(true)
    } finally {
      manager.close()
      for (const [file, mode] of originalModes) {
        if (fs.existsSync(file)) fs.chmodSync(file, mode)
      }
    }
  })

  it('persists custom output version labels across reopen, validates input, and preserves prior labels on new versions', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    let manager = new EditSessionManager(service, detector)
    try {
      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('CUSTOM-LABEL-V1'))
      await manager.commit({ sessionId: s1.id, completePrepTask: true })

      const output1 = service.snapshot().outputs[0]
      const v1 = output1.versions[0]
      expect(v1.label).toBe('')
      expect(formatOutputVersion(v1.version, v1.label)).toBe('Version 1')

      // Validation: reject newline, control char, overlong strings, and unknown version ID.
      expect(() => service.updateOutputVersionLabel({ versionId: v1.id, label: '含换行\n标签' })).toThrow(/版本标签/)
      expect(() => service.updateOutputVersionLabel({ versionId: v1.id, label: 'x'.repeat(41) })).toThrow()
      expect(() => service.updateOutputVersionLabel({ versionId: randomUUID(), label: '有效标签' })).toThrow()

      // Save custom label and verify persistence across closing & reopening service.
      service.updateOutputVersionLabel({ versionId: v1.id, label: '  客户初稿  ' })
      manager.close()
      service.close()
      service = new WorkPackService(dataDir, undefined, { projectRoot })
      manager = new EditSessionManager(service, detector)
      const reopenedOutput = service.snapshot().outputs.find(o => o.id === output1.id)!
      expect(reopenedOutput.versions[0].label).toBe('客户初稿')
      expect(formatOutputVersion(reopenedOutput.versions[0].version, reopenedOutput.versions[0].label)).toBe('客户初稿')

      // Saving Version 2 preserves Version 1's custom label.
      const s2 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('CUSTOM-LABEL-V2'))
      await manager.commit({ sessionId: s2.id, completePrepTask: true })

      const afterV2 = service.snapshot().outputs.find(o => o.id === output1.id)!
      expect(afterV2.versions.find(v => v.version === 1)!.label).toBe('客户初稿')

      // Clearing resets custom label back to empty / default Version N display.
      service.updateOutputVersionLabel({ versionId: v1.id, label: '   ' })
      const clearedV1 = service.snapshot().outputs.find(o => o.id === output1.id)!.versions.find(v => v.version === 1)!
      expect(clearedV1.label).toBe('')
      expect(formatOutputVersion(clearedV1.version, clearedV1.label)).toBe('Version 1')
    } finally {
      manager.close()
    }
  })

  it('resolves explicit template assetId when a template has multiple assets and rejects mismatched assetId', () => {
    const fixture = makeFixture()
    const secondAssetRelPath = path.join(fixture.templateId, '交付清单附件.docx')
    const secondAssetAbsPath = path.join(service.templateRoot, secondAssetRelPath)
    fs.writeFileSync(secondAssetAbsPath, Buffer.from('TEMPLATE-SECOND-ASSET'))
    const secondAssetId = randomUUID()
    service.db.prepare('INSERT INTO assets VALUES (?, ?, ?, ?)').run(
      secondAssetId,
      fixture.templateId,
      '交付清单附件.docx',
      secondAssetRelPath
    )

    const resolved = service.resolveTemplateEditTarget({ itemId: fixture.itemId, assetId: secondAssetId })
    expect(resolved.originalFileName).toBe('交付清单附件.docx')
    expect(resolved.sourceFile).toBe(secondAssetAbsPath)

    expect(() => service.resolveTemplateEditTarget({ itemId: fixture.itemId, assetId: randomUUID() })).toThrow('指定的模板文件')
  })

  async function createTwoVersions(manager: EditSessionManager) {
    const { itemId } = makeFixture()
    const first = await manager.startTemplateEdit({ itemId })
    fs.writeFileSync(first.draftFullPath, 'first')
    await manager.commit({ sessionId: first.id, targetName: 'agreement.docx' })
    const outputId = service.listOutputs()[0].id
    const original = service.outputPath(outputId)
    const next = await manager.startOutputEdit({ outputId })
    fs.writeFileSync(next.draftFullPath, 'second')
    await manager.commit({ sessionId: next.id })
    const [v1, v2] = service.listOutputs()[0].versions
    return { outputId, v1, v2, original, current: service.outputPath(outputId) }
  }

  it.each(['upgrade', 'unlink'])('protects an unassigned original after %s until the history is resolved', async scenario => {
    const manager = legacyManager(new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const { outputId, v1, original } = await createTwoVersions(manager)
      if (scenario === 'upgrade') {
        service.db.prepare('DELETE FROM output_versions WHERE id=?').run(v1.id)
      } else {
        service.db.prepare("UPDATE output_versions SET source='unverified_legacy' WHERE id=?").run(v1.id)
        service.resolveOutputVersion({ action: 'unlink', versionId: v1.id })
      }
      const attachmentId = v1.attachmentId!
      expect(service.outputVersionForAttachment(attachmentId)).toBeNull()
      expect(service.listOutputs()[0].pendingVersions).toEqual([1])
      await expect(manager.deleteAttachment(attachmentId)).rejects.toThrow(/确认.*历史版本/)
      expect(fs.readFileSync(original, 'utf8')).toBe('first')
      expect(service.db.prepare('SELECT id FROM attachments WHERE id=?').get(attachmentId)).toBeTruthy()
      expect(service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])

      if (scenario === 'upgrade') {
        service.resolveOutputVersion({ action: 'dismiss', outputId, version: 1 })
      } else {
        // A genuinely missing file still allows removal of the stale attachment record.
        fs.unlinkSync(original)
      }
      await manager.deleteAttachment(attachmentId)
      expect(fs.existsSync(original)).toBe(false)
      expect(service.db.prepare('SELECT id FROM attachments WHERE id=?').get(attachmentId)).toBeUndefined()
    } finally { manager.close() }
  })

  it.each(['current', 'last', 'historical'])('preserves external changes before deleting the %s output version', async scenario => {
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = scenario === 'historical' ? legacyManager(detector) : new EditSessionManager(service, detector)
    try {
      const { outputId, original, current, v1, v2 } = await createTwoVersions(manager)
      if (scenario === 'last') await manager.deleteOutputVersion({ outputId, versionId: v1.id })
      const file = scenario === 'historical' ? original : current
      const target = scenario === 'historical' ? v1 : v2
      const before = service.listOutputs()[0]
      // Simulate a stale drawer. No content check has been requested by the renderer.
      fs.writeFileSync(file, 'external work not in the archive')
      const remove = () => scenario === 'last'
        ? manager.deleteAttachment(target.attachmentId!)
        : manager.deleteOutputVersion({ outputId, versionId: target.id })
      await expect(remove()).rejects.toThrow(/不一致/)
      expect(fs.readFileSync(file, 'utf8')).toBe('external work not in the archive')
      expect(service.listOutputs()[0].versions).toEqual(before.versions)
      expect(service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
      fs.writeFileSync(file, scenario === 'historical' ? 'first' : 'second')
      await remove()
      if (scenario === 'last') expect(service.listOutputs()).toHaveLength(0)
      else expect(fs.readFileSync(current, 'utf8')).toBe(scenario === 'current' ? 'first' : 'second')
    } finally { manager.close() }
  })

  it('rolls back an externally changed output staged during deletion', async () => {
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const { outputId, current, v2 } = await createTwoVersions(manager)
      const rename = fs.renameSync
      const change = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        rename(from, to)
        if (String(from) === current && path.basename(String(to)).startsWith('.workpack-delete-')) {
          fs.writeFileSync(to, 'last external edit')
        }
      })
      try {
        await expect(manager.deleteOutputVersion({ outputId, versionId: v2.id })).rejects.toThrow(/变化|不一致/)
      } finally { change.mockRestore() }
      expect(fs.readFileSync(current, 'utf8')).toBe('last external edit')
      expect(service.listOutputs()[0].currentVersion).toBe(2)
      expect(service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
    } finally { manager.close() }
  })

  it('preserves a replaced staged output when cleanup resumes after restart', async () => {
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    let staged = ''
    try {
      const { outputId, current, v2 } = await createTwoVersions(manager)
      const unlink = fs.unlinkSync
      const lock = vi.spyOn(fs, 'unlinkSync').mockImplementation(file => {
        if (path.basename(String(file)).startsWith('.workpack-delete-')) {
          staged = String(file)
          throw Object.assign(new Error('locked'), { code: 'EBUSY' })
        }
        unlink(file)
      })
      try { await manager.deleteOutputVersion({ outputId, versionId: v2.id }) } finally { lock.mockRestore() }
      expect(fs.readFileSync(current, 'utf8')).toBe('first')
      expect(fs.readFileSync(staged, 'utf8')).toBe('second')
    } finally { manager.close() }
    const restart = () => {
      service.close()
      service = new WorkPackService(dataDir, undefined, { projectRoot })
    }
    fs.writeFileSync(staged, 'unsaved work')
    restart()
    expect(fs.readFileSync(staged, 'utf8')).toBe('unsaved work')
    expect(service.db.prepare('SELECT * FROM pending_operations').all()).toHaveLength(1)
    fs.writeFileSync(staged, 'second')
    restart()
    expect(fs.existsSync(staged)).toBe(false)
    expect(service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
  })

  it('recovers an interrupted same-name promotion without deleting an external edit', async () => {
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const { outputId, current, v2 } = await createTwoVersions(manager)
      // Leave the replacement and the rolled-back journal on disk as a crash would.
      service.db.exec("CREATE TEMP TRIGGER fail_promotion BEFORE UPDATE ON outputs BEGIN SELECT RAISE(ABORT, 'interrupted'); END")
      const unlink = fs.unlinkSync
      const lock = vi.spyOn(fs, 'unlinkSync').mockImplementation(file => {
        if (String(file) === current) throw Object.assign(new Error('locked'), { code: 'EBUSY' })
        unlink(file)
      })
      try {
        await expect(manager.deleteOutputVersion({ outputId, versionId: v2.id })).rejects.toThrow('interrupted')
      } finally { lock.mockRestore() }
      expect(fs.readFileSync(current, 'utf8')).toBe('first')
      const restart = () => {
        service.close()
        service = new WorkPackService(dataDir, undefined, { projectRoot })
      }
      fs.writeFileSync(current, 'external')
      restart()
      expect(fs.readFileSync(current, 'utf8')).toBe('external')
      expect(service.db.prepare('SELECT * FROM pending_operations').all()).toHaveLength(1)
      fs.writeFileSync(current, 'first')
      restart()
      expect(service.listOutputs()[0].currentVersion).toBe(2)
      expect(fs.readFileSync(current, 'utf8')).toBe('second')
      expect(fs.readdirSync(path.dirname(current))).toEqual([path.basename(current)])
      expect(service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
    } finally { manager.close() }
  })

  it.each([true, false])('blocks current deletion across unresolved gaps with earlier record = %s', async keepFirst => {
    const manager = legacyManager(new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const { outputId, current, v1, v2 } = await createTwoVersions(manager)
      service.db.prepare('UPDATE output_versions SET version=3 WHERE id=?').run(v2.id)
      service.db.prepare('UPDATE outputs SET current_version=3 WHERE id=?').run(outputId)
      if (!keepFirst) service.db.prepare('DELETE FROM output_versions WHERE id=?').run(v1.id)
      const gaps = keepFirst ? [2] : [1, 2]
      const remove = () => manager.deleteOutputVersion({ outputId, versionId: v2.id })
      await expect(remove()).rejects.toThrow(/待确认/)
      expect(service.listOutputs()[0]).toMatchObject({ currentVersion: 3, pendingVersions: gaps })
      expect(fs.readFileSync(current, 'utf8')).toBe('second')
      for (const version of gaps) service.resolveOutputVersion({ action: 'dismiss', outputId, version })
      await remove()
      if (keepFirst) expect(service.listOutputs()[0].currentVersion).toBe(1)
      else expect(service.listOutputs()).toEqual([])
    } finally { manager.close() }
  })

  it('restores the original current file if SQLite rejects promotion over the same path', async () => {
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const { outputId, current, original, v2 } = await createTwoVersions(manager)
      expect(current).toBe(original)
      const copy = vi.spyOn(service, 'copyFile').mockImplementationOnce(() => { throw new Error('copy failed') })
      try {
        await expect(manager.deleteOutputVersion({ outputId, versionId: v2.id })).rejects.toThrow('copy failed')
        expect(fs.readFileSync(current, 'utf8')).toBe('second')
        expect(service.listOutputs()[0].currentVersion).toBe(2)
      } finally { copy.mockRestore() }
      service.db.exec("CREATE TEMP TRIGGER fail_change BEFORE UPDATE ON outputs BEGIN SELECT RAISE(ABORT, 'disk full'); END")
      await expect(manager.deleteOutputVersion({ outputId, versionId: v2.id })).rejects.toThrow('disk full')
      expect(fs.readFileSync(current, 'utf8')).toBe('second')
      expect(service.listOutputs()[0].currentVersion).toBe(2)
      expect(service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
      expect(fs.readdirSync(path.dirname(current))).toEqual([path.basename(current)])
    } finally { manager.close() }
  })

  it('retains the current version until the legacy predecessor matches its recorded digest', async () => {
    const manager = legacyManager(new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const { outputId, original, current, v2 } = await createTwoVersions(manager)
      const removeCurrent = () => manager.deleteOutputVersion({ outputId, versionId: v2.id })
      fs.unlinkSync(original)
      await expect(removeCurrent()).rejects.toThrow(/重新定位/)
      fs.writeFileSync(original, 'unrelated')
      await expect(removeCurrent()).rejects.toThrow(/不一致/)
      expect(fs.readFileSync(current, 'utf8')).toBe('second')
      expect(service.listOutputs()[0].currentVersion).toBe(2)
      fs.writeFileSync(original, 'first')
      await removeCurrent()
      expect(service.outputPath(outputId)).toBe(original)
      expect(fs.existsSync(current)).toBe(false)
    } finally { manager.close() }
  })

  it('protects unverified versions from deletion and promotion, including through attachment actions', async () => {
    const manager = legacyManager(new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const { outputId, v1, v2, original, current } = await createTwoVersions(manager)
      service.db.prepare("UPDATE output_versions SET source='unverified_legacy' WHERE id=?").run(v1.id)
      await expect(manager.deleteOutputVersion({ outputId, versionId: v1.id })).rejects.toThrow(/核对/)
      await expect(manager.deleteAttachment(v1.attachmentId!)).rejects.toThrow(/核对/)
      await expect(manager.deleteOutputVersion({ outputId, versionId: v2.id })).rejects.toThrow(/核对/)
      expect(fs.readFileSync(original, 'utf8')).toBe('first')
      expect(fs.readFileSync(current, 'utf8')).toBe('second')
      expect(service.listOutputs()[0].currentVersion).toBe(2)
    } finally { manager.close() }
  })

  it.each(['version', 'attachment'])('keeps historical paths reserved during %s relocation', async route => {
    const manager = legacyManager(new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const { v1, v2, original, current } = await createTwoVersions(manager)
      service.db.prepare('DELETE FROM attachments WHERE id=?').run(v1.attachmentId)
      fs.unlinkSync(original)
      const backup = path.join(root, path.basename(original))
      fs.renameSync(current, backup)
      if (route === 'version') service.relocateOutputVersion(v2.id, backup)
      else service.relocateAttachment(v2.attachmentId!, backup)
      const [first, second] = service.listOutputs()[0].versions
      expect(first.path).not.toBe(second.path)
      expect(fs.existsSync(original)).toBe(false)
      expect(fs.readFileSync(service.outputPath(v2.outputId), 'utf8')).toBe('second')
    } finally { manager.close() }
  })

  it('requires explicit draft discard before deleting a single-version output via its attachment', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector)
    try {
      expect(service.snapshot().projects[0].events[0].items[0].attachments).toEqual([])

      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('SINGLE-OUTPUT-V1'))
      await manager.commit({ sessionId: s1.id, completePrepTask: true })

      const output = service.snapshot().outputs[0]
      expect(output.fileName).toBe('合同模板.docx')
      const v1DiskPath = path.join(fixture.projectFolder, output.path)
      expect(fs.existsSync(v1DiskPath)).toBe(true)

      const s2 = await manager.startOutputEdit({ outputId: output.id })
      const s2DraftPath = path.join(fixture.projectFolder, s2.draftPath)
      expect(fs.existsSync(s2DraftPath)).toBe(true)

      await expect(manager.deleteAttachment(output.attachmentId!)).rejects.toThrow(/草稿/)
      expect(fs.existsSync(v1DiskPath)).toBe(true)
      expect(fs.existsSync(s2DraftPath)).toBe(true)
      await manager.discard(s2.id)
      await manager.deleteAttachment(output.attachmentId!)

      expect(fs.existsSync(v1DiskPath)).toBe(false)
      expect(fs.existsSync(s2DraftPath)).toBe(false)
      const after = service.snapshot()
      expect(after.outputs).toEqual([])
      expect(after.editSessions).toEqual([])
      expect(after.projects[0].events[0].items[0].attachments).toEqual([])
      expect(after.projects[0].events[0].items[0].tasks[0].done).toBe(false)
      expect(service.db.prepare('SELECT * FROM output_versions WHERE output_id=?').all(output.id)).toEqual([])
    } finally {
      manager.close()
    }
  })

  it('deletes archived historical versions without false pending gaps, then removes the output when deleting its last version', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector)
    try {
      expect(service.snapshot().projects[0].events[0].items[0].attachments).toEqual([])

      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('HISTORY-V1'))
      await manager.commit({ sessionId: s1.id, completePrepTask: true })
      const outputId = service.snapshot().outputs[0].id

      const s2 = await manager.startOutputEdit({ outputId })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('HISTORY-V2'))
      await manager.commit({ sessionId: s2.id, completePrepTask: true })

      const afterV2 = service.snapshot().outputs[0]
      const v1 = afterV2.versions.find(v => v.version === 1)!
      const v2 = afterV2.versions.find(v => v.version === 2)!
      const v2DiskPath = path.join(fixture.projectFolder, afterV2.path)
      expect(v1.archived).toBe(true)

      await manager.deleteOutputVersion({ outputId, versionId: v1.id })

      const afterDeleteV1 = service.snapshot().outputs[0]
      expect(afterDeleteV1.currentVersion).toBe(2)
      expect(afterDeleteV1.pendingVersions).toEqual([])
      expect(service.itemHasPendingOutputHistory(fixture.itemId)).toBe(false)
      expect(afterDeleteV1.versions.find(v => v.id === v1.id)!.status).toBe('deleted')
      expect(fs.existsSync(v2DiskPath)).toBe(true)

      await manager.deleteOutputVersion({ outputId, versionId: v2.id })
      expect(fs.existsSync(v2DiskPath)).toBe(false)
      expect(service.snapshot().outputs).toEqual([])
      expect(service.snapshot().projects[0].events[0].items[0].tasks[0].done).toBe(false)
      expect(service.db.prepare('SELECT * FROM output_versions WHERE output_id=?').all(outputId)).toEqual([])
    } finally {
      manager.close()
    }
  })

  it('promotes the previous Git-archived version to disk when deleting current version and advances future saves to Version 3', async () => {
    const fixture = makeFixture()
    const detector = new EditorDetector({ openWithSystem: async () => {} })
    const manager = new EditSessionManager(service, detector)
    try {
      expect(service.snapshot().projects[0].events[0].items[0].attachments).toEqual([])

      const s1 = await manager.startTemplateEdit({ itemId: fixture.itemId })
      fs.writeFileSync(path.join(fixture.projectFolder, s1.draftPath), Buffer.from('PROMOTE-V1-BODY'))
      await manager.commit({ sessionId: s1.id, completePrepTask: true })
      const outputId = service.snapshot().outputs[0].id

      const s2 = await manager.startOutputEdit({ outputId })
      fs.writeFileSync(path.join(fixture.projectFolder, s2.draftPath), Buffer.from('PROMOTE-V2-BODY'))
      await manager.commit({ sessionId: s2.id, targetName: '合同模板_V2.docx', completePrepTask: true })

      const afterV2 = service.snapshot().outputs[0]
      const v2 = afterV2.versions.find(v => v.version === 2)!
      const v2DiskPath = path.join(fixture.projectFolder, afterV2.path)
      expect(path.basename(v2DiskPath)).toBe('合同模板_V2.docx')

      const s3Open = await manager.startOutputEdit({ outputId, versionId: afterV2.versions.find(v => v.version === 1)!.id })
      fs.writeFileSync(s3Open.draftFullPath, 'UNPUBLISHED-V1-EDIT')
      await expect(manager.deleteOutputVersion({ outputId, versionId: v2.id })).rejects.toThrow(/草稿/)
      expect(fs.readFileSync(s3Open.draftFullPath, 'utf8')).toBe('UNPUBLISHED-V1-EDIT')
      expect(service.getEditSession(s3Open.id).outputId).toBe(outputId)
      expect(fs.readFileSync(v2DiskPath, 'utf8')).toBe('PROMOTE-V2-BODY')
      await manager.discard(s3Open.id)
      await manager.deleteOutputVersion({ outputId, versionId: v2.id })

      expect(fs.existsSync(v2DiskPath)).toBe(false)
      expect(service.listEditSessions()).toEqual([])
      expect(fs.existsSync(path.join(fixture.projectFolder, s3Open.draftPath))).toBe(false)

      const afterPromote = service.snapshot().outputs[0]
      expect(afterPromote.currentVersion).toBe(1)
      expect(afterPromote.pendingVersions).toEqual([])
      expect(afterPromote.versions.find(v => v.version === 2)!.status).toBe('deleted')
      const promotedV1 = afterPromote.versions.find(v => v.version === 1)!
      expect(promotedV1.status).toBe('confirmed')
      expect(promotedV1.attachmentId).toBeTruthy()
      expect(afterPromote.attachmentId).toBe(promotedV1.attachmentId)
      const restoredV1DiskPath = path.join(fixture.projectFolder, afterPromote.path)
      expect(fs.existsSync(restoredV1DiskPath)).toBe(true)
      expect(fs.readFileSync(restoredV1DiskPath, 'utf8')).toBe('PROMOTE-V1-BODY')

      // Editing after deletion must advance to Version 3 without colliding on tombstoned Version 2.
      const sNext = await manager.startOutputEdit({ outputId })
      fs.writeFileSync(path.join(fixture.projectFolder, sNext.draftPath), Buffer.from('PROMOTE-V3-BODY'))
      await manager.commit({ sessionId: sNext.id, completePrepTask: true })

      const afterV3 = service.snapshot().outputs[0]
      expect(afterV3.currentVersion).toBe(3)
      expect(afterV3.pendingVersions).toEqual([])
      expect(afterV3.versions.find(v => v.version === 1)!.archived).toBe(true)
      expect(afterV3.versions.find(v => v.version === 2)!.status).toBe('deleted')
      expect(afterV3.versions.find(v => v.version === 3)!.status).toBe('confirmed')
      expect(fs.readFileSync(path.join(fixture.projectFolder, afterV3.path), 'utf8')).toBe('PROMOTE-V3-BODY')
    } finally {
      manager.close()
    }
  })
})
