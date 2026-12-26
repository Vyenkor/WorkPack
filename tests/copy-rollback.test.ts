import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { WorkPackService } from '../src/main/service'

let root: string, service: WorkPackService, itemId: string, sources: string[]
let first: string
let interrupt: ((target: string) => void) | undefined

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-copy-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  first = ''
  interrupt = undefined
  service = new WorkPackService(path.join(root, 'data'), (source, target, flags) => {
    if (interrupt) {
      if (first) {
        interrupt(String(target))
        throw new Error('第二份复制失败')
      }
      first = String(target)
    }
    fs.copyFileSync(source, target, flags)
  }, { projectRoot })
  const projectId = service.saveProject({ name: '签收', customer: '甲', contact: '', owner: '乙', note: '' })
  const eventId = service.createLibraryEvent({ projectId, name: '交付' })
  service.saveItem({ eventId, name: '回执', note: '' })
  itemId = service.snapshot().projects[0].events[0].items[0].id
  sources = ['第一份.docx', '第二份.docx'].map(name => {
    const file = path.join(root, name)
    fs.writeFileSync(file, '原稿')
    return file
  })
})

afterEach(() => {
  service.close()
  fs.rmSync(root, { recursive: true, force: true })
})

it.each(['edit', 'replace', 'hard link'])('keeps a changed attachment on rollback: %s', change => {
  const replacement = path.join(root, '另存件.docx')
  fs.writeFileSync(replacement, '原稿')
  interrupt = () => {
    if (change === 'edit') {
      fs.writeFileSync(first, '改稿')
      fs.utimesSync(first, new Date(0), new Date(0))
    } else {
      fs.renameSync(first, path.join(root, '已归档.docx'))
      if (change === 'replace') fs.renameSync(replacement, first)
      else {
        fs.chmodSync(replacement, 0o444)
        fs.linkSync(replacement, first)
      }
    }
  }
  try {
    expect(() => service.importAttachments(itemId, sources)).toThrow(/第二份复制失败.*保留.*第一份[.]docx/)
    expect(fs.readFileSync(first, 'utf8')).toBe(change === 'edit' ? '改稿' : '原稿')
    if (change === 'hard link') expect(fs.statSync(replacement).mode & 0o200).toBe(0)
    expect(service.snapshot().projects[0].events[0].items[0].attachments).toEqual([])
  } finally {
    if (fs.existsSync(replacement)) fs.chmodSync(replacement, 0o600)
  }
})

it.each(['unchanged', 'moved'])('rolls back an interrupted import and prunes empty directories: %s', change => {
  const moved = path.join(root, '已归档.docx')
  interrupt = () => {
    if (change === 'moved') fs.renameSync(first, moved)
  }
  expect(() => service.importAttachments(itemId, sources)).toThrow(/^第二份复制失败$/)
  expect(fs.existsSync(path.dirname(first))).toBe(false)
  if (change === 'moved') expect(fs.readFileSync(moved, 'utf8')).toBe('原稿')
  expect(service.snapshot().projects[0].events[0].items[0].attachments).toEqual([])
})

it.each(['folder', 'junction'])('keeps a moved copy and the replacement at its old directory: %s', change => {
  const moved = path.join(root, '已转移')
  interrupt = () => {
    fs.renameSync(path.dirname(first), moved)
    if (change === 'junction') fs.symlinkSync(moved, path.dirname(first), 'junction')
    else fs.mkdirSync(path.dirname(first))
  }
  expect(() => service.importAttachments(itemId, sources)).toThrow(/第二份复制失败.*保留/)
  if (change === 'junction') expect(fs.lstatSync(path.dirname(first)).isSymbolicLink()).toBe(true)
  else expect(fs.readdirSync(path.dirname(first))).toEqual([])
  expect(fs.readFileSync(path.join(moved, '第一份.docx'), 'utf8')).toBe('原稿')
})

it('can clean up its own read-only copy without changing the source mode', () => {
  fs.chmodSync(sources[0], 0o444)
  interrupt = () => {}
  try {
    expect(() => service.importAttachments(itemId, sources)).toThrow(/^第二份复制失败$/)
    expect(fs.existsSync(path.dirname(first))).toBe(false)
    expect(fs.statSync(sources[0]).mode & 0o200).toBe(0)
  } finally { fs.chmodSync(sources[0], 0o600) }
})

it('keeps a file at the failed destination when exporting templates and reports its path', () => {
  for (const source of sources) {
    service.saveLibraryFile({ name: path.basename(source), purpose: '' })
    service.importLibraryFile(service.listTemplates().at(-1)!.id, [source])
  }
  const ids = service.listTemplates().map(template => template.assets[0].id)
  const folder = path.join(root, '导出')
  fs.mkdirSync(folder)
  interrupt = target => fs.writeFileSync(target, '其他文件')
  expect(() => service.exportTemplates(ids, folder)).toThrow(/第二份复制失败.*保留.*第二份[.]docx/)
  expect(fs.existsSync(first)).toBe(false)
  expect(fs.readFileSync(path.join(folder, '第二份.docx'), 'utf8')).toBe('其他文件')
})
