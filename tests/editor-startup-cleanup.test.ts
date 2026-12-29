import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EditSessionManager } from '../src/main/edit-session'
import { EditorDetector } from '../src/main/editor-detector'
import { listRetainedCopies } from '../src/main/retained-copies'
import { WorkPackService } from '../src/main/service'

let root: string, folder: string, itemId: string, source: string
let service: WorkPackService, manager: EditSessionManager

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-editor-startup-'))
  const projectRoot = path.join(root, '项目')
  fs.mkdirSync(projectRoot)
  service = new WorkPackService(path.join(root, '数据'), undefined, { projectRoot })
  const original = path.join(root, '原稿.docx')
  fs.writeFileSync(original, '模板')
  service.saveLibraryFile({ name: '资料', purpose: '' })
  const templateId = service.listTemplates()[0].id
  service.importLibraryFile(templateId, [original])
  const projectId = service.saveProject({ name: '项目甲', customer: '甲', owner: '张', contact: '', note: '' })
  service.createLibraryEvent({ projectId, templateIds: [templateId], name: '交付' })
  const snapshot = service.snapshot()
  folder = snapshot.projects[0].folder
  itemId = snapshot.projects[0].events[0].items[0].id
  source = path.join(service.templateRoot, snapshot.templates[0].assets[0].path)
})

afterEach(() => {
  vi.restoreAllMocks()
  manager?.close()
  service.close()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

it.each(['unchanged', 'save as', 'edited', 'replaced', 'directory', 'collision', 'after copy'])('only removes the unchanged copy on failed launch: %s', async mode => {
  let file = '', keep = ''
  const detector = new EditorDetector({ openWithSystem: async draft => {
    file = draft
    const directory = path.dirname(file)
    if (mode === 'save as') {
      keep = path.join(directory, '另存', '提交稿.docx')
      fs.mkdirSync(path.dirname(keep))
    } else if (mode !== 'unchanged' && mode !== 'after copy') {
      keep = file
      if (mode === 'replaced') fs.renameSync(file, path.join(root, '移动的原稿.docx'))
      if (mode === 'directory') {
        fs.renameSync(directory, path.join(root, '原目录'))
        fs.mkdirSync(directory)
      }
    }
    if (keep && mode !== 'after copy') fs.writeFileSync(keep, '用户新增')
    throw new Error('启动失败')
  } })
  manager = new EditSessionManager(service, detector)
  if (mode === 'collision' || mode === 'after copy') {
    const copy = fs.promises.copyFile
    vi.spyOn(fs.promises, 'copyFile').mockImplementationOnce(async (from, to, flags) => {
      file = keep = String(to)
      if (mode === 'collision') fs.writeFileSync(keep, '用户新增', { flag: 'wx' })
      await copy(from, to, flags)
      if (mode === 'after copy') fs.writeFileSync(keep, '用户新增')
    })
  }
  const start = manager.startTemplateEdit({ itemId })
  await expect(start).rejects.toThrow(mode === 'collision' ? /EEXIST/ : /启动失败/)
  expect(file).not.toBe('')
  expect(service.listEditSessions()).toEqual([])
  expect(fs.readFileSync(source, 'utf8')).toBe('模板')
  if (mode === 'unchanged') expect(fs.existsSync(path.dirname(file))).toBe(false)
  else {
    await expect(start).rejects.toThrow('保留稿件')
    if (mode === 'save as') expect(fs.existsSync(file)).toBe(false)
    expect(fs.readFileSync(keep, 'utf8')).toBe('用户新增')
    const retained = await listRetainedCopies(folder, new Set())
    expect(retained.map(row => row.name)).toEqual([path.basename(keep)])
  }
})

it('does not remove a draft still listed after a failed database cleanup', async () => {
  let opened = ''
  const detector = new EditorDetector({ openWithSystem: async file => {
    opened = file
    throw new Error('启动失败')
  } })
  manager = new EditSessionManager(service, detector)
  vi.spyOn(service, 'deleteEditSessionRecord').mockImplementationOnce(() => { throw new Error('数据库繁忙') })
  await expect(manager.startTemplateEdit({ itemId })).rejects.toThrow('请在文件库的「草稿」中核对')
  expect(service.listEditSessions()).toHaveLength(1)
  expect(fs.readFileSync(opened, 'utf8')).toBe('模板')
})

it('keeps a successfully opened draft when its notification cannot be delivered', async () => {
  let opened = ''
  const detector = new EditorDetector({ openWithSystem: async file => { opened = file } })
  manager = new EditSessionManager(service, detector, () => { throw new Error('窗口已关闭') })
  const session = await manager.startTemplateEdit({ itemId })
  expect(fs.readFileSync(opened, 'utf8')).toBe('模板')
  expect(service.getEditSession(session.id).draftPath).toBe(session.draftPath)
})
