import type { WorkspaceBackupProgress } from '../src/shared/model'
import Database from 'better-sqlite3'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditSessionManager } from '../src/main/edit-session'
import { EditorDetector } from '../src/main/editor-detector'
import { developmentGit, OutputHistory } from '../src/main/output-history'
import { sha256File } from '../src/main/git-output-store'
import { currentSchemaVersion, libraryDatabaseFile, WorkPackService } from '../src/main/service'
import { StorageManager } from '../src/main/storage'
import { backupDatabaseName, backupIndexName, collectSources, createWorkspaceBackup } from '../src/main/workspace-backup'
import { readBackupIndex, restoreWorkspaceBackup } from '../src/main/workspace-restore'

let root: string, data: string, projectRoot: string, destination: string
let live: WorkPackService
const git = developmentGit()
function manager(service: WorkPackService) {
  return new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-restore-'))
  data = path.join(root, 'data')
  projectRoot = path.join(root, '源项目')
  destination = path.join(root, '恢复位置')
  fs.mkdirSync(projectRoot)
  fs.mkdirSync(destination)
  live = new WorkPackService(data, undefined, { projectRoot })
})
afterEach(async () => {
  if (live.db.open) live.close()
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 3 })
})

function fixture() {
  const source = path.join(root, '交付.docx')
  fs.writeFileSync(source, 'template')
  live.saveLibraryFile({ name: '交付合同', purpose: '合同' })
  const templateId = live.snapshot().templates[0].id
  live.importLibraryFile(templateId, [source])
  const projectId = live.saveProject({ name: '本地项目', owner: '经办人', customer: '培训中心', contact: '', note: '' })
  live.createLibraryEvent({ projectId, name: '验收事项', templateIds: [templateId], date: '2026-12-19', deadline: '2026-12-21' })
  const project = live.snapshot().projects[0]
  const item = project.events[0].items[0]
  return { projectId, project, itemId: item.id, source, templateId }
}

describe('isolated workspace recovery', { timeout: 60_000 }, () => {
  it('preserves explicit customer details independently of project contacts and rejects malformed backups', async () => {
    const { projectId } = fixture()
    live.setProjectArchived({ projectId, archived: true })
    const profile = { name: '培训中心', contact: '李老师', note: '上午联系' }
    live.saveCustomer({ ...profile, previousName: profile.name })
    live.saveCustomer({ name: '新客户', contact: '', note: '' })
    const backup = await createWorkspaceBackup(live, git, root)
    const paths = await restoreWorkspaceBackup(live, git, backup.folder, destination)
    const copy = new WorkPackService(paths.workspace, undefined, { projectRoot: paths.project, templateRoot: paths.template })
    try {
      expect(copy.snapshot().customers).toEqual([profile, { name: '新客户', contact: '', note: '' }])
      expect(copy.snapshot().projects[0]).toMatchObject({ customer: profile.name, contact: '', archivedAt: expect.any(String) })
      copy.deleteCustomer('新客户')
      expect(live.snapshot().customers).toHaveLength(2)
    } finally { copy.close() }
    live.db.prepare('UPDATE customers SET name=? WHERE name=?').run(' 坏名称', profile.name)
    const malformed = await createWorkspaceBackup(live, git, root)
    await expect(restoreWorkspaceBackup(live, git, malformed.folder, destination)).rejects.toThrow('客户档案无效')
  })

  it('keeps archived projects and their files available after restart and backup restore', async () => {
    const { projectId, itemId, source, project } = fixture()
    live.importAttachments(itemId, [source])
    const original = live.snapshot().projects[0]
    live.setProjectArchived({ projectId, archived: true })
    const archivedAt = live.snapshot().projects[0].archivedAt
    expect(archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    live.setProjectArchived({ projectId, archived: true })
    const backup = await createWorkspaceBackup(live, git, root)
    live.close()
    live = new WorkPackService(data, undefined, { projectRoot })
    expect(live.snapshot().projects).toEqual([{ ...original, archivedAt }])
    const paths = await restoreWorkspaceBackup(live, git, backup.folder, destination)
    const copy = new WorkPackService(paths.workspace, undefined, { projectRoot: paths.project, templateRoot: paths.template })
    try {
      const saved = copy.snapshot().projects[0]
      expect(saved).toMatchObject({ archivedAt, id: projectId, events: original.events })
      expect(saved.folder).not.toBe(project.folder)
      copy.setProjectArchived({ projectId, archived: false })
      expect(copy.snapshot().projects).toEqual([{ ...saved, archivedAt: undefined }])
      expect(live.snapshot().projects[0].archivedAt).toBe(archivedAt)
    } finally { copy.close() }
  })

  it('rejects invalid archive timestamps before activating a restored workspace', async () => {
    const { projectId } = fixture()
    live.db.prepare('INSERT INTO project_archives VALUES (?, ?)').run(projectId, 'bad date')
    const backup = await createWorkspaceBackup(live, git, root)
    await expect(restoreWorkspaceBackup(live, git, backup.folder, destination)).rejects.toThrow('项目归档时间无效')
    expect(fs.readdirSync(destination)).toEqual([])
  })

  it('accepts both supported schema bounds and rejects manifests outside them', async () => {
    const { folder } = await createWorkspaceBackup(live, git, root)
    const index = await readBackupIndex(folder)
    expect(index.schema).toBe(currentSchemaVersion)
    const writeSchema = (schema: number) => fs.writeFileSync(path.join(folder, backupIndexName), JSON.stringify({ ...index, schema }))
    writeSchema(8)
    await expect(readBackupIndex(folder)).resolves.toMatchObject({ schema: 8 })
    for (const schema of [7, currentSchemaVersion + 1]) {
      writeSchema(schema)
      await expect(readBackupIndex(folder)).rejects.toThrow('备份数据库版本不匹配')
    }
  })

  it('verifies the selected source at save and keeps its number after removal and backup', async () => {
    const { itemId, source } = fixture()
    const original = manager(live)
    try {
      const details = { note: '核对客户名称\n补交清单', operator: '陈工' }
      await original.history.importFile(itemId, null, source, { tasks: [], details })
      const output = live.listOutputs()[0]
      const first = output.versions[0]
      fs.writeFileSync(source, 'reviewed')
      await original.history.importFile(itemId, output.id, source)
      live.db.exec(`CREATE TEMP TRIGGER change_source BEFORE INSERT ON output_versions
        BEGIN UPDATE output_versions SET source='unverified_legacy' WHERE version=1; END`)
      await expect(original.history.restore(first.id)).rejects.toThrow('恢复来源已变化')
      live.db.exec('DROP TRIGGER change_source')
      expect(live.listOutputs()[0].currentVersion).toBe(2)
      expect(live.db.prepare('SELECT * FROM output_restore_sources').all()).toEqual([])
      expect(fs.readFileSync(live.outputPath(output.id), 'utf8')).toBe('reviewed')
      await original.history.restore(first.id)
      const restored = live.listOutputs()[0].versions[2]
      expect(restored.restoredFrom).toBe(1)
      const valid = await createWorkspaceBackup(live, git, root)
      const locations = await restoreWorkspaceBackup(live, git, valid.folder, destination)
      const openCopy = (paths: typeof locations) => new WorkPackService(paths.workspace, undefined, {
        projectRoot: paths.project, templateRoot: paths.template, databaseMustExist: true
      })
      const copy = openCopy(locations)
      try {
        expect(copy.snapshot().outputs[0].versions[2]).toMatchObject({ id: restored.id, restoredFrom: 1 })
        expect(copy.listOutputs()[0].versions.map(v => v.details)).toEqual([details, undefined, undefined])
        expect(copy.db.prepare('SELECT source_id FROM output_restore_sources').get()).toEqual({ source_id: first.id })
      } finally { copy.close() }
      // Tampered metadata fails validation even if every file has the expected checksum.
      live.db.prepare('UPDATE output_version_details SET operator_name=?').run('错\n行')
      const invalidOperator = await createWorkspaceBackup(live, git, root)
      await expect(restoreWorkspaceBackup(live, git, invalidOperator.folder, destination)).rejects.toThrow('版本说明或操作人无效')
      live.db.prepare('UPDATE output_version_details SET operator_name=?').run(details.operator)
      live.db.prepare('UPDATE output_restore_sources SET source_number=2').run()
      const invalid = await createWorkspaceBackup(live, git, root)
      await expect(restoreWorkspaceBackup(live, git, invalid.folder, destination)).rejects.toThrow('恢复来源不一致')
      live.db.prepare('UPDATE output_restore_sources SET source_number=1').run()
      await original.history.deleteVersion({ outputId: output.id, versionId: first.id })
      expect(live.listOutputs()[0].versions.find(v => v.id === restored.id)?.restoredFrom).toBe(1)
      live.db.prepare('DELETE FROM output_versions WHERE id=?').run(first.id)
      expect(live.db.prepare('SELECT source_id FROM output_restore_sources').get()).toEqual({ source_id: null })
      expect(live.db.prepare('SELECT * FROM output_version_details').all()).toHaveLength(0)
      const removed = await createWorkspaceBackup(live, git, root)
      const detached = openCopy(await restoreWorkspaceBackup(live, git, removed.folder, destination))
      try {
        expect(detached.listOutputs()[0].versions.find(v => v.id === restored.id)?.restoredFrom).toBe(1)
      } finally { detached.close() }
    } finally { original.close() }
  })

  it('detaches a changed legacy source after reconciliation and restores the independent copy from backup', async () => {
    const { itemId, source, project } = fixture()
    const original = manager(live)
    const outputId = randomUUID()
    const addLegacy = async (version: number) => live.recordOutput(source, {
      itemId, projectId: project.id, outputId, version, imported: true, sha256: await sha256File(source)
    })
    try {
      await addLegacy(1)
      const oldDatabase = path.join(root, 'original.sqlite')
      live.backupDatabase(oldDatabase)
      fs.writeFileSync(source, 'reviewed')
      await addLegacy(2)
      const first = live.listOutputs()[0].versions[0]
      live.db.prepare("UPDATE output_versions SET source='user_confirmed' WHERE id=?").run(first.id)
      await original.history.restore(first.id)
      const link = () => live.db.prepare('SELECT source_id, source_number FROM output_restore_sources').get()
      live.db.prepare('UPDATE output_versions SET sha256=sha256 WHERE id=?').run(first.id)
      expect(link()).toEqual({ source_id: first.id, source_number: 1 })
      fs.writeFileSync(path.join(project.folder, first.path), 'external edit')
      const report = live.reconcileOutputHistoryFromBackup(oldDatabase)
      expect(report.mismatched).toBe(1)
      expect(live.listOutputs()[0].versions[0].status).toBe('unverified')
      expect(link()).toEqual({ source_id: null, source_number: 1 })
      const backup = await createWorkspaceBackup(live, git, root)
      const restored = await restoreWorkspaceBackup(live, git, backup.folder, destination)
      const copy = new WorkPackService(restored.workspace, undefined, {
        projectRoot: restored.project, templateRoot: restored.template, databaseMustExist: true
      })
      try {
        expect(copy.listOutputs()[0].versions[2]).toMatchObject({ version: 3, restoredFrom: 1, sha256: first.sha256 })
        expect(fs.readFileSync(copy.outputPath(outputId), 'utf8')).toBe('template')
      } finally { copy.close() }
    } finally { original.close() }
  })

  it('receives cancellation during a large template-only scan before copying starts', async () => {
    const source = path.join(root, '模板.docx')
    fs.writeFileSync(source, 'template')
    for (let i = 0; i < 130; i++) live.saveLibraryFile({ name: `模板${i}`, purpose: '' })
    for (const template of live.snapshot().templates) live.importLibraryFile(template.id, [source])
    const controller = new AbortController()
    // Without projects the scan has no asynchronous directory reads to yield on.
    setImmediate(() => controller.abort(new Error('已取消备份。')))
    await expect(collectSources(live, [], () => controller.signal.throwIfAborted())).rejects.toThrow('已取消备份。')
  })

  it('honours cancellation during the final draft scan without publishing another backup', async () => {
    const { project } = fixture()
    const relative = path.join('.workpack', 'editing', randomUUID(), '稿件.docx')
    const draft = path.join(project.folder, relative)
    fs.mkdirSync(path.dirname(draft), { recursive: true })
    fs.writeFileSync(draft, 'original')
    const previous = await createWorkspaceBackup(live, git, destination)
    fs.writeFileSync(draft, 'latest')
    const controller = new AbortController()
    const check = () => controller.signal.throwIfAborted()
    const history = new OutputHistory(live, git)
    await expect(history.backupWorkspace(destination, progress => {
      check()
      if (progress.phase === 'check' && progress.total && progress.done === progress.total) {
        // Simulate IPC delivery after the last progress notification returns,
        // while the project folders are being read again asynchronously.
        queueMicrotask(() => controller.abort(new Error('已取消备份。')))
      }
    }, check)).rejects.toThrow('已取消备份。')
    expect(controller.signal.aborted).toBe(true)
    expect(fs.readdirSync(destination)).toEqual([path.basename(previous.folder)])
    expect(fs.readFileSync(path.join(previous.folder, 'projects', project.id, relative), 'utf8')).toBe('original')
    expect(fs.readFileSync(draft, 'utf8')).toBe('latest')
  })

  it.each(['last file', 'final progress'])('rejects a draft added during verification and restores both drafts on retry: %s', async when => {
    const { project } = fixture()
    const relative = path.join('.workpack', 'editing', randomUUID())
    const drafts = path.join(project.folder, relative)
    fs.mkdirSync(drafts, { recursive: true })
    fs.writeFileSync(path.join(drafts, '原稿.docx'), 'original')
    const previous = await createWorkspaceBackup(live, git, destination)
    await expect(createWorkspaceBackup(live, git, destination, progress => {
      if (progress.phase === 'check' && progress.total && progress.done === progress.total - (when === 'last file' ? 1 : 0)) {
        fs.writeFileSync(path.join(drafts, '另存稿.docx'), 'latest')
      }
    })).rejects.toThrow('备份期间文件有变化')
    expect(fs.readdirSync(destination)).toEqual([path.basename(previous.folder)])
    expect(fs.readFileSync(path.join(previous.folder, 'projects', project.id, relative, '原稿.docx'), 'utf8')).toBe('original')
    expect(fs.readFileSync(path.join(drafts, '另存稿.docx'), 'utf8')).toBe('latest')

    const retry = await createWorkspaceBackup(live, git, destination)
    const restored = await restoreWorkspaceBackup(live, git, retry.folder, destination)
    const copies = path.join(restored.project, project.name, relative)
    expect(fs.readFileSync(path.join(copies, '原稿.docx'), 'utf8')).toBe('original')
    expect(fs.readFileSync(path.join(copies, '另存稿.docx'), 'utf8')).toBe('latest')
  })

  it('rejects changed current output in backup and in an older self-consistent manifest', async () => {
    const { itemId, source, project } = fixture()
    const original = manager(live)
    try {
      await original.history.importFile(itemId, null, source)
      const output = live.listOutputs()[0]
      const current = path.join(project.folder, output.path)
      const backup = await createWorkspaceBackup(live, git, root)
      const index = await readBackupIndex(backup.folder)
      const manifest = path.join(backup.folder, backupIndexName)
      const before = fs.readFileSync(current)
      fs.writeFileSync(current, 'external change')
      await expect(createWorkspaceBackup(live, git, destination)).rejects.toThrow('Version 1')
      expect(fs.readdirSync(destination)).toEqual([])
      expect(fs.readFileSync(current, 'utf8')).toBe('external change')
      expect(fs.readFileSync(path.join(backup.folder, 'projects', project.id, output.path))).toEqual(before)

      // Older backups could contain changed physical bytes with a matching manifest.
      const key = `projects/${project.id}/${output.path.replaceAll('\\', '/')}`
      const backedFile = path.join(backup.folder, key)
      fs.writeFileSync(backedFile, 'external change')
      const entry = index.files.find(row => row.path === key)!
      entry.bytes = fs.statSync(backedFile).size
      entry.sha256 = await sha256File(backedFile)
      fs.writeFileSync(manifest, JSON.stringify(index))
      await expect(restoreWorkspaceBackup(live, git, backup.folder, destination)).rejects.toThrow('Version 1')
      expect(fs.readdirSync(destination)).toEqual([])
      expect(fs.readFileSync(backedFile, 'utf8')).toBe('external change')
    } finally { original.close() }
  })

  it('checks physical historical files and removed outputs, including conflicting records at one path', async () => {
    const { itemId, source, project } = fixture()
    const original = manager(live)
    try {
      await original.history.importFile(itemId, null, source)
      const output = live.listOutputs()[0]
      fs.writeFileSync(source, 'second version')
      await original.history.importFile(itemId, output.id, source)
      const first = live.listOutputs()[0].versions.find(v => v.version === 1)!
      const current = live.listOutputs()[0]
      const historical = path.join(project.folder, '历史副本.docx')
      fs.writeFileSync(historical, 'template')
      live.db.prepare('UPDATE output_versions SET path=? WHERE id=?').run(path.relative(project.folder, historical), first.id)
      const backup = await createWorkspaceBackup(live, git, root)
      const restored = await restoreWorkspaceBackup(live, git, backup.folder, destination)
      const restoredProject = path.join(restored.project, project.name)
      expect(fs.readFileSync(path.join(restoredProject, '历史副本.docx'), 'utf8')).toBe('template')
      fs.writeFileSync(historical, 'changed history')
      await original.history.removeRecord({ kind: 'output', targetId: output.id, expectedVersionId: live.currentOutputVersion(output.id).id })
      await expect(createWorkspaceBackup(live, git, destination)).rejects.toThrow('Version 1')
      expect(fs.readFileSync(historical, 'utf8')).toBe('changed history')
      // Two confirmed versions cannot both match the same physical file.
      live.db.prepare('UPDATE output_versions SET path=? WHERE id=?').run(current.path, first.id)
      await expect(createWorkspaceBackup(live, git, destination)).rejects.toThrow('Version 1')
      expect(fs.readdirSync(destination)).toEqual([path.basename(restored.workspace)])
    } finally { original.close() }
  })

  it('keeps ordinary attachments and unverified legacy files outside output digest checks', async () => {
    const { itemId, source, project } = fixture()
    const original = manager(live)
    try {
      live.importAttachments(itemId, [source])
      await original.history.importFile(itemId, null, source)
      const output = live.listOutputs()[0]
      const version = output.versions[0]
      const attachment = live.snapshot().projects[0].events[0].items[0].attachments.find(a => a.id !== output.attachmentId)!
      fs.writeFileSync(path.join(project.folder, attachment.path), 'ordinary attachment changed')
      live.db.prepare("UPDATE output_versions SET source='unverified_legacy', sha256='', git_commit=NULL WHERE id=?").run(version.id)
      live.db.prepare("UPDATE outputs SET sha256='' WHERE id=?").run(output.id)
      fs.writeFileSync(path.join(project.folder, output.path), 'legacy content')
      const backup = await createWorkspaceBackup(live, git, root)
      const restored = await restoreWorkspaceBackup(live, git, backup.folder, destination)
      expect(fs.existsSync(restored.workspace)).toBe(true)
    } finally { original.close() }
  })

  it('rejects Windows device names for new uploads and drafts while preserving the existing draft', async () => {
    const { itemId } = fixture()
    for (const name of ['COM¹.docx', 'lpt².extra.docx', 'Com³.docx', 'CONIN$.docx', 'conout$.docx', 'NuL .docx']) {
      expect(() => live.outputImportTarget(itemId, null, path.join(root, name))).toThrow('Windows 保留')
    }
    expect(live.outputImportTarget(itemId, null, path.join(root, 'COM¹签收.docx'))).toBeTruthy()
    const editor = manager(live)
    try {
      await expect(editor.startTemplateEdit({ itemId, fileName: 'LPT³' })).rejects.toThrow('Windows 保留')
      const draft = await editor.startTemplateEdit({ itemId, fileName: '可用名称' })
      fs.writeFileSync(draft.draftFullPath, '保留编辑内容')
      await expect(editor.commit({ sessionId: draft.id, targetName: 'COM².docx' })).rejects.toThrow('Windows 保留')
      expect(fs.readFileSync(draft.draftFullPath, 'utf8')).toBe('保留编辑内容')
      expect(live.listOutputs()).toEqual([])
      await editor.commit({ sessionId: draft.id, targetName: '合规名称.docx' })
      expect(fs.readFileSync(live.outputPath(live.listOutputs()[0].id), 'utf8')).toBe('保留编辑内容')
    } finally { editor.close() }
  })

  it('allows metadata edits and renaming a legacy project with a reserved display name', () => {
    const { projectId, project } = fixture()
    const input = { name: 'LPT¹', owner: '甲', customer: '客户', contact: '乙', note: '' }
    expect(() => live.saveProject(input)).toThrow('Windows 保留')
    expect(() => live.saveProject({ id: projectId, ...input })).toThrow('Windows 保留')
    live.db.prepare('UPDATE projects SET name=? WHERE id=?').run(input.name, projectId)
    live.saveProject({ id: projectId, ...input })
    expect(live.snapshot().projects[0]).toMatchObject({ folder: project.folder, contact: '乙' })
    live.saveProject({ id: projectId, ...input, name: '新名称' })
    expect(path.basename(live.projectPath(projectId))).toBe('新名称')
  })

  it('rejects reserved imports before they block backup and still checks legacy records', async () => {
    const { project, itemId, source, templateId } = fixture()
    const reserved = path.join(root, '.git')
    fs.writeFileSync(reserved, 'ordinary data')
    live.removeTemplateAsset(live.listTemplates()[0].assets[0].id)
    expect(() => live.importLibraryFile(templateId, [reserved])).toThrow('备份')
    expect(() => live.importAttachments(itemId, [source, reserved])).toThrow('备份')
    expect(live.snapshot().projects[0].events[0].items[0].attachments).toEqual([])
    await expect(createWorkspaceBackup(live, git, root)).resolves.toMatchObject({ projects: 1 })

    // Recreate a record from a release that allowed this attachment name.
    live.importAttachments(itemId, [source])
    const attachment = live.snapshot().projects[0].events[0].items[0].attachments[0]
    const legacy = path.join(path.dirname(attachment.path), '.git')
    fs.renameSync(path.join(project.folder, attachment.path), path.join(project.folder, legacy))
    live.db.prepare('UPDATE attachments SET path=?, name=? WHERE id=?').run(legacy, '.git', attachment.id)
    await expect(createWorkspaceBackup(live, git, destination)).rejects.toThrow('不安全的文件路径')
    expect(fs.readdirSync(destination)).toHaveLength(0)
    expect(fs.readFileSync(reserved, 'utf8')).toBe('ordinary data')
    live.relocateAttachment(attachment.id, source)
    expect(fs.readFileSync(live.attachmentPath(attachment.id), 'utf8')).toBe('template')
    await expect(createWorkspaceBackup(live, git, destination)).resolves.toMatchObject({ projects: 1 })
  })

  it('rejects unsafe or changed backups and never replaces an existing workspace or file', async () => {
    const { project, templateId } = fixture()
    const backup = await createWorkspaceBackup(live, git, root)
    const manifest = path.join(backup.folder, backupIndexName)
    const index = await readBackupIndex(backup.folder)
    const save = (files: typeof index.files) => fs.writeFileSync(manifest, JSON.stringify({ ...index, files }))
    const restore = () => restoreWorkspaceBackup(live, git, backup.folder, destination)
    const unchanged = path.join(destination, '用户文件')
    fs.writeFileSync(unchanged, 'original')
    for (const folder of [data, project.folder, live.templateRoot, backup.folder]) {
      await expect(restoreWorkspaceBackup(live, git, backup.folder, folder)).rejects.toThrow('之外')
    }
    for (const file of ['../逃逸', 'templates/C:drive', 'templates/NUL', 'templates/../../外部', 'templates/key\\other', '/absolute']) {
      save([...index.files, { ...index.files[0], path: file }])
      await expect(restore()).rejects.toThrow()
    }
    save([...index.files, { ...index.files[0], path: index.files[0].path.toUpperCase() }])
    await expect(restore()).rejects.toThrow('重名')
    save(index.files.filter(file => !file.path.startsWith('templates/')))
    await expect(restore()).rejects.toThrow('登记文件')
    save(index.files.map(file => file.path.includes('templates/') ? { ...file, sha256: '0'.repeat(64) } : file))
    await expect(restore()).rejects.toThrow('校验失败')
    save(index.files)
    await expect(restoreWorkspaceBackup(live, git, backup.folder, destination, p => {
      if (p.phase === 'check') throw new Error('用户取消')
    })).rejects.toThrow('用户取消')
    const folder = path.join(backup.folder, 'templates', templateId)
    const moved = path.join(root, '重定向模板')
    fs.renameSync(folder, moved)
    fs.symlinkSync(moved, folder, 'junction')
    await expect(restore()).rejects.toThrow('符号链接')
    expect(fs.readFileSync(path.join(moved, '交付.docx'), 'utf8')).toBe('template')
    expect(fs.readFileSync(unchanged, 'utf8')).toBe('original')
    expect(fs.readdirSync(destination)).toEqual(['用户文件'])
    expect(live.snapshot().projects[0].folder).toBe(project.folder)
  })

  it.each(['template', 'manifest', 'edited document', 'edited manifest'])('preserves a changed staged backup file: %s', async scenario => {
    const { templateId } = fixture()
    const name = scenario.endsWith('manifest') ? backupIndexName : path.join('templates', templateId, '交付.docx')
    let target = ''
    await expect(createWorkspaceBackup(live, git, destination, progress => {
      if (progress.phase !== 'check' || !progress.total || progress.done !== progress.total) return
      const stage = fs.readdirSync(destination).find(file => file.startsWith('.workpack-backup-'))!
      target = path.join(destination, stage, name)
      if (!scenario.startsWith('edited')) fs.renameSync(target, target + '.old')
      fs.writeFileSync(target, 'replaced with user data')
    })).rejects.toThrow('临时目录')
    expect(fs.readFileSync(target, 'utf8')).toBe('replaced with user data')
    expect(fs.readdirSync(destination)).toEqual([expect.stringMatching(/^\.workpack-backup-/)])
    const backup = await createWorkspaceBackup(live, git, destination)
    expect(fs.readFileSync(path.join(backup.folder, 'templates', templateId, '交付.docx'), 'utf8')).toBe('template')
  })

  it.each(['backup', 'restore'])('cleans only Git files generated by the cancelled operation: %s', async mode => {
    const { projectId, project, itemId, source } = fixture()
    const original = manager(live)
    try { await original.history.importFile(itemId, null, source) } finally { original.close() }
    const backup = await createWorkspaceBackup(live, git, root)
    for (const extra of [false, true]) {
      let repository = ''
      const cancel = (progress: WorkspaceBackupProgress) => {
        if (progress.phase !== 'check') return
        const stage = path.join(destination, fs.readdirSync(destination)[0])
        repository = path.join(stage, 'projects', mode === 'backup' ? projectId : project.name, '.workpack', 'outputs-repo')
        if (extra) fs.writeFileSync(path.join(repository, '另存.txt'), '保留')
        throw new Error('用户取消')
      }
      const operation = mode === 'backup'
        ? createWorkspaceBackup(live, git, destination, cancel)
        : restoreWorkspaceBackup(live, git, backup.folder, destination, cancel)
      await expect(operation).rejects.toThrow(extra ? /用户取消.*未加密/ : /^用户取消$/)
      expect(repository).not.toBe('')
      if (extra) {
        expect(fs.readdirSync(repository)).toEqual(['另存.txt'])
        expect(fs.readFileSync(path.join(repository, '另存.txt'), 'utf8')).toBe('保留')
      } else expect(fs.readdirSync(destination)).toEqual([])
    }
  })

  it('rejects a hard-linked staged file that the restore reader would refuse', async () => {
    const { templateId } = fixture()
    const other = path.join(root, '外部副本.docx')
    await expect(createWorkspaceBackup(live, git, destination, progress => {
      if (progress.phase !== 'check' || progress.total) return
      const stage = fs.readdirSync(destination).find(file => file.startsWith('.workpack-backup-'))!
      fs.linkSync(path.join(destination, stage, 'templates', templateId, '交付.docx'), other)
    })).rejects.toThrow('无效文件')
    expect(fs.readFileSync(other, 'utf8')).toBe('template')
    expect(fs.readdirSync(destination)).toEqual([])
  })

  it('does not publish a restored workspace if a copied file changes after its digest check', async () => {
    const { templateId, project } = fixture()
    const backup = await createWorkspaceBackup(live, git, root)
    const relative = path.join('templates', templateId, '交付.docx')
    await expect(restoreWorkspaceBackup(live, git, backup.folder, destination, progress => {
      if (progress.phase !== 'check' || !progress.total || progress.done !== progress.total) return
      const stage = fs.readdirSync(destination).find(file => file.startsWith('.workpack-restore-'))!
      const target = path.join(destination, stage, relative)
      fs.renameSync(target, target + '.old')
      fs.writeFileSync(target, 'replaced')
    })).rejects.toThrow('临时目录')
    const entries = fs.readdirSync(destination)
    expect(entries).toEqual([expect.stringMatching(/^\.workpack-restore-/)])
    expect(fs.readFileSync(path.join(destination, entries[0], relative), 'utf8')).toBe('replaced')
    expect(live.snapshot().projects[0].folder).toBe(project.folder)
    expect(fs.readFileSync(path.join(backup.folder, relative), 'utf8')).toBe('template')
    const restored = await restoreWorkspaceBackup(live, git, backup.folder, destination)
    expect(fs.readFileSync(path.join(restored.workspace, relative), 'utf8')).toBe('template')
  })

  it('rejects a changed temporary database before importing the checked records', async () => {
    const { project } = fixture()
    const backup = await createWorkspaceBackup(live, git, root)
    const index = await readBackupIndex(backup.folder)
    index.files.sort((a, b) => Number(b.path === backupDatabaseName) - Number(a.path === backupDatabaseName))
    fs.writeFileSync(path.join(backup.folder, backupIndexName), JSON.stringify(index))
    await expect(restoreWorkspaceBackup(live, git, backup.folder, destination, progress => {
      if (progress.phase !== 'copy' || progress.done !== 1) return
      const stage = fs.readdirSync(destination).find(file => file.startsWith('.workpack-restore-'))!
      const db = new Database(path.join(destination, stage, '.restore-data', backupDatabaseName), { fileMustExist: true })
      try { db.prepare('UPDATE projects SET customer=?').run('错误客户') } finally { db.close() }
    })).rejects.toThrow('临时目录')
    expect(fs.readdirSync(destination)).toEqual([])
    expect(live.snapshot().projects[0].customer).toBe(project.customer)
  })

  it('migrates v8 removal records in place and from a backup with the same columns', async () => {
    const { itemId, source } = fixture()
    const old = manager(live)
    try { await old.history.importFile(itemId, null, source) } finally { old.close() }
    const output = live.listOutputs()[0]
    live.db.exec(`
      DROP TABLE record_removals;
      CREATE TABLE record_removals (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('project','event','item')),
        target_id TEXT NOT NULL, project_id TEXT NOT NULL, event_id TEXT,
        removed_at TEXT NOT NULL, restored_at TEXT
      );
      CREATE UNIQUE INDEX active_removal ON record_removals(kind, target_id) WHERE restored_at IS NULL;
      PRAGMA user_version=8;
    `)
    const target = { kind: 'item', targetId: itemId }
    live.removeRecord(target)
    const first = live.snapshot().removed![0]
    live.restoreRecord(first.id)
    live.removeRecord(target)
    const second = live.snapshot().removed![0]
    live.db.exec('DROP TABLE customers; DROP TABLE project_archives; DROP TABLE output_version_details; DROP TRIGGER detach_changed_restore_source; DROP TABLE output_restore_sources; DROP TABLE linear_issue_imports; DROP TABLE linear_issue_links; DROP TABLE linear_project_overrides; DROP TABLE linear_project_links')
    const backup = await createWorkspaceBackup(live, git, root)
    const manifest = await readBackupIndex(backup.folder)
    expect(manifest.schema).toBe(8)
    const backupFile = path.join(backup.folder, backupDatabaseName)
    const hash = await sha256File(backupFile)
    live.close()
    live = new WorkPackService(data, undefined, { projectRoot })
    const verify = (copy: WorkPackService) => {
      expect(copy.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
      expect(copy.snapshot().removed).toEqual([expect.objectContaining({ id: second.id, targetId: itemId })])
      expect(copy.db.prepare('SELECT id FROM record_removals WHERE restored_at IS NOT NULL').get()).toEqual({ id: first.id })
      copy.restoreRecord(second.id)
      copy.removeRecord({ kind: 'output', targetId: output.id, expectedVersionId: output.versions[0].id })
      expect(copy.snapshot().removed![0].kind).toBe('output')
      expect(copy.listOutputs()).toHaveLength(0)
      copy.restoreRecord(copy.snapshot().removed![0].id)
      expect(copy.listOutputs()[0].id).toBe(output.id)
    }
    verify(live)
    const paths = await restoreWorkspaceBackup(live, git, backup.folder, destination)
    const copy = new WorkPackService(paths.workspace, undefined, { projectRoot: paths.project, templateRoot: paths.template })
    try { verify(copy) } finally { copy.close() }
    expect(await sha256File(backupFile)).toBe(hash)
    fs.writeFileSync(path.join(backup.folder, backupIndexName), JSON.stringify({ ...manifest, schema: 9 }))
    await expect(restoreWorkspaceBackup(live, git, backup.folder, destination)).rejects.toThrow('数据库版本不匹配')
  })

  it('upgrades a v9 workspace and restores its original backup without a Linear link table', async () => {
    const { projectId } = fixture()
    live.db.exec('DROP TABLE customers; DROP TABLE project_archives; DROP TABLE output_version_details; DROP TRIGGER detach_changed_restore_source; DROP TABLE output_restore_sources; DROP TABLE linear_issue_imports; DROP TABLE linear_issue_links; DROP TABLE linear_project_overrides; DROP TABLE linear_project_links; PRAGMA user_version = 9')
    const backup = await createWorkspaceBackup(live, git, root)
    live.close()
    live = new WorkPackService(data, undefined, { projectRoot })
    expect(live.snapshot().projects[0]).toMatchObject({ id: projectId, linear: undefined })
    expect(live.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
    const restored = await restoreWorkspaceBackup(live, git, backup.folder, destination)
    const copy = new WorkPackService(restored.workspace, undefined, { projectRoot: restored.project, templateRoot: restored.template })
    try {
      expect(copy.snapshot().projects[0].id).toBe(projectId)
      expect(copy.snapshot().projects[0].linear).toBeUndefined()
    } finally { copy.close() }
  })

  it('discards imported triggers and checks database paths and pending operations even if file hashes match', async () => {
    fixture()
    const backup = await createWorkspaceBackup(live, git, root)
    const index = await readBackupIndex(backup.folder)
    const source = path.join(backup.folder, backupDatabaseName)
    const change = async (sql: string) => {
      const db = new Database(source)
      try { db.exec(sql) } finally { db.close() }
      const record = index.files.find(row => row.path === backupDatabaseName)!
      record.bytes = fs.statSync(source).size
      record.sha256 = await sha256File(source)
      fs.writeFileSync(path.join(backup.folder, backupIndexName), JSON.stringify(index))
    }
    const restore = () => restoreWorkspaceBackup(live, git, backup.folder, destination)
    await change("INSERT INTO pending_operations VALUES ('05aa7e85-3371-4dae-8dbe-fb4cd041bf1c', 'rename-project', '{}')")
    await expect(restore()).rejects.toThrow('未完成')
    const clean = live.snapshot().templates[0].assets[0].path
    await change("DELETE FROM pending_operations; UPDATE assets SET path='../bad'")
    await expect(restore()).rejects.toThrow('路径')
    expect(fs.readdirSync(destination)).toHaveLength(0)
    await change(`UPDATE assets SET path='${clean}';
      CREATE TRIGGER unrecognized AFTER UPDATE ON projects BEGIN DELETE FROM document_tasks; END;`)
    const paths = await restore()
    const next = new WorkPackService(paths.workspace, undefined, { projectRoot: paths.project, templateRoot: paths.template })
    try {
      expect(next.db.prepare("SELECT name FROM sqlite_schema WHERE name='unrecognized'").get()).toBeUndefined()
      expect(next.snapshot().projects[0].events[0].items[0].tasks).toHaveLength(1)
    } finally { next.close() }
  })

  it.each(['database', '-wal', '-shm', '-journal', 'cancel'])('protects files present before opening the restore database: %s', async scenario => {
    const backup = await createWorkspaceBackup(live, git, root)
    let target = ''
    let before: Buffer | undefined
    // Windows TEMP may contain an 8.3 alias. Exercise the same distinction on
    // other systems and require the error to identify the canonical location.
    const alias = path.join(root, '恢复入口')
    fs.symlinkSync(destination, alias, 'junction')
    const restore = restoreWorkspaceBackup(live, git, backup.folder, alias, progress => {
      if (progress.phase !== 'copy' || target) return
      const stage = fs.readdirSync(destination).find(name => name.startsWith('.workpack-restore-'))!
      const database = path.join(alias, stage, libraryDatabaseFile)
      if (scenario === 'database') {
        const other = new WorkPackService(path.join(root, 'other'))
        try { other.saveLibraryCategory({ name: '外来分类' }) } finally { other.close() }
        target = database
        fs.copyFileSync(other.db.name, target, fs.constants.COPYFILE_EXCL)
      } else {
        target = scenario === 'cancel' ? database : database + scenario
        fs.writeFileSync(target, '外来数据', { flag: 'wx' })
      }
      before = fs.readFileSync(target)
      if (scenario === 'cancel') throw new Error('取消恢复')
    })
    await expect(restore).rejects.toThrow(scenario === 'cancel' ? '取消恢复' : '恢复数据库')
    expect(target).not.toBe('')
    await expect(restore).rejects.toThrow(await fs.promises.realpath(path.dirname(target)))
    expect(fs.readdirSync(destination)).toEqual([path.basename(path.dirname(target))])
    expect(fs.readFileSync(target)).toEqual(before)
    if (scenario.startsWith('-')) expect(fs.existsSync(path.join(path.dirname(target), libraryDatabaseFile))).toBe(false)
  })

  it.each(['edited during import', 'replaced after close', 'edited after close', 'new WAL'])('rejects changes to the generated workspace database: %s', async scenario => {
    const { project } = fixture()
    const backup = await createWorkspaceBackup(live, git, root)
    const original = path.join(backup.folder, backupDatabaseName)
    const before = await sha256File(original)
    let changed = false
    await expect(restoreWorkspaceBackup(live, git, backup.folder, destination, progress => {
      if (progress.phase !== 'check' || changed) return
      const stage = fs.readdirSync(destination).find(name => name.startsWith('.workpack-restore-'))!
      const database = path.join(destination, stage, libraryDatabaseFile)
      if (scenario === 'edited during import') {
        const other = new Database(database, { fileMustExist: true })
        try { other.prepare('UPDATE projects SET customer=?').run('错误客户') } finally { other.close() }
      } else {
        if (!progress.total) return
        if (scenario === 'new WAL') fs.writeFileSync(database + '-wal', 'unexpected', { flag: 'wx' })
        else if (scenario === 'edited after close') fs.writeFileSync(database, 'unexpected')
        else {
          // The original database points to the live project, not the restored copy.
          fs.renameSync(database, database + '.old')
          fs.copyFileSync(original, database)
        }
      }
      changed = true
    })).rejects.toThrow('恢复数据库')
    expect(changed).toBe(true)
    if (scenario === 'edited during import') expect(fs.readdirSync(destination)).toEqual([])
    else {
      const entries = fs.readdirSync(destination)
      expect(entries).toEqual([expect.stringMatching(/^\.workpack-restore-/)])
      const database = path.join(destination, entries[0], libraryDatabaseFile)
      if (scenario === 'new WAL') expect(fs.readFileSync(database + '-wal', 'utf8')).toBe('unexpected')
      else if (scenario === 'edited after close') expect(fs.readFileSync(database, 'utf8')).toBe('unexpected')
      else expect(await sha256File(database)).toBe(before)
    }
    expect(await sha256File(original)).toBe(before)
    expect(live.snapshot().projects[0]).toMatchObject({ folder: project.folder, customer: project.customer })
  })

  it('switches to a restored copy, retains the previous pointer over restart and recovers a failed config write', async () => {
    const { projectId, project } = fixture()
    const backup = await createWorkspaceBackup(live, git, root)
    const recovered = await restoreWorkspaceBackup(live, git, backup.folder, destination)
    live.close()
    const storage = new StorageManager(data, projectRoot)
    try {
      expect(storage.previousWorkspace()).toBeNull()
      const rename = fs.renameSync
      const fail = vi.spyOn(fs, 'renameSync').mockImplementation((a, b) => {
        if (b === storage.configPath) throw new Error('配置写入失败')
        rename(a, b)
      })
      try { expect(() => storage.activateWorkspace(recovered)).toThrow('配置写入失败') }
      finally { fail.mockRestore() }
      expect(storage.service.projectPath(projectId)).toBe(project.folder)
      expect(storage.previousWorkspace()).toBeNull()
      expect(storage.service.db.open).toBe(true)
      storage.activateWorkspace(recovered)
      expect(storage.previousWorkspace()).toBe(fs.realpathSync(data))
      expect(storage.service.projectPath(projectId)).not.toBe(project.folder)
      storage.service.createLibraryEvent({ projectId, name: '恢复后创建' })
    } finally { storage.close() }
    const reopened = new StorageManager(data, projectRoot)
    try {
      expect(reopened.service.snapshot().projects[0].events).toHaveLength(2)
      expect(reopened.previousWorkspace()).toBe(fs.realpathSync(data))
      reopened.activateWorkspace()
      expect(reopened.service.projectPath(projectId)).toBe(project.folder)
      expect(reopened.service.snapshot().projects[0].events).toHaveLength(1)
      expect(reopened.previousWorkspace()).toBe(fs.realpathSync(recovered.workspace))
      reopened.activateWorkspace()
      expect(reopened.service.snapshot().projects[0].events).toHaveLength(2)
    } finally { reopened.close() }
  })

  it('restores a valid project whose name begins with two dots', async () => {
    const name = '..客户资料'
    const id = live.saveProject({ name, customer: '客户', owner: '经办', contact: '', note: '' })
    const backup = await createWorkspaceBackup(live, git, root)
    const locations = await restoreWorkspaceBackup(live, git, backup.folder, destination)
    const restored = new WorkPackService(locations.workspace, undefined, {
      projectRoot: locations.project, templateRoot: locations.template
    })
    try {
      expect(restored.snapshot().projects).toMatchObject([{ id, name, folderExists: true }])
      expect(path.basename(restored.projectPath(id))).toBe(name)
      expect(path.basename(live.projectPath(id))).toBe(name)
    } finally { restored.close() }
  })

  it('restores an offline workspace with removed records, drafts, template files, finals and continued Git saves', async () => {
    const { projectId, source, templateId, itemId, project } = fixture()
    const original = manager(live)
    const draftEvent = live.createLibraryEvent({ projectId, name: '新事项', templateIds: [templateId] })
    try {
      const draft = await original.startTemplateEdit({ eventId: draftEvent, templateId })
      fs.writeFileSync(draft.draftFullPath, 'draft contents')
      await original.probe(draft.id)
      fs.writeFileSync(path.join(path.dirname(draft.draftFullPath), '副本.docx'), 'user copy')
      fs.writeFileSync(source, 'first')
      await original.history.importFile(itemId, null, source)
      const output = live.listOutputs()[0], version = output.versions[0]
      await original.history.setFinal({ outputId: output.id, versionId: version.id, expectedFinalId: null })
      // Older workspaces retain the original audit rows even though stages are retired.
      live.db.prepare(`INSERT INTO output_stage_changes (output_id, version_id, version, sha256, stages, changed_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(output.id, version.id, version.version, version.sha256, '["signed"]', new Date().toISOString())
      fs.writeFileSync(source, 'second')
      await original.history.importFile(itemId, output.id, source)
      const current = live.currentOutputVersion(output.id)
      await original.history.removeRecord({ kind: 'output', targetId: output.id, expectedVersionId: current.id })
      await original.history.removeRecord({ kind: 'item', targetId: itemId })
      live.saveEditorPreference({ preferredEditorId: 'custom', customEditorPath: path.join(root, 'original-editor.exe') })
      const backup = await createWorkspaceBackup(live, git, root)
      const dbHash = await sha256File(path.join(backup.folder, backupDatabaseName))
      original.close()
      fs.renameSync(projectRoot, path.join(root, '离线项目'))
      fs.renameSync(live.templateRoot, path.join(root, '离线模板'))
      const locations = await restoreWorkspaceBackup(live, git, backup.folder, destination)
      expect(fs.readdirSync(destination)).toEqual([path.basename(locations.workspace)])
      expect(fs.existsSync(path.join(locations.workspace, '.restore-data'))).toBe(false)
      expect(await sha256File(path.join(backup.folder, backupDatabaseName))).toBe(dbHash)
      expect(live.snapshot().projects[0].folderExists).toBe(false)
      const next = new WorkPackService(locations.workspace, undefined, {
        projectRoot: locations.project, templateRoot: locations.template, databaseMustExist: true
      })
      const recovered = manager(next)
      try {
        const snapshot = next.snapshot()
        expect(snapshot.projects[0]).toMatchObject({ id: projectId, folderExists: true, createdAt: project.createdAt })
        expect(snapshot.projects[0].folder).toBe(path.join(locations.project, project.name))
        expect(snapshot.templates[0].assets[0].exists).toBe(true)
        expect(next.editorPreference()).toEqual({ preferredEditorId: 'system', customEditorPath: '' })
        expect(snapshot.editSessions[0]).toMatchObject({ id: draft.id, fileExists: true, modified: true })
        expect(fs.readFileSync(snapshot.editSessions[0].draftFullPath, 'utf8')).toBe('draft contents')
        expect(snapshot.editSessions[0].extraFiles).toContain('副本.docx')
        expect(snapshot.removed![0].targetId).toBe(itemId)
        expect(snapshot.removed![1]).toMatchObject({ kind: 'output', targetId: output.id, blockedBy: 'item' })
        next.restoreRecord(snapshot.removed![0].id)
        expect(next.listOutputs()).toEqual([])
        next.restoreRecord(snapshot.removed![1].id)
        const record = next.listOutputs()[0]
        expect(record.finalVersionId).toBe(version.id)
        expect(next.db.prepare('SELECT stages FROM output_stage_changes WHERE version_id = ?').get(version.id)).toEqual({ stages: '["signed"]' })
        expect(record.versions.find(row => row.id === version.id)).not.toHaveProperty('stages')
        const exported = path.join(root, '最终版.docx')
        await recovered.history.exportFinal(output.id, version.id, async () => exported)
        expect(fs.readFileSync(exported, 'utf8')).toBe('first')
        expect(fs.readFileSync(path.join(snapshot.projects[0].folder, record.path), 'utf8')).toBe('second')
        fs.writeFileSync(source, 'third')
        await recovered.history.importFile(itemId, output.id, source)
        expect(next.listOutputs()[0].currentVersion).toBe(3)
        await expect(recovered.commit({ sessionId: draft.id })).rejects.toThrow('请选择要保存的稿件')
        await recovered.commit({ sessionId: draft.id, selectedFile: draft.fileName })
        expect(fs.readFileSync(path.join(path.dirname(snapshot.editSessions[0].draftFullPath), '副本.docx'), 'utf8')).toBe('user copy')
        expect(next.snapshot().editSessions).toHaveLength(0)
        expect(live.listEditSessions()).toHaveLength(1)
      } finally { recovered.close(); next.close() }
    } finally { original.close() }
  })
})
