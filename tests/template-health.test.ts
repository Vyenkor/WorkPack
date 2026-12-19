import { describe, expect, it } from 'vitest'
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
