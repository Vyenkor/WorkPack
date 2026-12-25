import { expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { WorkPackService } from '../src/main/service'
import type { OutputVersionDetails } from '../src/shared/model'

it('stores validated details per version and rolls back failed writes with the file and tasks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-version-details-'))
  const projects = path.join(root, 'projects')
  fs.mkdirSync(projects)
  const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot: projects })
  try {
    const projectId = service.saveProject({ name: '验收', customer: '客户', contact: '', owner: '负责人', note: '' })
    const eventId = service.createLibraryEvent({ projectId, name: '归档' })
    service.saveItem({ eventId, name: '确认单', note: '' })
    const fileItem = () => service.snapshot().projects[0].events[0].items[0]
    const itemId = fileItem().id
    const { id, name } = fileItem().tasks[0]
    const outputId = randomUUID()
    const file = path.join(root, '验收.docx')
    const write = (version: number, details?: OutputVersionDetails, expectedCurrentVersionId?: string, tasks: { id: string; name: string }[] = []) => {
      fs.writeFileSync(file, String(version))
      const sha256 = createHash('sha256').update(String(version)).digest('hex')
      service.recordOutput(file, { projectId, itemId, outputId, version, sha256, imported: true,
        confirmation: details ? { tasks, details, expectedCurrentVersionId } : undefined })
    }
    for (const [note, operator] of [['  ', '  '], ['错误\0说明', ''], ['字'.repeat(501), ''], ['', '名'.repeat(101)], ['', '换\n行']]) {
      expect(() => write(1, { note, operator })).toThrow()
    }
    service.db.exec(`CREATE TEMP TRIGGER reject_details BEFORE INSERT ON output_version_details
      BEGIN SELECT RAISE(ABORT, '无法保存版本说明'); END`)
    expect(() => write(1, { note: '初稿', operator: '张工' }, undefined, [{ id, name }])).toThrow('无法保存版本说明')
    expect(service.listOutputs()).toHaveLength(0)
    expect(fileItem().tasks[0].done).toBe(false)
    expect(fileItem().attachments).toHaveLength(0)
    expect(service.db.prepare('SELECT * FROM output_version_details').all()).toHaveLength(0)
    service.db.exec('DROP TRIGGER reject_details')
    write(1, { note: ' 客户意见\n已核对 ', operator: '' })
    const first = service.listOutputs()[0].versions[0]
    expect(first.details).toEqual({ note: '客户意见\n已核对', operator: '' })
    expect(first).not.toHaveProperty('stages')
    expect(() => write(2, { note: '过期', operator: '' }, randomUUID())).toThrow('当前产出版本已变化')
    write(2, { note: '', operator: ' 李工 ' }, first.id)
    write(3)
    const versions = service.listOutputs(eventId)[0].versions
    expect(versions.map(v => v.details)).toEqual([first.details, { note: '', operator: '李工' }, undefined])
    expect(fileItem().tasks[0].done).toBe(false)
    expect(service.db.prepare('SELECT * FROM output_version_details').all()).toHaveLength(2)
  } finally {
    service.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
