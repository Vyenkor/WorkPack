import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WorkPackService } from '../src/main/service'
import { matchesTemplateHealth, templateFileHealth } from '../src/renderer/src/template-health'

const template = (...exists: boolean[]) => ({ assets: exists.map((present, index) => ({
  id: String(index), name: `${index}.docx`, path: `${index}.docx`, exists: present
})) })

describe('模板文件状态', () => {
  it('区分未导入、全部可用、部分失效和全部失效', () => {
    expect(templateFileHealth(template())).toBe('empty')
    expect(templateFileHealth(template(true, true))).toBe('available')
    expect(templateFileHealth(template(true, false))).toBe('partial')
    expect(templateFileHealth(template(false, false))).toBe('missing')
  })
  it('有失效文件包含混合和全部失效的模板', () => {
    const rows = [template(), template(true), template(false), template(true, false)]
    expect(rows.filter(row => matchesTemplateHealth(row, 'unavailable'))).toEqual(rows.slice(2))
    expect(rows.filter(row => matchesTemplateHealth(row, 'empty'))).toEqual([rows[0]])
    expect(rows.filter(row => matchesTemplateHealth(row, 'available'))).toEqual([rows[1]])
    expect(rows.filter(row => matchesTemplateHealth(row, 'all'))).toEqual(rows)
  })
})

it('只读模板文件状态，不扫描各项目的产出历史', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-template-check-'))
  const service = new WorkPackService(root, undefined, { projectRoot: path.join(root, 'projects') })
  try {
    service.saveLibraryFile({ name: '发货清单', purpose: '交付' })
    const file = path.join(root, '清单.docx')
    fs.writeFileSync(file, '交付用')
    const template = service.snapshot().templates[0]
    service.importLibraryFile(template.id, [file])
    const expected = service.snapshot().templates
    const listOutputs = vi.spyOn(service, 'listOutputs')
    expect(service.listTemplates()).toEqual(expected)
    expect(service.listTemplates()[0].assets[0].exists).toBe(true)
    fs.unlinkSync(path.join(root, 'templates', expected[0].assets[0].path))
    expect(service.listTemplates()[0].assets[0].exists).toBe(false)
    expect(listOutputs).not.toHaveBeenCalled()
    expect(fs.readFileSync(file, 'utf8')).toBe('交付用')
  } finally {
    service.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
