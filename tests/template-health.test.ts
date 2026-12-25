import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WorkPackService } from '../src/main/service'
import { matchesTemplateHealth, templateFileHealth } from '../src/renderer/src/template-health'
import { templateLibrary } from '../src/renderer/src/template-library'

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

describe('模板文件表头', () => {
  const categories = [{ id: 'a', name: '交付' }, { id: 'b', name: '发货' }, { id: 'c', name: '验收' }]
  const files = [
    { id: '1', name: '发货单10', purpose: 'VIP', categoryId: 'a', ...template(true) },
    { id: '2', name: '签收单', purpose: '', categoryId: null, ...template() },
    { id: '3', name: '运单', purpose: 'VIP', categoryId: 'b', ...template(true, false) },
    { id: '4', name: '发货单2', purpose: 'VIP', categoryId: 'a', ...template(false) }
  ]
  it('分类按拼音排列，组内保持原序，未分类始终置底', () => {
    const view = templateLibrary(files, categories, '', null, 'all', null)
    expect(view.rows.map(f => f.id)).toEqual(['3', '1', '4', '2'])
    expect(view.sort).toEqual({ column: 'category', direction: 'ascending' })
    const reverse = templateLibrary(files, categories, '', null, 'all', { column: 'category', direction: 'descending' })
    expect(reverse.rows.map(f => f.id)).toEqual(['1', '4', '3', '2'])
    expect(files.map(f => f.id)).toEqual(['1', '2', '3', '4'])
    expect(templateLibrary(files, categories, '', 'a', 'all', null).sort).toBeNull()
  })
  it('分类和状态菜单统计其他条件下的数量，空分类仍可管理', () => {
    const view = templateLibrary(files, categories, 'ＶＩＰ 0.docx', 'a', 'unavailable', null)
    expect(view.rows.map(f => f.id)).toEqual(['4'])
    expect(view.categoryOptions.map(c => [c.id, c.count])).toEqual([[null, 2], ['', 0], ['b', 1], ['a', 1], ['c', 0]])
    expect(view.healthCounts).toEqual({ all: 2, unavailable: 1, available: 1, empty: 0 })
  })
  it('名称按自然顺序排序，失效优先时区分部分失效和未导入', () => {
    const byName = templateLibrary(files, categories, '', 'a', 'all', { column: 'name', direction: 'ascending' })
    expect(byName.rows.map(f => f.id)).toEqual(['4', '1'])
    const byHealth = templateLibrary(files, categories, '', null, 'all', { column: 'health', direction: 'ascending' })
    expect(byHealth.rows.map(f => f.id)).toEqual(['4', '3', '2', '1'])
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
