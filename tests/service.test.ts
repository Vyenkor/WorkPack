import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vitest'
import { WorkPackService, safeName, currentSchemaVersion } from '../src/main/service'

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-service-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot: projects })
  return { root, projects, service, close: () => { service.close(); fs.rmSync(root, { recursive: true, force: true }) } }
}

describe('current service and disk boundaries', () => {
  it('starts with an empty library and preserves the retired database file', () => {
    const f = fixture()
    try {
      const old = path.join(f.root, 'data', 'workpack.sqlite')
      fs.writeFileSync(old, 'old workspace')
      expect(f.service.snapshot().templates).toEqual([])
      expect(fs.readFileSync(old, 'utf8')).toBe('old workspace')
      expect(fs.existsSync(path.join(f.root, 'data', 'workpack-v3.sqlite'))).toBe(true)
      expect(f.service.db.pragma('user_version', { simple: true })).toBe(currentSchemaVersion)
    } finally { f.close() }
  })
  it('validates draft folders only for projects with drafts and refreshes their state on each read', () => {
    const f = fixture()
    try {
      f.service.saveLibraryFile({ name: '草稿来源', purpose: '', categoryId: null })
      const templateId = f.service.snapshot().templates[0].id
      const projectIds = Array.from({ length: 12 }, (_, index) => f.service.saveProject({
        name: `项目${index}`, customer: '客户', owner: '负责人', contact: '', note: ''
      }))
      const projectFolders = new Set(projectIds.map(id => f.service.projectPath(id)))
      const folderReads = () => {
        const stat = vi.spyOn(fs, 'statSync')
        try {
          const sessions = f.service.listEditSessions()
          const reads = stat.mock.calls.map(([location]) => String(location)).filter(file => projectFolders.has(file))
          return { sessions, reads }
        } finally { stat.mockRestore() }
      }
      expect(folderReads()).toEqual({ sessions: [], reads: [] })
      const eventId = f.service.createLibraryEvent({ projectId: projectIds[0], name: '事项' })
      f.service.saveItem({ eventId, name: '文件项', note: '' })
      const itemId = f.service.snapshot().projects[0].events[0].items[0].id
      const sessionId = '72222222-2222-4222-8222-222222222222'
      const projectFolder = f.service.projectPath(projectIds[0])
      const draftPath = path.join('.workpack', 'editing', sessionId, '草稿.docx')
      const draftFile = path.join(projectFolder, draftPath)
      fs.mkdirSync(path.dirname(draftFile), { recursive: true })
      fs.writeFileSync(draftFile, 'draft')
      f.service.createEditSession({ id: sessionId, projectId: projectIds[0], eventId, itemId,
        sourceKind: 'template', sourceId: templateId, fileName: '草稿.docx', draftPath,
        editorId: 'system', initialSha256: '' })

      const { sessions, reads } = folderReads()
      expect(new Set(reads)).toEqual(new Set([projectFolder]))
      expect(sessions).toMatchObject([{ id: sessionId, fileExists: true, draftFullPath: draftFile }])

      fs.unlinkSync(draftFile)
      expect(f.service.listEditSessions()).toMatchObject([{ id: sessionId, fileExists: false }])
      const moved = path.join(f.root, '项目已离线')
      fs.renameSync(projectFolder, moved)
      expect(f.service.listEditSessions()).toMatchObject([{ id: sessionId, fileExists: false }])
      expect(f.service.getEditSession(sessionId).fileExists).toBe(false)
      fs.renameSync(moved, projectFolder)
      fs.writeFileSync(draftFile, 'restored')
      expect(f.service.listEditSessions()).toMatchObject([{ id: sessionId, fileExists: true }])
    } finally { f.close() }
  })
  it('rejects reserved names and cannot mark preparation done without a file', () => {
    const f = fixture()
    try {
      expect(() => safeName('CON')).toThrow()
      expect(() => safeName('../outside')).toThrow()
      f.service.saveLibraryFile({ name: '借用单', purpose: '', categoryId: null })
      const template = f.service.snapshot().templates[0]
      const project = f.service.saveProject({ name: '安全项目', customer: '客户', contact: '', owner: '经办', note: '' })
      f.service.createLibraryEvent({ projectId: project, templateIds: [template.id], name: '借用设备', date: '2026-11-04', owner: '经办' })
      const item = f.service.snapshot().projects[0].events[0].items[0]
      expect(() => f.service.setDocumentTaskDone({ id: item.tasks[0].id, done: true })).toThrow('请先添加文件')
      expect(() => f.service.deleteDocumentTask(item.tasks[0].id)).toThrow('默认待办')
      const source = path.join(f.root, '借用单.docx')
      fs.writeFileSync(source, 'content')
      f.service.importAttachments(item.id, [source])
      f.service.setDocumentTaskDone({ id: item.tasks[0].id, done: true })
      expect(f.service.snapshot().projects[0].events[0].items[0].tasks[0].done).toBe(true)
      const attachment = f.service.snapshot().projects[0].events[0].items[0].attachments[0]
      const copiedDiskPath = path.join(f.service.snapshot().projects[0].folder, attachment.path)
      expect(fs.existsSync(copiedDiskPath)).toBe(true)
      f.service.removeAttachment(attachment.id)
      expect(fs.existsSync(copiedDiskPath)).toBe(false)
      expect(f.service.snapshot().projects[0].events[0].items[0].attachments).toEqual([])
      expect(f.service.snapshot().projects[0].events[0].items[0].tasks[0].done).toBe(false)
    } finally { f.close() }
  })
  it('relocates a renamed folder by its project marker and preserves the external name on metadata edits', () => {
    const f = fixture()
    try {
      const input = { name: '现场交付', customer: '客户', contact: '', owner: '经办', note: '' }
      const id = f.service.saveProject(input)
      const original = f.service.projectPath(id)
      const moved = path.join(f.root, '客户存档 2026')
      const other = f.service.saveProject({ ...input, name: '不同项目' })
      const invalid = path.join(f.root, '标记错误')
      fs.mkdirSync(invalid)
      fs.renameSync(original, moved)
      expect(() => f.service.relocateProject(id, f.service.projectPath(other))).toThrow('项目标记不匹配')
      expect(() => f.service.relocateProject(id, invalid)).toThrow('项目标记不匹配')
      fs.writeFileSync(path.join(invalid, '.workpack-project.json'), '{')
      expect(() => f.service.relocateProject(id, invalid)).toThrow('项目标记不匹配')
      expect(f.service.snapshot().projects[0]).toMatchObject({ folder: original, folderExists: false })
      f.service.db.prepare('INSERT INTO pending_operations VALUES (?, ?, ?)').run('interrupted', 'rename-project',
        JSON.stringify({ projectId: id, root: f.projects, from: original, to: moved }))
      f.service.relocateProject(id, moved)
      expect(f.service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
      f.service.saveProject({ ...input, id, owner: '新经办人' })
      expect(f.service.snapshot().projects[0]).toMatchObject({ name: input.name, owner: '新经办人', folder: moved, folderExists: true })
      const occupied = path.join(f.root, '已有资料')
      fs.mkdirSync(occupied)
      expect(() => f.service.saveProject({ ...input, id, name: '已有资料' })).toThrow('目标目录已存在')
      expect(f.service.projectPath(id)).toBe(moved)
      f.service.saveProject({ ...input, id, name: '确认改名' })
      expect(f.service.projectPath(id)).toBe(path.join(f.root, '确认改名'))
      expect(fs.existsSync(moved)).toBe(false)
    } finally { f.close() }
  })
  it('backs up WAL changes and rejects live database overwrites', () => {
    const f = fixture()
    try {
      f.service.saveLibraryFile({ name: '签收表', purpose: '确认收货', categoryId: null })
      const backup = path.join(f.root, 'backup.sqlite')
      expect(() => f.service.backupDatabase(f.service.db.name)).toThrow('不能覆盖')
      f.service.backupDatabase(backup)
      expect(fs.statSync(backup).size).toBeGreaterThan(0)
      const image = new Database(backup, { readonly: true })
      try { expect((image.prepare('SELECT name FROM templates').get() as { name: string }).name).toBe('签收表') }
      finally { image.close() }
    } finally { f.close() }
  })
  it('never exports an asset path that escapes the template directory', () => {
    const f = fixture()
    try {
      f.service.saveLibraryFile({ name: '发货单', purpose: '', categoryId: null })
      const template = f.service.snapshot().templates[0]
      fs.writeFileSync(path.join(f.root, 'outside.txt'), 'private content')
      f.service.db.prepare('INSERT INTO assets VALUES (?, ?, ?, ?)').run('d69dc626-b91b-4bc7-95d8-fbe39674ebca', template.id, 'outside.txt', '../outside.txt')
      expect(f.service.snapshot().templates[0].assets[0].exists).toBe(false)
      expect(() => f.service.exportTemplates(['d69dc626-b91b-4bc7-95d8-fbe39674ebca'], f.root)).toThrow('超出项目目录')
      expect(fs.readFileSync(path.join(f.root, 'outside.txt'), 'utf8')).toBe('private content')
    } finally { f.close() }
  })
  it('recovers interrupted file moves according to the committed deletion state', () => {
    const f = fixture()
    try {
      const queue = (kind: string, relative: string, digit: string) => {
        const token = `${digit.repeat(8)}-1111-4111-8111-111111111111`
        const payload = { root: f.projects, relative, token }
        f.service.db.prepare('INSERT INTO pending_operations VALUES (?, ?, ?)').run(token, kind, JSON.stringify(payload))
        const staged = path.join(f.projects, '.workpack-delete-' + token)
        fs.writeFileSync(staged, 'original')
        return staged
      }
      const restore = queue('restore-deleted-file', 'restore.docx', '1')
      const cleanup = queue('cleanup-deleted-file', 'current.docx', '2')
      const current = path.join(f.projects, 'current.docx')
      fs.writeFileSync(current, 'promoted')
      const reopened = new WorkPackService(path.join(f.root, 'data'), undefined, { projectRoot: f.projects })
      try {
        expect(fs.readFileSync(path.join(f.projects, 'restore.docx'), 'utf8')).toBe('original')
        expect(fs.readFileSync(current, 'utf8')).toBe('promoted')
        expect(fs.existsSync(restore)).toBe(false)
        expect(fs.existsSync(cleanup)).toBe(false)
        expect(reopened.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
      } finally { reopened.close() }
    } finally { f.close() }
  })

  it('rejects a database from a newer schema instead of downgrading it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-schema-'))
    const projects = path.join(root, 'projects'), data = path.join(root, 'data')
    try {
      fs.mkdirSync(projects)
      const initial = new WorkPackService(data, undefined, { projectRoot: projects })
      const databaseFile = initial.db.name
      initial.close()
      const database = new Database(databaseFile)
      database.pragma('journal_mode = DELETE')
      database.pragma('user_version = ' + (currentSchemaVersion + 1))
      database.close()
      expect(() => new WorkPackService(data, undefined, { projectRoot: projects })).toThrow('数据来自更新版本')
      const untouched = new Database(databaseFile, { readonly: true })
      try {
        expect(untouched.pragma('user_version', { simple: true })).toBe(currentSchemaVersion + 1)
        expect(untouched.pragma('journal_mode', { simple: true })).toBe('delete')
      } finally { untouched.close() }
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })

  it('blocks attachment deletion with a draft and only removes unshared files after commit', () => {
    const f = fixture()
    try {
      f.service.saveLibraryFile({ name: '共享件', purpose: '', categoryId: null })
      const template = f.service.snapshot().templates[0]
      const projectId = f.service.saveProject({ name: '共享项目', customer: '客户', contact: '', owner: '经办', note: '' })
      f.service.createLibraryEvent({ projectId, templateIds: [template.id], name: '排查事项', date: '2026-12-10', owner: '经办' })
      const item = f.service.snapshot().projects[0].events[0].items[0]
      const source = path.join(f.root, '共享附件.docx')
      fs.writeFileSync(source, 'shared-body')
      f.service.importAttachments(item.id, [source])
      const firstAtt = f.service.snapshot().projects[0].events[0].items[0].attachments[0]
      const projectFolder = f.service.snapshot().projects[0].folder
      const diskPath = path.join(projectFolder, firstAtt.path)

      // Simulate another attachment pointing to the same relative path inside the project folder.
      const secondAttId = '11111111-1111-4111-8111-111111111111'
      f.service.db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?, ?)').run(
        secondAttId, item.id, firstAtt.name, firstAtt.path, new Date().toISOString()
      )
      const draftRelPath = path.join('.workpack', 'editing', 'att-draft', '共享附件.docx')
      const draftAbsPath = path.join(projectFolder, draftRelPath)
      fs.mkdirSync(path.dirname(draftAbsPath), { recursive: true })
      fs.writeFileSync(draftAbsPath, 'draft-body')
      f.service.createEditSession({
        id: '22222222-2222-4222-8222-222222222222',
        projectId,
        eventId: f.service.snapshot().projects[0].events[0].id,
        itemId: item.id,
        sourceKind: 'attachment',
        sourceId: firstAtt.id,
        fileName: firstAtt.name,
        draftPath: draftRelPath,
        editorId: 'system',
        initialSha256: 'abc'
      })

      expect(() => f.service.removeAttachment(firstAtt.id)).toThrow(/草稿/)
      expect(fs.readFileSync(draftAbsPath, 'utf8')).toBe('draft-body')
      const [draft] = f.service.listEditSessions()
      expect(draft.sourceId).toBe(firstAtt.id)
      f.service.deleteEditSessionRecord(draft.id)
      f.service.removeAttachment(firstAtt.id)
      expect(fs.existsSync(diskPath)).toBe(true)

      f.service.db.exec("CREATE TEMP TRIGGER stop_delete BEFORE DELETE ON attachments BEGIN SELECT RAISE(ABORT, 'disk full'); END")
      expect(() => f.service.removeAttachment(secondAttId)).toThrow('disk full')
      expect(fs.readFileSync(diskPath, 'utf8')).toBe('shared-body')
      expect(f.service.db.prepare('SELECT * FROM pending_operations').all()).toEqual([])
      f.service.db.exec('DROP TRIGGER stop_delete')
      f.service.removeAttachment(secondAttId)
      expect(fs.existsSync(diskPath)).toBe(false)
    } finally { f.close() }
  })
})
