import { describe, expect, it } from 'vitest'
import type { BusinessEvent } from '../src/shared/model'
import { matchesProjectMatter } from '../src/renderer/src/project-matter-search'

const event: BusinessEvent = {
  id: 'e1', projectId: 'p1', templateId: '', templateIds: [], name: '设备验收', date: '', owner: '张三',
  linear: { externalId: 'external', identifier: 'OPS-123' },
  items: [{ id: 'i1', eventId: 'e1', name: '签收单', note: '', templateId: null, attachments: [],
    tasks: [{ id: 't1', itemId: 'i1', name: '客户签字', done: false, position: 1 }] }]
}

describe('项目事项搜索', () => {
  it('匹配事项、编号、经办人、文件项及待办，组合词共同匹配', () => {
    for (const query of ['设备', 'ops-123', 'ＯＰＳ-１２３', '张三', '签收单', '客户签字', '张三 签收单']) {
      expect(matchesProjectMatter(event, query)).toBe(true)
    }
    expect(matchesProjectMatter(event, '设备 不存在')).toBe(false)
    expect(matchesProjectMatter(event, '  ')).toBe(true)
  })
  it('无来源编号和文件项的事项仍可按名称搜索', () => {
    const local = { ...event, linear: undefined, items: [] }
    expect(matchesProjectMatter(local, '设备验收')).toBe(true)
    expect(matchesProjectMatter(local, 'OPS-123')).toBe(false)
  })
})
