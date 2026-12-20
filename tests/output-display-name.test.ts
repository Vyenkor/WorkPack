import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { WorkPackService } from '../src/main/service'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

describe('output display names', () => {
  it('keeps file bytes, version identity and metadata when renaming and adding versions', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-display-name-'))
    roots.push(root)
    const projects = path.join(root, 'projects')
    fs.mkdirSync(projects)
    const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot: projects })
    try {
      const projectId = service.saveProject({ name: '项目', customer: '客户', contact: '', owner: '负责人', note: '' })
      service.createLibraryEvent({ projectId, templateIds: [], name: '事项', date: '2026-12-20', owner: '' })
      const event = service.snapshot().projects[0].events[0]
      service.saveItem({ eventId: event.id, name: '文件项', note: '' })
      const itemId = service.snapshot().projects[0].events[0].items[0].id
      const outputId = randomUUID()
      const add = (fileName: string, content: string, version: number, id: string, displayName?: string) => {
        const file = path.join(root, fileName)
        fs.writeFileSync(file, content)
        const sha256 = createHash('sha256').update(content).digest('hex')
        service.recordOutput(file, { projectId, itemId, outputId: id, version, sha256, imported: true,
          confirmation: displayName === undefined ? undefined : { tasks: [], displayName } })
      }
      for (const invalid of ['  ', '无效\n名称', '超'.repeat(101)]) {
        expect(() => add('原稿.docx', '第一版', 1, outputId, invalid)).toThrow()
      }
      expect(service.snapshot().outputs).toHaveLength(0)
      add('原稿.docx', '第一版', 1, outputId, '  客户核对原件  ')
      expect(service.snapshot().outputs[0]).toMatchObject({ name: '客户核对原件', fileName: '原稿.docx' })
      expect(() => add('新稿.pdf', '第二版', 2, outputId, '误改名称')).toThrow('只能为新增产出')
      expect(service.snapshot().outputs[0].versions).toHaveLength(1)
      const first = service.snapshot().outputs[0].versions[0]
      service.recordOutputFinal({ outputId, versionId: first.id, expectedFinalId: null }, first.sha256)
      service.setOutputStages({ versionId: first.id, expectedRevision: 0, stages: ['signed'] })
      const sessionId = randomUUID()
      service.createEditSession({ id: sessionId, projectId, eventId: event.id, itemId, sourceKind: 'output',
        sourceId: outputId, outputId, fileName: '原稿.docx', draftPath: `.workpack/editing/${sessionId}/原稿.docx`,
        editorId: 'system', initialSha256: first.sha256 })
      const draft = service.db.prepare('SELECT * FROM edit_sessions WHERE id=?').get(sessionId)
      const before = service.snapshot().outputs[0]
      service.renameOutput({ outputId, name: '  客户签收单  ' })
      const renamed = service.snapshot().outputs[0]
      expect(renamed).toMatchObject({ name: '客户签收单', fileName: before.fileName, currentVersion: 1, finalVersionId: first.id })
      expect(renamed.versions).toEqual(before.versions)
      service.renameOutput({ outputId, name: ' 客户签收单 ' })
      expect(service.snapshot().outputs[0].updatedAt).toBe(renamed.updatedAt)
      expect(service.db.prepare('SELECT * FROM edit_sessions WHERE id=?').get(sessionId)).toEqual(draft)
      service.deleteEditSessionRecord(sessionId)
      expect(fs.readFileSync(path.join(service.projectPath(projectId), renamed.path), 'utf8')).toBe('第一版')
      expect(() => service.renameOutput({ outputId, name: '  ' })).toThrow()
      expect(() => service.renameOutput({ outputId, name: '坏\n名称' })).toThrow()
      add('新稿.pdf', '第二版', 2, outputId)
      const other = randomUUID()
      add('另一份.docx', '独立文件', 1, other)
      service.renameOutput({ outputId: other, name: '客户签收单' })
      const outputs = service.snapshot().outputs
      expect(outputs.map(output => output.name)).toEqual(['客户签收单', '客户签收单'])
      expect(outputs[0]).toMatchObject({ currentVersion: 2, finalVersionId: first.id })
      expect(outputs[0].versions.find(version => version.id === first.id)).toMatchObject({ stages: ['signed'] })
      expect(fs.readFileSync(path.join(service.projectPath(projectId), outputs[0].path), 'utf8')).toBe('第二版')
    } finally { service.close() }
  })
})
