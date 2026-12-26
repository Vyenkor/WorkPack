import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditSessionManager } from '../src/main/edit-session'
import { EditorDetector } from '../src/main/editor-detector'
import { fileFingerprint, WorkPackService } from '../src/main/service'

const roots: string[] = []
afterEach(async () => {
  // Git leaves read-only objects on Windows. Use the same cleanup as the edit session tests.
  for (const root of roots.splice(0)) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 3 })
})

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

  it('项目离线时保留恢复记录，重新连接后只清理已登记的暂存件', () => {
    const f = fixture()
    const stage = f.stage()
    const extra = path.join(stage.directory, '另存稿.docx')
    fs.writeFileSync(extra, '另存内容')
    const offline = path.join(f.root, '离线')
    f.service.close()
    fs.renameSync(f.project, offline)
    const pending = (service: WorkPackService) =>
      service.db.prepare('SELECT id FROM pending_operations WHERE id=?').get(stage.operation)
    const unavailable = f.open()
    try {
      expect(pending(unavailable)).toEqual({ id: stage.operation })
    } finally { unavailable.close() }

    fs.renameSync(offline, f.project)
    const recovered = f.open()
    try {
      expect(pending(recovered)).toBeUndefined()
      expect(fs.existsSync(stage.file)).toBe(false)
      expect(fs.readFileSync(extra, 'utf8')).toBe('另存内容')
    } finally { recovered.close() }
  })

  it('文件指纹仍匹配但登记摘要不一致时保留暂存件', () => {
    const f = fixture()
    try {
      const staged = f.stage()
      f.service.db.prepare("UPDATE pending_operations SET payload=json_set(payload, '$.sha256', ?) WHERE id=?")
        .run('0'.repeat(64), staged.operation)
      f.service.finishStagedDraft(staged.operation)
      expect(fs.readFileSync(staged.file, 'utf8')).toBe('暂存内容')
    } finally { f.service.close() }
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

describe('项目内暂存草稿发布', () => {
  it.each(['成功', '回滚', '暂存被改写', '稿件被改写', '发布文件被替换'])('%s', async scenario => {
    const f = fixture()
    const { service, projectId } = f
    const manager = new EditSessionManager(service, new EditorDetector({ openWithSystem: async () => {} }))
    try {
      const eventId = service.createLibraryEvent({ projectId, name: '交付' })
      service.saveItem({ eventId, name: '签收', note: '' })
      const itemId = service.snapshot().projects[0].events[0].items[0].id
      const source = path.join(f.root, '签收.docx')
      fs.writeFileSync(source, '初稿')
      await manager.history.importFile(itemId, null, source)
      const output = service.listOutputs()[0]
      const draft = await manager.startOutputEdit({ outputId: output.id })
      fs.writeFileSync(draft.draftFullPath, '修订')
      const target = path.join(service.outputWriteDirectory(itemId), '定稿.docx')
      let staged = ''
      const record = service.recordOutput.bind(service)
      let inode = 0n
      vi.spyOn(service, 'recordOutput').mockImplementation((...args) => {
        staged = args[0]
        inode = fs.statSync(staged, { bigint: true }).ino
        if (scenario === '暂存被改写') fs.writeFileSync(staged, '外部修改')
        return record(...args)
      })
      if (scenario === '稿件被改写') {
        const mark = service.markStagedDraft.bind(service)
        vi.spyOn(service, 'markStagedDraft').mockImplementation((...args) => {
          mark(...args)
          fs.writeFileSync(draft.draftFullPath, '继续编辑')
        })
      }
      if (scenario === '发布文件被替换') {
        const unlink = fs.unlinkSync
        vi.spyOn(fs, 'unlinkSync').mockImplementation(file => {
          unlink(file)
          if (file === staged) {
            fs.renameSync(target, path.join(f.root, '已移走.docx'))
            fs.writeFileSync(target, '外部修改')
          }
        })
      }
      if (scenario === '回滚') {
        service.db.exec("CREATE TEMP TRIGGER abort_save BEFORE INSERT ON output_versions BEGIN SELECT RAISE(ABORT,'写入失败'); END")
        vi.spyOn(service, 'finishStagedDraft').mockImplementationOnce(() => {})
      }
      const copy = vi.spyOn(service, 'copyFile')
      const save = manager.commit({ sessionId: draft.id, targetName: '定稿.docx' })
      if (scenario === '成功') {
        await save
        const file = service.outputPath(output.id)
        expect(fs.statSync(file, { bigint: true }).ino).toBe(inode)
        expect(fs.statSync(file).nlink).toBe(1)
        expect(fs.readFileSync(file, 'utf8')).toBe('修订')
        expect(fs.existsSync(path.dirname(staged))).toBe(false)
      } else {
        await expect(save).rejects.toThrow(scenario === '回滚' ? '写入失败' : '变化')
        expect(fs.readFileSync(draft.draftFullPath, 'utf8')).toBe(scenario === '稿件被改写' ? '继续编辑' : '修订')
        expect(fs.readFileSync(service.outputPath(output.id), 'utf8')).toBe('初稿')
        if (scenario === '发布文件被替换') expect(fs.readFileSync(target, 'utf8')).toBe('外部修改')
        else expect(fs.existsSync(target)).toBe(false)
        if (scenario === '暂存被改写') expect(fs.readFileSync(staged, 'utf8')).toBe('外部修改')
        if (scenario === '回滚') {
          manager.close()
          service.close()
          const reopened = f.open()
          try {
            expect(fs.existsSync(path.dirname(staged))).toBe(false)
            expect(fs.readFileSync(draft.draftFullPath, 'utf8')).toBe('修订')
          } finally { reopened.close() }
        }
      }
      expect(copy).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
      if (service.db.open) { manager.close(); service.close() }
    }
  }, 30_000)
})
