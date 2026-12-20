import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fileFingerprint, WorkPackService } from '../src/main/service'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-staged-draft-'))
  roots.push(root)
  const projects = path.join(root, 'projects'), data = path.join(root, 'data')
  fs.mkdirSync(projects)
  const open = () => new WorkPackService(data, undefined, { projectRoot: projects })
  const service = open()
  const projectId = service.saveProject({ name: '项目', customer: '客户', owner: '负责人', contact: '', note: '' })
  const project = service.projectPath(projectId)
  fs.mkdirSync(path.join(project, '.workpack', 'editing'), { recursive: true })
  const stage = () => {
    const result = service.beginStagedDraft(projectId, '签收.docx')
    fs.writeFileSync(result.file, '暂存内容')
    const sha = createHash('sha256').update('暂存内容').digest('hex')
    service.markStagedDraft(result.operation, fileFingerprint(result.file)!, sha)
    return result
  }
  return { root, projects, project, projectId, service, open, stage }
}

describe('产出草稿暂存恢复', () => {
  it('正常完成只清理已核对的文件，保留未知文件和真实草稿', () => {
    const f = fixture()
    try {
      const staged = f.stage()
      const unknown = path.join(staged.directory, '另存件.docx')
      const draft = path.join(f.project, '.workpack', 'editing', '真实草稿.docx')
      fs.writeFileSync(unknown, '另存件'); fs.writeFileSync(draft, '草稿')
      f.service.finishStagedDraft(staged.operation)
      expect(fs.existsSync(staged.file)).toBe(false)
      expect(fs.readFileSync(unknown, 'utf8')).toBe('另存件')
      expect(fs.readFileSync(draft, 'utf8')).toBe('草稿')
    } finally { f.service.close() }
  })

  it('重启清理已登记的完整暂存，保留复制中断和未登记旧目录', () => {
    const f = fixture()
    const staged = f.stage()
    const incomplete = f.service.beginStagedDraft(f.projectId, '未完成.docx')
    fs.writeFileSync(incomplete.file, '部分内容')
    const unknown = path.join(f.project, '.workpack', 'editing', '.commit-unknown')
    fs.mkdirSync(unknown); fs.writeFileSync(path.join(unknown, '原稿.docx'), '原稿')
    f.service.close()
    const reopened = f.open()
    try {
      expect(fs.existsSync(staged.directory)).toBe(false)
      expect(fs.readFileSync(incomplete.file, 'utf8')).toBe('部分内容')
      expect(fs.readFileSync(path.join(unknown, '原稿.docx'), 'utf8')).toBe('原稿')
    } finally { reopened.close() }
  })

  it.each(['替换', '修改', '硬链接'])('重启保留%s后的文件', scenario => {
    const f = fixture()
    const staged = f.stage()
    const external = path.join(f.root, '外部.docx')
    if (scenario === '修改') fs.writeFileSync(staged.file, '用户修改')
    else {
      fs.renameSync(staged.file, external)
      if (scenario === '硬链接') fs.linkSync(external, staged.file)
      else fs.writeFileSync(staged.file, '暂存内容')
    }
    f.service.close()
    const reopened = f.open()
    try {
      expect(fs.readFileSync(staged.file, 'utf8')).toBe(scenario === '修改' ? '用户修改' : '暂存内容')
      if (scenario !== '修改') expect(fs.readFileSync(external, 'utf8')).toBe('暂存内容')
    } finally { reopened.close() }
  })

  it('项目重新定位后按项目标记核对暂存目录', () => {
    const f = fixture()
    const staged = f.stage()
    const moved = path.join(f.root, '移走的项目')
    fs.renameSync(f.project, moved)
    f.service.relocateProject(f.projectId, moved)
    f.service.close()
    const reopened = f.open()
    try {
      expect(fs.existsSync(path.join(moved, path.relative(f.project, staged.directory)))).toBe(false)
    } finally { reopened.close() }
  })

  it('暂存目录被链接替换时保留链接目标', () => {
    const f = fixture()
    const staged = f.stage()
    const original = staged.directory + '-original', outside = path.join(f.root, '外部目录')
    fs.renameSync(staged.directory, original)
    fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, '签收.docx'), '外部文件')
    fs.symlinkSync(outside, staged.directory, 'junction')
    f.service.close()
    const reopened = f.open()
    try {
      expect(fs.readFileSync(path.join(outside, '签收.docx'), 'utf8')).toBe('外部文件')
      expect(fs.readFileSync(path.join(original, '签收.docx'), 'utf8')).toBe('暂存内容')
    } finally { reopened.close() }
  })
})
