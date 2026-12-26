import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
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
  it('keeps output draft protection when deleting an attachment sets both foreign keys to null', () => {
    const f = fixture(), { service } = f
    try {
      const projectId = service.saveProject({ name: '验收', customer: '客户', contact: '', owner: '经办人', note: '' })
      const eventId = service.createLibraryEvent({ projectId, name: '定稿' })
      service.saveItem({ eventId, name: '确认单', note: '' })
      const itemId = service.snapshot().projects[0].events[0].items[0].id
      const file = path.join(f.root, '确认单.docx')
      fs.writeFileSync(file, 'v1')
      const sha256 = createHash('sha256').update('v1').digest('hex')
      const outputId = randomUUID()
      service.recordOutput(file, { projectId, itemId, outputId, version: 1, sha256, imported: true })
      const first = service.listOutputs()[0]
      expect(first.attachmentId).toBeTruthy()
      service.db.prepare('DELETE FROM attachments WHERE id=?').run(first.attachmentId)
      const [output] = service.listOutputs()
      expect(output.attachmentId).toBeNull()
      expect(output.versions[0]).toMatchObject({ attachmentId: null, details: undefined })
      expect(service.outputImportTarget(itemId, outputId, file)).toBe(projectId)
      const draftId = randomUUID()
      service.createEditSession({
        id: draftId, projectId, eventId, itemId, sourceId: outputId, sourceKind: 'output',
        fileName: path.basename(file), draftPath: path.join('.workpack', 'editing', draftId, path.basename(file)),
        editorId: 'system', initialSha256: sha256
      })
      expect(service.editSessionBase(draftId)).toEqual({ outputId: null, currentVersionId: null })
      expect(() => service.outputImportTarget(itemId, outputId, file)).toThrow(/草稿/)
    } finally { f.close() }
  })

  it('archives without completing tasks and drops stale pending filters even for event-only selections', () => {
    const f = fixture(), { service } = f
    try {
      const projectId = service.saveProject({ name: '交付', customer: '客户', contact: '', owner: '经办人', note: '' })
      const eventId = service.createLibraryEvent({ projectId, name: '复核' })
      service.saveItem({ eventId, name: '验收记录', note: '' })
      const before = service.snapshot()
      const filter = { ...before.pendingView.filter, projectId, eventId, keyword: '验收' }
      service.savePendingView({ groupBy: 'event', filter })
      expect(() => service.setProjectArchived({ projectId, archived: 'true' })).toThrow()
      expect(() => service.setProjectArchived({ projectId: randomUUID(), archived: true })).toThrow('记录不存在')
      expect(service.snapshot().pendingView.filter).toEqual(filter)
      service.setProjectArchived({ projectId, archived: true })
      const cleared = { ...filter, projectId: '', eventId: '' }
      expect(service.snapshot().pendingView).toEqual({ groupBy: 'event', filter: cleared })
      expect(service.savePendingView({ filter: { ...filter, projectId: '' } }).filter).toEqual(cleared)
      expect(service.snapshot().projects[0].events).toEqual(before.projects[0].events)
      expect(service.snapshot().removed).toEqual([])
      service.setProjectArchived({ projectId, archived: false })
      expect(service.snapshot().projects).toEqual(before.projects)
      service.setProjectArchived({ projectId, archived: true })
      service.deleteProject(projectId)
      expect(service.db.prepare('SELECT * FROM project_archives').all()).toEqual([])
    } finally { f.close() }
  })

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
  it('编辑文件项时指出事项归属错误，保留原事项中的文件项', () => {
    const f = fixture()
    try {
      const projectId = f.service.saveProject({ name: '项目', customer: '客户', contact: '', owner: '经办', note: '' })
      const first = f.service.createLibraryEvent({ projectId, name: '签收' })
      const second = f.service.createLibraryEvent({ projectId, name: '回访' })
      f.service.saveItem({ eventId: first, name: '签收单', note: '' })
      const item = () => f.service.snapshot().projects[0].events.find(event => event.id === first)!.items[0]
      const id = item().id
      expect(() => f.service.saveItem({ id, eventId: second, name: '回访表', note: '' })).toThrow('文件项不属于此事项')
      expect(item()).toMatchObject({ id, name: '签收单' })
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
      const busy = Object.assign(new Error('busy ' + copiedDiskPath), { code: 'EBUSY' })
      const lock = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw busy })
      try {
        expect(() => f.service.removeAttachment(attachment.id)).toThrow(expect.objectContaining({
          message: '文件正在使用中，请关闭相关程序后重试', cause: busy
        }))
        expect(fs.readFileSync(copiedDiskPath, 'utf8')).toBe('content')
      } finally { lock.mockRestore() }
      f.service.removeAttachment(attachment.id)
      expect(fs.existsSync(copiedDiskPath)).toBe(false)
      expect(f.service.snapshot().projects[0].events[0].items[0].attachments).toEqual([])
      expect(f.service.snapshot().projects[0].events[0].items[0].tasks[0].done).toBe(false)
    } finally { f.close() }
  })
  it('checks each attachment path component once per snapshot and refreshes availability without following links', () => {
    const f = fixture()
    try {
      const projectId = f.service.saveProject({ name: '项目', customer: '客户', contact: '', owner: '经办', note: '' })
      const eventId = f.service.createLibraryEvent({ projectId, name: '签收' })
      f.service.saveItem({ eventId, name: '回执', note: '' })
      const read = () => f.service.snapshot().projects[0].events[0].items[0]
      const item = read()
      const source = path.join(f.root, '回执.docx')
      fs.writeFileSync(source, 'original')
      f.service.importAttachments(item.id, [source])
      f.service.setDocumentTaskDone({ id: item.tasks[0].id, done: true })
      const attachment = read().attachments[0]
      const folder = f.service.projectPath(projectId)
      const file = path.join(folder, attachment.path)
      const parent = path.dirname(file)
      const stat = vi.spyOn(fs, 'statSync'), lstat = vi.spyOn(fs, 'lstatSync'), exists = vi.spyOn(fs, 'existsSync')
      try {
        expect(read().attachments[0].exists).toBe(true)
        const calls = [...stat.mock.calls, ...lstat.mock.calls, ...exists.mock.calls]
        for (let current = file; current !== folder; current = path.dirname(current)) {
          expect(calls.filter(([target]) => target === current)).toHaveLength(1)
        }
      } finally { stat.mockRestore(); lstat.mockRestore(); exists.mockRestore() }

      const check = (available: boolean) => {
        const current = read()
        expect(current.attachments[0].exists).toBe(available)
        expect(current.tasks[0].done).toBe(available)
      }
      fs.unlinkSync(file)
      check(false)
      fs.mkdirSync(file)
      check(false)
      fs.rmdirSync(file)
      try {
        fs.symlinkSync(source, file, 'file')
        try { check(false) } finally { fs.unlinkSync(file) }
      } catch (error) {
        // Creating a file link can require an elevated Windows account.
        if (!['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      }
      fs.copyFileSync(source, file)
      const original = fs.lstatSync
      const denied = vi.spyOn(fs, 'lstatSync').mockImplementation(((target: fs.PathLike, options?: fs.StatSyncOptions) => {
        if (target === parent) throw Object.assign(new Error('access denied'), { code: 'EACCES' })
        return original(target, options)
      }) as typeof fs.lstatSync)
      try { check(false) } finally { denied.mockRestore() }
      check(true)
      const moved = path.join(f.root, '其他目录')
      fs.renameSync(parent, moved)
      fs.symlinkSync(moved, parent, 'junction')
      try { check(false) } finally { fs.unlinkSync(parent) }
      fs.renameSync(moved, parent)
      check(true)
      const update = f.service.db.prepare('UPDATE attachments SET path=? WHERE id=?')
      for (const invalid of [file, path.relative(folder, source)]) {
        update.run(invalid, attachment.id)
        check(false)
      }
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
  it('reserves an offline project folder before renaming or relocating a second project', () => {
    const f = fixture()
    try {
      const fields = { customer: '客户', contact: '', owner: '经办', note: '' }
      const first = f.service.saveProject({ ...fields, name: 'Alpha' })
      const original = f.service.projectPath(first)
      const moved = path.join(f.root, '外部归档')
      fs.renameSync(original, moved)
      const second = f.service.saveProject({ ...fields, name: 'Beta' })
      const secondRoot = f.service.projectPath(second)
      const rename = vi.spyOn(fs, 'renameSync')
      try {
        const name = process.platform === 'win32' ? 'ALPHA' : 'Alpha'
        expect(() => f.service.saveProject({ ...fields, id: second, name })).toThrow('其他项目')
        expect(rename).not.toHaveBeenCalled()
      } finally { rename.mockRestore() }
      expect(f.service.projectPath(second)).toBe(secondRoot)
      expect(fs.existsSync(original)).toBe(false)
      expect(f.service.db.prepare('SELECT 1 FROM pending_operations').get()).toBeUndefined()

      fs.renameSync(secondRoot, original)
      expect(() => f.service.relocateProject(second, original)).toThrow('其他项目')
      expect(f.service.snapshot().projects.find(p => p.id === second)?.folder).toBe(secondRoot)
      f.service.relocateProject(first, moved)
      f.service.relocateProject(second, original)
      expect(f.service.projectPath(first)).toBe(moved)
      expect(f.service.projectPath(second)).toBe(original)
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
  it('numbers exported templates around missing registered files, including project and destination aliases', () => {
    const f = fixture()
    try {
      const { service } = f
      const source = path.join(f.root, '发货单.docx')
      service.saveLibraryFile({ name: '发货单', purpose: '' })
      const template = service.listTemplates()[0]
      fs.writeFileSync(source, '空白模板')
      service.importLibraryFile(template.id, [source])
      const asset = service.listTemplates()[0].assets[0]
      const projectId = service.saveProject({ name: '签收项目', customer: '甲', contact: '', owner: '张', note: '' })
      service.createLibraryEvent({ projectId, templateIds: [template.id], name: '交付' })
      const item = service.snapshot().projects[0].events[0].items[0]
      fs.writeFileSync(source, '已签字')
      service.importAttachments(item.id, [source, source])
      const project = service.snapshot().projects[0]
      const attachments = project.events[0].items[0].attachments
      const folder = path.dirname(service.attachmentPath(attachments[0].id))
      for (const attachment of attachments) fs.unlinkSync(service.attachmentPath(attachment.id))
      fs.writeFileSync(path.join(folder, '发货单 (2).docx'), '其他文件')

      expect(service.exportTemplates([asset.id], folder)).toBe(1)
      expect(fs.readFileSync(path.join(folder, '发货单 (3).docx'), 'utf8')).toBe('空白模板')
      const alias = path.join(f.root, '导出位置')
      fs.symlinkSync(folder, alias, 'junction')
      const shortRoot = path.join(f.root, 'PROJEC~1')
      fs.symlinkSync(project.folder, shortRoot, 'junction')
      service.db.prepare('UPDATE projects SET folder=? WHERE id=?').run(shortRoot, projectId)
      expect(service.exportTemplates([asset.id], alias)).toBe(1)
      expect(fs.readFileSync(path.join(folder, '发货单 (4).docx'), 'utf8')).toBe('空白模板')
      expect(fs.readFileSync(path.join(folder, '发货单 (2).docx'), 'utf8')).toBe('其他文件')
      for (const attachment of attachments) expect(() => service.attachmentPath(attachment.id)).toThrow('重新定位')

      const backup = path.join(f.root, '外部备份')
      const external = path.join(backup, path.relative(project.folder, folder))
      fs.mkdirSync(external, { recursive: true })
      fs.copyFileSync(path.join(project.folder, '.workpack-project.json'), path.join(backup, '.workpack-project.json'))
      expect(service.exportTemplates([asset.id], external)).toBe(1)
      expect(fs.readFileSync(path.join(external, '发货单.docx'), 'utf8')).toBe('空白模板')
    } finally { f.close() }
  })
  it('leaves a missing draft and the internal project directory untouched when exporting templates', () => {
    const f = fixture(), { service } = f
    try {
      const source = path.join(f.root, '发货单.docx')
      service.saveLibraryFile({ name: '发货单', purpose: '' })
      const template = service.listTemplates()[0]
      fs.writeFileSync(source, '空白模板')
      service.importLibraryFile(template.id, [source])
      const asset = service.listTemplates()[0].assets[0]
      const projectId = service.saveProject({ name: '签收项目', customer: '甲', contact: '', owner: '张', note: '' })
      const eventId = service.createLibraryEvent({ projectId, templateIds: [template.id], name: '交付' })
      const project = service.snapshot().projects[0]
      const draftId = '22222222-2222-4222-8222-222222222222'
      const draftPath = path.join('.workpack', 'editing', draftId, asset.name)
      const folder = path.dirname(path.join(project.folder, draftPath))
      fs.mkdirSync(folder, { recursive: true })
      service.createEditSession({
        id: draftId, projectId, eventId, itemId: project.events[0].items[0].id, sourceKind: 'template',
        sourceId: template.id, fileName: asset.name, draftPath, editorId: 'system', initialSha256: 'missing'
      })
      const alias = path.join(f.root, '导出位置')
      fs.symlinkSync(folder, alias, 'junction')
      expect(() => service.exportTemplates([asset.id], alias)).toThrow(/内部数据目录/)
      expect(fs.readdirSync(folder)).toEqual([])
      expect(service.getEditSession(draftId).fileExists).toBe(false)
      const publicFolder = path.join(project.folder, '.workpack-exports')
      fs.mkdirSync(publicFolder)
      expect(service.exportTemplates([asset.id], publicFolder)).toBe(1)
    } finally { f.close() }
  })
  it('does not turn a missing template into another template through an export alias', () => {
    const f = fixture(), { service } = f
    try {
      const source = path.join(f.root, '确认单.docx')
      const add = (name: string) => {
        service.saveLibraryFile({ name, purpose: '' })
        const template = service.listTemplates().find(t => t.name === name)!
        fs.writeFileSync(source, name)
        service.importLibraryFile(template.id, [source])
        return service.listTemplates().find(t => t.id === template.id)!.assets[0]
      }
      const missing = add('原模板'), other = add('其他模板')
      const original = path.join(service.templateRoot, missing.path)
      fs.unlinkSync(original)
      const alias = path.join(f.root, '导出位置')
      fs.symlinkSync(path.dirname(original), alias, 'junction')
      expect(service.exportTemplates([other.id], alias)).toBe(1)
      expect(fs.existsSync(original)).toBe(false)
      expect(fs.readFileSync(path.join(alias, '确认单 (1).docx'), 'utf8')).toBe('其他模板')
      expect(service.listTemplates().find(t => t.name === '原模板')!.assets[0].exists).toBe(false)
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
      const project = f.service.saveProject({ name: '收件', customer: '客户', contact: '', owner: '张三', note: '' })
      const root = f.service.projectPath(project)
      const queue = (kind: string, relative: string, digit: string) => {
        const token = `${digit.repeat(8)}-1111-4111-8111-111111111111`
        const payload = { root, relative, token }
        f.service.db.prepare('INSERT INTO pending_operations VALUES (?, ?, ?)').run(token, kind, JSON.stringify(payload))
        const staged = path.join(root, '.workpack-delete-' + token)
        fs.writeFileSync(staged, 'original')
        return staged
      }
      const restore = queue('restore-deleted-file', 'restore.docx', '1')
      const cleanup = queue('cleanup-deleted-file', 'current.docx', '2')
      const current = path.join(root, 'current.docx')
      fs.writeFileSync(current, 'promoted')
      const reopened = new WorkPackService(path.join(f.root, 'data'), undefined, { projectRoot: f.projects })
      try {
        expect(fs.readFileSync(path.join(root, 'restore.docx'), 'utf8')).toBe('original')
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
  it('preserves an existing project folder and keeps the system error out of the display message', () => {
    const f = fixture()
    try {
      fs.mkdirSync(path.join(f.projects, '已用目录'))
      const input = { name: '已用目录', customer: '甲', contact: '', owner: '张', note: '' }
      expect(() => f.service.saveProject(input)).toThrow(expect.objectContaining({
        message: '项目目录下已有同名文件或文件夹，请更换项目名称。',
        cause: expect.objectContaining({ code: 'EEXIST' })
      }))
      expect(fs.readdirSync(path.join(f.projects, '已用目录'))).toEqual([])
      expect(f.service.snapshot().projects).toEqual([])
    } finally { f.close() }
  })
})
