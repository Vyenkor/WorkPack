import { describe, expect, it } from 'vitest'
import { globalSearchResults } from '../src/shared/global-search'
import { findSearchTarget, type BusinessEvent, type Project } from '../src/shared/model'

function project(id: string): Project {
  const event: BusinessEvent = { id: 'e' + id, projectId: id, templateId: '', templateIds: [], name: '验收', date: '', owner: '',
    items: [{ id: 'i' + id, eventId: 'e' + id, name: '验收单', note: '', templateId: null,
      attachments: [{ id: 'a' + id, itemId: 'i' + id, name: '验收记录.pdf', path: '', exists: true, createdAt: '' }],
      tasks: [{ id: 't' + id, itemId: 'i' + id, name: '验收签字', done: false, position: 1 }] }] }
  return { id, name: '同名项目', customer: '客户' + id, contact: '', owner: '负责人', note: '', folder: '', folderExists: true, events: [event] }
}
describe('全局搜索结果', () => {
  const projects = [project('1'), project('2')]
  it('保留同名项目及事项，附带可区分的上下文并保持原首选顺序', () => {
    expect(globalSearchResults(projects, '同名').map(r => [r.key, r.context])).toEqual([
      ['project:1', '客户1 · 负责人'], ['project:2', '客户2 · 负责人']
    ])
    const results = globalSearchResults(projects, ' 验收 ')
    expect(results.map(r => r.kind)).toEqual(['event', 'event', 'item', 'attachment', 'item', 'attachment', 'task', 'task'])
    expect(results[0].event?.id).toBe(findSearchTarget(projects, '验收')?.event?.id)
    expect(results.find(r => r.key === 'task:t2')).toMatchObject({ matchedField: '待办', matchedText: '验收签字', context: '同名项目 · 客户2 · 负责人 · 验收 · 验收单' })
  })
  it('显示命中字段，支持附件、待办、大小写及空查询', () => {
    expect(globalSearchResults(projects, '客户2')[0]).toMatchObject({ kind: 'project', matchedField: '客户', matchedText: '客户2' })
    expect(globalSearchResults(projects, '.PDF').map(r => r.key)).toEqual(['attachment:a1', 'attachment:a2'])
    expect(globalSearchResults(projects, '签字').map(r => r.key)).toEqual(['task:t1', 'task:t2'])
    expect(globalSearchResults(projects, '  ')).toEqual([])
    expect(globalSearchResults(projects, '不存在')).toEqual([])
  })
  it('经办人可检索，同名事项只返回一次，优先匹配标题', () => {
    const p = project('3')
    p.events[0].owner = '张三'
    p.events.push({ ...p.events[0], name: '张三交接', id: 'second', items: [] })
    const matches = globalSearchResults([p], '张三')
    expect(matches.map(r => r.key)).toEqual(['event:second', 'event:e3'])
    expect(matches[1]).toMatchObject({ matchedField: '经办人', matchedText: '张三' })
  })
  it('同一项目内同名事项显示日期或标识', () => {
    const p = project('3')
    p.events[0].date = '2026-12-19'
    p.events.push({ ...p.events[0], id: 'second', date: '2026-12-20' })
    expect(globalSearchResults([p], '验收').filter(r => r.kind === 'event').map(r => r.context))
      .toEqual(['同名项目 · 2026-12-19', '同名项目 · 2026-12-20'])
  })
})
