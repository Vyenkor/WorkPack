import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { listRetainedCopies, retainedCopyFolder } from '../src/main/retained-copies'
import { WorkPackService } from '../src/main/service'
import { sortedOutputs, defaultOutputLibraryFilters, filterOutputLibrary, groupOutputLibrary, formatOutputUpdatedAt, outputLocalDay, outputDateRangeError, outputEventOptions, outputHistoryEntries, outputLibraryActionState, outputProjectCounts, outputSearchMatch, type OutputLibraryRow } from '../src/renderer/src/output-library'
import { recentActivity, summarizePending } from '../src/renderer/src/workbench'
import { gaps, progress, type Project, type ProjectOutput, type OutputVersion } from '../src/shared/model'

describe('file library and event checklists', () => {
  it('lists versions by number and identifies current, final and available files', () => {
    const version = (number: number, extra: Partial<OutputVersion> = {}): OutputVersion => ({
      id: `v${number}`, outputId: 'output', version: number, attachmentId: null,
      fileName: `stored-${number}.docx`, originalName: `original-${number}.docx`,
      path: '', sha256: '', exists: true, contentMismatch: false, status: 'confirmed',
      reversible: false, createdAt: '2026-12-01T00:00:00Z', ...extra
    })
    const output = { currentVersion: 3, finalVersionId: 'v1',
      versions: [version(1), version(2, { status: 'missing' }), version(3), version(4, { status: 'deleted' })] } as ProjectOutput
    const history = outputHistoryEntries(output)
    expect(history.map(v => v.version)).toEqual([3, 2, 1])
    expect(history[0]).toMatchObject({ current: true, final: false, canOpen: true, canExport: true })
    expect(history[1]).toMatchObject({ canOpen: false, canExport: false, warning: '缺少原件' })
    expect(history[2]).toMatchObject({ name: 'original-1.docx', final: true })
    const current = (overrides: Partial<OutputVersion>) => outputHistoryEntries({
      ...output, versions: [version(3, { archived: true, ...overrides })]
    })[0]
    expect(current({ exists: false })).toMatchObject({ canOpen: false, canExport: true, warning: '文件失效' })
    expect(current({ contentMismatch: true })).toMatchObject({ canOpen: false, canExport: true, warning: '本地内容不一致' })
    expect(current({ archiveMissing: true })).toMatchObject({ canOpen: true, canExport: false, warning: '版本库不可用' })
  })
  it('counts distinct files per pending group and drops stale actions after undo or deletion', () => {
    expect(summarizePending([{ gaps: ['待审核', '待审核', '待签字'] }, { gaps: ['待签字'] }, { gaps: [] }]))
      .toEqual([{ label: '待签字', count: 2 }, { label: '待审核', count: 1 }])
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-activity-'))
    const projectRoot = path.join(root, 'projects')
    fs.mkdirSync(projectRoot)
    const data = path.join(root, 'data')
    let service = new WorkPackService(data, undefined, { projectRoot })
    try {
      const projectId = service.saveProject({ name: '交付', customer: '客户', owner: '甲', contact: '', note: '' })
      service.saveLibraryFile({ name: '清单', categoryId: null, purpose: '' })
      const eventId = service.createLibraryEvent({ projectId, templateIds: [service.snapshot().templates[0].id], name: '验收', date: '', owner: '甲' })
      const item = service.snapshot().projects[0].events[0].items[0]
      service.saveDocumentTask({ itemId: item.id, name: '复核' })
      const id = service.snapshot().projects[0].events[0].items[0].tasks[1].id
      service.setDocumentTaskDone({ id, done: true })
      service.close()
      service = new WorkPackService(data, undefined, { projectRoot })
      expect(recentActivity(service.snapshot()).map(row => row.icon).sort()).toEqual(['check', 'cube', 'event'])
      service.setDocumentTaskDone({ id, done: false })
      expect(recentActivity(service.snapshot()).some(row => row.icon === 'check')).toBe(false)
      service.deleteEvent(eventId)
      expect(recentActivity(service.snapshot()).map(row => row.icon)).toEqual(['cube'])
    } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
  })

  it('starts empty without touching the previous database, copies selected files, and keeps each checklist independent', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-library-'))
    const data = path.join(root, 'data'), projects = path.join(root, 'projects')
    fs.mkdirSync(projects)
    fs.mkdirSync(data)
    fs.writeFileSync(path.join(data, 'workpack.sqlite'), 'old business data')
    const oldBytes = fs.readFileSync(path.join(data, 'workpack.sqlite'))
    const service = new WorkPackService(data, undefined, { projectRoot: projects })
    try {
      expect(service.snapshot().templates).toEqual([])
      service.saveLibraryCategory({ name: '发货前准备' })
      const category = service.snapshot().categories![0]
      service.saveLibraryFile({ name: '发货清单', purpose: '核对货物', categoryId: category.id })
      service.saveLibraryFile({ name: '签收表', purpose: '确认收货', categoryId: category.id })
      const files = service.snapshot().templates
      expect(files.map(file => file.purpose)).toEqual(['核对货物', '确认收货'])
      const source = path.join(root, '发货清单.docx')
      fs.writeFileSync(source, 'template')
      service.importLibraryFile(files[0].id, [source])
      const projectId = service.saveProject({ name: '项目甲', customer: '客户', contact: '', owner: '张三', note: '', })
      const eventId = service.createLibraryEvent({ projectId, templateIds: files.map(file => file.id), name: '第一批发货', date: '2026-11-04', owner: '张三' })
      const event = service.snapshot().projects[0].events[0]
      expect(event.id).toBe(eventId)
      expect(event.items.map(item => item.name)).toEqual(['发货清单', '签收表'])
      expect(event.items[0].attachments).toEqual([])
      expect(event.items[1].attachments).toEqual([])
      expect(event.items[0].tasks?.map(task => task.name)).toEqual(['准备文件'])
      expect(() => service.setDocumentTaskDone({ id: event.items[0].tasks![0].id, done: true })).toThrow('请先添加文件')
      expect(() => service.setDocumentTaskDone({ id: event.items[1].tasks![0].id, done: true })).toThrow('请先添加文件')
      service.importAttachments(event.items[0].id, [source])
      service.setDocumentTaskDone({ id: event.items[0].tasks![0].id, done: true })
      service.saveDocumentTask({ itemId: event.items[0].id, name: '签字' })
      const updated = service.snapshot().projects[0].events[0]
      expect(updated.items[0].tasks).toHaveLength(2)
      expect(updated.items[1].tasks).toHaveLength(1)
      expect(gaps(updated.items[0])).toContain('待签字')
      expect(progress(updated.items).percent).toBe(33)
      fs.unlinkSync(path.join(service.snapshot().projects[0].folder, updated.items[0].attachments[0].path))
      expect(service.snapshot().projects[0].events[0].items[0].tasks![0].done).toBe(false)
      expect(progress(service.snapshot().projects[0].events[0].items).percent).toBe(0)
      service.deleteLibraryCategory(category.id)
      expect(service.snapshot().templates[0].categoryId).toBeNull()
      expect(fs.readFileSync(path.join(data, 'workpack.sqlite'))).toEqual(oldBytes)
    } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
  })

  it('adds missed templates when editing a matter and rolls back file copies and date changes on failure', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-library-'))
    const projects = path.join(root, 'projects')
    fs.mkdirSync(projects)
    const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot: projects })
    try {
      const names = ['原模板', '补选模板', '失效模板']
      for (const name of names) service.saveLibraryFile({ name, purpose: '核对货物' })
      const templates = service.snapshot().templates
      const [original, added, broken] = names.map(name => templates.find(template => template.name === name)!)
      for (const template of [original, added, broken]) {
        const source = path.join(root, `${template.name}.docx`)
        fs.writeFileSync(source, template.name)
        service.importLibraryFile(template.id, [source])
      }
      const projectId = service.saveProject({ name: '项目甲', customer: '客户', contact: '', owner: '张三', note: '' })
      const eventId = service.createLibraryEvent({ projectId, templateIds: [original.id], name: '发货', date: '2026-11-04', owner: '张三' })
      const getEvent = () => service.snapshot().projects[0].events[0]
      const originalItem = getEvent().items[0]
      expect(originalItem.attachments).toEqual([])
      service.importAttachments(originalItem.id, [path.join(root, '原模板.docx')])
      service.setDocumentTaskDone({ id: originalItem.tasks[0].id, done: true })
      const folder = service.projectPath(projectId)
      const previousDir = path.join(folder, '事项', `2026-11-04_${eventId}`)
      const newDir = path.join(folder, '事项', `2026-11-05_${eventId}`)
      const brokenAsset = service.snapshot().templates.find(template => template.id === broken.id)!.assets[0]
      fs.unlinkSync(path.join(service.templateRoot, brokenAsset.path))
      const update = { id: eventId, projectId, name: '补齐后的发货', owner: '李四', date: '2026-11-05' }
      expect(() => service.updateEvent({ ...update, addTemplateIds: [added.id, broken.id] })).toThrow('模板文件已失效：失效模板')
      expect(getEvent()).toMatchObject({ name: '发货', date: '2026-11-04', templateIds: [original.id] })
      expect(fs.existsSync(newDir)).toBe(false)
      expect(fs.readdirSync(previousDir)).toEqual([originalItem.id])

      service.updateEvent({ ...update, addTemplateIds: [added.id] })
      service.updateEvent({ ...update, addTemplateIds: [added.id] })
      const updated = getEvent()
      expect(updated).toMatchObject({ name: update.name, date: update.date, owner: update.owner, templateIds: [original.id, added.id] })
      expect(updated.items).toHaveLength(2)
      expect(updated.items[0]).toMatchObject({ id: originalItem.id, tasks: [{ id: originalItem.tasks[0].id, done: true }] })
      expect(updated.items[1]).toMatchObject({ templateId: added.id, attachments: [], tasks: [{ name: '准备文件', done: false }] })
      expect(fs.existsSync(previousDir)).toBe(false)
      const movedCopy = path.join(folder, updated.items[0].attachments[0].path)
      expect(path.dirname(path.dirname(movedCopy))).toBe(newDir)
      expect(fs.readFileSync(movedCopy, 'utf8')).toBe('原模板')
    } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
  })

  it('releases a library file after its last matter item is removed and keeps the default task name fixed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-library-'))
    const data = path.join(root, 'data'), projects = path.join(root, 'projects')
    fs.mkdirSync(projects)
    let service = new WorkPackService(data, undefined, { projectRoot: projects })
    try {
      service.saveLibraryFile({ name: '发货清单', purpose: '核对货物' })
      service.saveLibraryFile({ name: '签收表', purpose: '确认收货' })
      const [fileA, fileB] = service.snapshot().templates
      const projectId = service.saveProject({ name: '项目甲', customer: '客户', contact: '', owner: '张三', note: '' })
      const eventId = service.createLibraryEvent({ projectId, templateIds: [fileA.id, fileB.id], name: '第一批发货', date: '2026-11-04', owner: '张三' })
      const otherEventId = service.createLibraryEvent({ projectId, templateIds: [fileA.id], name: '第二批发货', date: '2026-11-05', owner: '张三' })
      const created = service.snapshot().projects[0]
      const first = created.events.find(event => event.id === eventId)!
      expect(first.items.map(item => item.templateId)).toEqual([fileA.id, fileB.id])
      expect(() => service.deleteLibraryFile(fileA.id)).toThrow('文件已被事项使用，不能删除')
      service.db.exec('ALTER TABLE items DROP COLUMN template_id')
      service.close()
      service = new WorkPackService(data, undefined, { projectRoot: projects })
      const reopened = service.snapshot().projects[0]
      const event = reopened.events.find(item => item.id === eventId)!
      const other = reopened.events.find(item => item.id === otherEventId)!
      expect(event.items.map(item => item.templateId)).toEqual([fileA.id, fileB.id])
      const linked = event.items[0]
      const kept = event.items[1]
      service.saveItem({ id: linked.id, eventId, name: '改过的发货清单', note: '核对货物' })
      expect(() => service.saveDocumentTask({ id: kept.tasks[0].id, itemId: kept.id, name: '归档' })).toThrow('准备文件是默认待办，不能修改')
      service.saveDocumentTask({ itemId: kept.id, name: '签字' })
      const extra = service.snapshot().projects[0].events.find(item => item.id === eventId)!.items[1].tasks.find(task => task.name === '签字')!
      expect(() => service.saveDocumentTask({ id: extra.id, itemId: kept.id, name: '准备文件' })).toThrow('准备文件已自动加入清单')
      expect(() => service.deleteDocumentTask(kept.tasks[0].id)).toThrow('准备文件是默认待办')
      service.saveItem({ eventId, name: '补充说明', note: '' })
      const manual = service.snapshot().projects[0].events.find(item => item.id === eventId)!.items.find(item => item.name === '补充说明')!
      service.deleteItem(manual.id)
      expect(() => service.deleteLibraryFile(fileA.id)).toThrow('文件已被事项使用，不能删除')
      service.deleteItem(linked.id)
      expect(service.snapshot().projects[0].events.find(item => item.id === eventId)!.templateIds).toEqual([fileB.id])
      expect(service.snapshot().projects[0].events.find(item => item.id === eventId)!.templateId).toBe(fileB.id)
      expect(() => service.deleteLibraryFile(fileA.id)).toThrow('文件已被事项使用，不能删除')
      service.deleteItem(other.items[0].id)
      service.deleteLibraryFile(fileA.id)
      expect(service.snapshot().templates.map(file => file.id)).toEqual([fileB.id])
      expect(() => service.deleteLibraryFile(fileB.id)).toThrow('文件已被事项使用，不能删除')
      service.deleteItem(kept.id)
      service.deleteLibraryFile(fileB.id)
      expect(service.snapshot().templates).toEqual([])
    } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
  })
})

describe('output file library', () => {
  const first: OutputLibraryRow = {
    id: 'one', name: '签收单', projectId: 'alpha', projectName: '项目甲', customer: ' 客户甲 ',
    eventId: 'alpha-delivery', eventName: '交付', currentVersion: 2,
    exists: true, contentMismatch: false, archiveMissing: false, supported: true
  }
  const outputs: OutputLibraryRow[] = [
    first,
    { ...first, id: 'two', eventId: 'alpha-archive', eventName: '归档' },
    { ...first, id: 'three', projectId: 'beta', projectName: '项目乙', eventId: 'beta-delivery' },
    { ...first, id: 'four', projectId: 'gamma', projectName: '项目丙', customer: '客户丙', eventId: 'gamma-delivery' }
  ]

  it('disables open and edit actions when the file or its history is unusable', () => {
    expect(outputLibraryActionState(first)).toEqual({ canOpen: true, canEdit: true, warning: '' })
    expect(outputLibraryActionState({ ...first, exists: false })).toMatchObject({ canOpen: false, canEdit: false })
    expect(outputLibraryActionState({ ...first, contentMismatch: true })).toMatchObject({ canOpen: false, canEdit: false })
    expect(outputLibraryActionState({ ...first, archiveMissing: true })).toMatchObject({ canOpen: true, canEdit: false })
    expect(outputLibraryActionState({ ...first, supported: false })).toMatchObject({ canOpen: false, canEdit: false })
  })

  it('sorts names naturally and places undated files last without mutating the default order', () => {
    const rows = [{ ...first, name: '清单10', updatedAt: '' }, { ...first, name: '清单2', updatedAt: '2026-01-01' }]
    expect(sortedOutputs(rows, { column: 'name', direction: 'ascending' })).toEqual([rows[1], rows[0]])
    expect(sortedOutputs(rows, { column: 'updatedAt', direction: 'descending' })).toEqual([rows[1], rows[0]])
    expect(sortedOutputs(rows, null).map(row => row.name)).toEqual(['清单10', '清单2'])
  })

  it('filters by final selection independently of the current version and file availability', () => {
    const assigned = { ...first, final: { id: 'v1', version: 1, canExport: false } }
    const rows = [assigned, ...outputs.slice(1)]
    const filters = defaultOutputLibraryFilters()
    expect(filterOutputLibrary(rows, { ...filters, finalStatus: 'assigned' })).toEqual([assigned])
    expect(filterOutputLibrary(rows, { ...filters, finalStatus: 'unset', projectId: first.projectId })).toEqual([outputs[1]])
    expect(filterOutputLibrary(rows, { ...filters, finalStatus: 'assigned', keyword: '客户丙' })).toEqual([])
    expect(filterOutputLibrary(rows, filters)).toEqual(rows)
  })

  it('combines the project, customer keyword and matter filters', () => {
    const filters = defaultOutputLibraryFilters()
    expect(filterOutputLibrary(outputs, filters)).toEqual(outputs)
    expect(filterOutputLibrary(outputs, { ...filters, projectId: 'alpha' }).map(row => row.id)).toEqual(['one', 'two'])
    expect(filterOutputLibrary(outputs, { ...filters, keyword: '客户甲' }).map(row => row.id)).toEqual(['one', 'two', 'three'])
    expect(filterOutputLibrary(outputs, { ...filters, eventId: 'alpha-delivery' })).toEqual([first])
    const scope = { projectId: 'alpha', eventId: 'alpha-delivery' }
    expect(filterOutputLibrary(outputs, scope)).toEqual([first])
    expect(filterOutputLibrary(outputs, { ...scope, keyword: '客户丙' })).toEqual([])
    expect(filterOutputLibrary([], scope)).toEqual([])
  })

  it('counts project options with the event filter that remains after switching projects', () => {
    function project(id: string, name: string): Project {
      return { id, name, customer: '', contact: '', owner: '', note: '', folder: '', folderExists: true,
        events: [{ id: `${id}-delivery`, name: '交付', projectId: id, templateId: '', templateIds: [], date: '', owner: '', items: [] }] }
    }
    const projects = [project('alpha', '项目甲'), project('beta', '项目乙'), project('gamma', '项目丙')]
    const counts = outputProjectCounts(outputs, projects, { ...defaultOutputLibraryFilters(), projectId: 'alpha', eventId: 'alpha-delivery' })
    expect(counts.get('alpha')).toBe(1)
    expect(counts.get('beta')).toBe(1)
    expect(counts.get('gamma')).toBe(1)
    expect(counts.get('')).toBe(1)
  })

  it('组合归属和原文件名搜索时，所有文件关键词须匹配同一版', () => {
    const files = [{ version: 2, name: '已盖章.pdf' }, { version: 1, name: 'Ｄｒａｆｔ-A.docx' }]
    const row = { ...first, files }
    const search = (keyword: string) => filterOutputLibrary([row], { ...defaultOutputLibraryFilters(), keyword })
    expect(search('客户甲　ＤＯＣＸ  draft 项目甲')).toEqual([{ ...row, matchedFile: files[1] }])
    expect(search('客户甲 交付 签收')).toEqual([row])
    expect(search('盖章 draft')).toEqual([])
    const originalTitle = { ...row, name: 'Draft-A' }
    expect(outputSearchMatch(originalTitle, ['draft', 'pdf']).files).toEqual([])
    expect(outputSearchMatch({ ...originalTitle, files: [...files, { version: 3, name: '终稿.docx' }] },
      ['项目甲', 'draft', 'docx']).files).toEqual([files[1]])
    expect(search('客户乙 draft')).toEqual([])
    expect(outputSearchMatch(row, ['客户甲', 'docx', 'draft']).files).toEqual([files[1]])
    expect(outputSearchMatch(row, ['项目甲']).files).toEqual([])
  })

  it('finds one current row by a past file name and respects project, customer and matter filters', () => {
    const files = [{ version: 2, name: '客户签字.PDF' }, { version: 1, name: 'Draft-A.docx' }]
    const rows = [{ ...first, files }, ...outputs.slice(1)]
    const search = (keyword: string) => filterOutputLibrary(rows, { ...defaultOutputLibraryFilters(), keyword })
    expect(search('  DRAFT-a.  ')).toEqual([{ ...rows[0], matchedFile: files[1] }])
    expect(filterOutputLibrary([{ ...rows[0], projectName: 'Draft 项目' }], { ...defaultOutputLibraryFilters(), keyword: 'Draft' })[0].matchedFile).toEqual(files[1])
    expect(search('.pdf')).toEqual([{ ...rows[0], matchedFile: files[0] }])
    expect(search('签收单')).toEqual(rows)
    expect(search('归档')).toEqual([rows[1]])
    expect(search('项目乙')).toEqual([rows[2]])
    expect(search('客户丙')).toEqual([rows[3]])
    expect(search('  ')).toEqual(rows)
    expect(filterOutputLibrary(rows, { projectId: 'beta', eventId: '', keyword: 'Draft' })).toEqual([])
    expect(rows[0]).not.toHaveProperty('matchedFile')
  })

  it('scopes identically named matters by project and customer', () => {
    function project(id: string, name: string, customer: string): Project {
      return { id, name, customer, contact: '', owner: '', note: '', folder: '', folderExists: true,
        events: [{ id: `${id}-delivery`, name: '交付', projectId: id, templateId: '', templateIds: [], date: '', owner: '', items: [] }] }
    }
    const projects = [project('alpha', '项目甲', ' 客户甲 '), project('beta', '项目乙', '客户乙')]
    expect(outputEventOptions(projects, { projectId: '', customer: '' })).toEqual([
      { id: 'alpha-delivery', name: '项目甲 · 交付' }, { id: 'beta-delivery', name: '项目乙 · 交付' }
    ])
    expect(outputEventOptions(projects, { projectId: '', customer: '客户乙' })).toEqual([{ id: 'beta-delivery', name: '项目乙 · 交付' }])
    expect(outputEventOptions(projects, { projectId: 'alpha', customer: '客户甲' })).toEqual([{ id: 'alpha-delivery', name: '交付' }])
    expect(outputEventOptions(projects, { projectId: 'alpha', customer: '客户乙' })).toEqual([])
  })
})

describe('legacy template reference cleanup', () => {
  it.each(['renamed item', 'renamed template', 'duplicate names', 'already upgraded'])(
    'releases unresolved references after deleting %s without releasing another matter', scenario => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-links-'))
      const projects = path.join(root, 'projects'), data = path.join(root, 'data')
      fs.mkdirSync(projects)
      let service = new WorkPackService(data, undefined, { projectRoot: projects })
      try {
        service.saveLibraryFile({ name: '发货单', purpose: '' })
        service.saveLibraryFile({ name: scenario === 'duplicate names' ? '发货单' : '签收单', purpose: '' })
        const files = service.snapshot().templates
        const projectId = service.saveProject({ name: '项目', customer: '客户', owner: '经办', contact: '', note: '' })
        const input = { projectId, templateIds: files.map(file => file.id), name: '发货', date: '2026-11-05', owner: '经办' }
        const eventId = service.createLibraryEvent(input)
        const first = service.snapshot().projects[0].events[0]
        if (scenario === 'renamed template') service.saveLibraryFile({ id: files[0].id, name: '新版发货单', purpose: '' })
        if (scenario === 'renamed item' || scenario === 'already upgraded') service.saveItem({ id: first.items[0].id, eventId, name: '第一批发货单', note: '' })
        service.db.exec('ALTER TABLE items DROP COLUMN template_id')
        service.close()
        service = new WorkPackService(data, undefined, { projectRoot: projects })
        if (scenario === 'already upgraded') {
          service.close()
          service = new WorkPackService(data, undefined, { projectRoot: projects })
        }
        expect(service.snapshot().projects[0].events[0].items[0].templateId).toBeNull()
        const otherId = service.createLibraryEvent({ ...input, name: '另一个事项', templateIds: [files[0].id] })
        expect(() => service.deleteLibraryFile(files[0].id)).toThrow('文件已被事项使用')
        service.deleteItem(first.items[0].id)
        if (scenario !== 'duplicate names') expect(service.snapshot().projects[0].events.find(event => event.id === eventId)!.templateIds).toEqual([files[1].id])
        expect(() => service.deleteLibraryFile(files[1].id)).toThrow('文件已被事项使用')
        service.deleteItem(first.items[1].id)
        const empty = service.snapshot().projects[0].events.find(event => event.id === eventId)!
        expect(empty.templateIds).toEqual([])
        expect(empty.templateId).toBe('')
        service.deleteLibraryFile(files[1].id)
        expect(() => service.deleteLibraryFile(files[0].id)).toThrow('文件已被事项使用')
        service.deleteItem(service.snapshot().projects[0].events.find(event => event.id === otherId)!.items[0].id)
        service.deleteLibraryFile(files[0].id)
      } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
    })

  it('repairs references already left behind in an empty matter on startup', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-links-'))
    const projects = path.join(root, 'projects'), data = path.join(root, 'data')
    fs.mkdirSync(projects)
    let service = new WorkPackService(data, undefined, { projectRoot: projects })
    try {
      service.saveLibraryFile({ name: '发货单', purpose: '' })
      const file = service.snapshot().templates[0]
      const projectId = service.saveProject({ name: '项目', customer: '客户', owner: '经办', contact: '', note: '' })
      service.createLibraryEvent({ projectId, templateIds: [file.id], name: '发货', date: '2026-11-05', owner: '经办' })
      service.db.exec('DELETE FROM items') // Reproduce residue left by the previous build.
      service.close()
      service = new WorkPackService(data, undefined, { projectRoot: projects })
      expect(service.snapshot().projects[0].events[0].templateIds).toEqual([])
      service.deleteLibraryFile(file.id)
      expect(service.snapshot().templates).toEqual([])
    } finally { service.close(); fs.rmSync(root, { recursive: true, force: true }) }
  })
})

const row = (id: string, projectId: string, customer: string, eventId: string): OutputLibraryRow => ({
  id, name: id, projectId, projectName: '同名项目', customer, eventId, eventName: '同名事项',
  currentVersion: 3, exists: true, contentMismatch: false, archiveMissing: false, supported: true
})
const rows = [row('甲', 'p1', ' 客户甲 ', 'e1'), row('乙', 'p2', '客户乙', 'e2'), row('丙', 'p1', '客户甲', 'e1'), row('丁', 'p3', '', 'e3')]

describe('产出分组', () => {
  it('按项目和事项标识区分同名记录并保留当前版本', () => {
    for (const by of ['project', 'event'] as const) {
      const groups = groupOutputLibrary(rows, by)
      expect(groups.map(group => group.rows.map(row => row.id))).toEqual([['甲', '丙'], ['乙'], ['丁']])
      expect(groups[0].rows[0].currentVersion).toBe(3)
      expect(new Set(groups.map(group => group.label)).size).toBe(3)
      expect(groups[1].label).toBe(by === 'event' ? '同名项目 · 同名事项（2）' : '同名项目（2）')
    }
  })
  it('筛选后分组且切换分组不修改原数据', () => {
    const filters = { projectId: 'p1', eventId: 'e1' }
    const filtered = filterOutputLibrary(rows, filters)
    expect(groupOutputLibrary(filtered, 'none')[0].rows).toEqual(filtered)
    expect(groupOutputLibrary(filtered, 'event')[0].rows).toEqual(filtered)
    expect(filters).toEqual({ projectId: 'p1', eventId: 'e1' })
    expect(rows).toHaveLength(4)
  })
})

describe('保留稿件', () => {
  it('按项目列举非活动会话的普通文件并校验定位范围', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-retained-'))
    try {
      const project = path.join(root, '甲')
      const other = path.join(root, '乙')
      fs.mkdirSync(project)
      fs.mkdirSync(other)
      const id = randomUUID(), active = randomUUID()
      const editing = path.join(project, '.workpack', 'editing')
      expect(await listRetainedCopies(project, new Set())).toEqual([])
      const deep = path.join(editing, id, '深层', '子目录')
      fs.mkdirSync(deep, { recursive: true })
      fs.writeFileSync(path.join(deep, '另存.docx'), '保留')
      for (const name of ['~$锁.docx', '临时.tmp', '.hidden']) fs.writeFileSync(path.join(deep, name), '')
      fs.mkdirSync(path.join(editing, active))
      fs.writeFileSync(path.join(editing, active, '活动.docx'), '')
      fs.mkdirSync(path.join(editing, '.commit-' + randomUUID()))
      fs.writeFileSync(path.join(editing, '.commit-' + randomUUID()), '')
      try { fs.symlinkSync(path.join(deep, '另存.docx'), path.join(deep, '链接.docx'), 'file') }
      catch (error) { if (!['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error }
      const relative = id + '/深层/子目录/另存.docx'
      const activeIds = new Set([active])
      expect(await listRetainedCopies(project, activeIds)).toEqual([{ relative, name: '另存.docx', bytes: 6, modifiedAt: expect.any(Number) }])
      expect(await listRetainedCopies(other, activeIds)).toEqual([])
      fs.mkdirSync(path.join(other, '.workpack'))
      fs.writeFileSync(path.join(other, '.workpack', 'editing'), '无效目录')
      await expect(listRetainedCopies(other, activeIds)).rejects.toMatchObject({
        message: '无法读取保留稿件目录，请检查项目文件夹。',
        cause: expect.objectContaining({ code: 'ENOTDIR' })
      })
      expect(retainedCopyFolder(project, activeIds, relative)).toBe(deep)
      expect(() => retainedCopyFolder(other, activeIds, relative)).toThrow()
      expect(() => retainedCopyFolder(project, activeIds, active + '/活动.docx')).toThrow()
      expect(() => retainedCopyFolder(project, activeIds, id + '/../另存.docx')).toThrow()
      expect(() => retainedCopyFolder(project, activeIds, id + '/深层/子目录/~$锁.docx')).toThrow()
      expect(() => retainedCopyFolder(project, activeIds, id + '/深层/子目录/链接.docx')).toThrow()
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})

describe('产出更新时间', () => {
  it('按本地自然日含首尾筛选并与搜索、分组组合', () => {
    const at = (day: number, hour: number, minute: number) => new Date(2026, 11, day, hour, minute).toISOString()
    const timed = [
      { ...rows[0], updatedAt: at(18, 23, 59) },
      { ...rows[1], updatedAt: at(19, 0, 0) },
      { ...rows[2], updatedAt: at(20, 23, 59) },
      { ...rows[3], updatedAt: at(21, 0, 0) }
    ]
    const filters = { ...defaultOutputLibraryFilters(), updatedFrom: '2026-12-19', updatedTo: '2026-12-20' }
    expect(filterOutputLibrary(timed, filters).map(row => row.id)).toEqual(['乙', '丙'])
    expect(filterOutputLibrary(timed, { ...filters, updatedFrom: '', updatedTo: '2026-12-18' }).map(row => row.id)).toEqual(['甲'])
    expect(filterOutputLibrary(timed, { ...filters, updatedTo: '', keyword: '丙' }).map(row => row.id)).toEqual(['丙'])
    expect(groupOutputLibrary(filterOutputLibrary(timed, filters), 'project').flatMap(group => group.rows)).toHaveLength(2)
    expect(outputLocalDay(at(19, 0, 0))).toBe('2026-12-19')
    expect(formatOutputUpdatedAt(at(19, 9, 5))).toBe('2026-12-19 09:05')
    expect(formatOutputUpdatedAt('invalid')).toBe('—')
    expect(outputDateRangeError({ ...filters, updatedFrom: '2026-12-21' })).toBe('开始日期不能晚于结束日期。')
    expect(filterOutputLibrary(timed, { ...filters, updatedFrom: '2026-12-21' })).toEqual([])
  })
})
