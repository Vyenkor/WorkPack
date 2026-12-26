import { describe, expect, it } from 'vitest'
import { highlightSearchText } from '../src/renderer/src/search-highlight'
import { computed, reactive, ref } from 'vue'
import { createGlobalSearchIndex, globalSearchResults } from '../src/shared/global-search'
import { findSearchTarget, type BusinessEvent, type Project, type ProjectOutput, type OutputVersion } from '../src/shared/model'

function project(id: string): Project {
  const event: BusinessEvent = { id: 'e' + id, projectId: id, templateId: '', templateIds: [], name: '验收', date: '', owner: '',
    items: [{ id: 'i' + id, eventId: 'e' + id, name: '验收单', note: '', templateId: null,
      attachments: [{ id: 'a' + id, itemId: 'i' + id, name: '验收记录.pdf', path: '', exists: true, createdAt: '' }],
      tasks: [{ id: 't' + id, itemId: 'i' + id, name: '验收签字', done: false, position: 1 }] }] }
  return { id, name: '同名项目', customer: '客户' + id, contact: '', owner: '负责人', note: '', folder: '', folderExists: true, events: [event] }
}
describe('全局搜索结果', () => {
  const projects = [project('1'), project('2')]
  it('全角和半角混合查询可换序，普通关键词须在同一字段全部命中', () => {
    const p = project('3')
    p.name = 'Ａｌｐｈａ 测试项目'
    const search = createGlobalSearchIndex([p])
    expect(search(' 项目　 ALPHA  ')).toMatchObject([{ key: 'project:3', title: p.name }])
    expect(search('项目 beta')).toEqual([])
    expect(search('ＰＤＦ 验收')).toMatchObject([{ key: 'attachment:a3' }])
  })
  it('高亮合并交叠命中，保留原文中的连字、组合音标、全角字符和表情', () => {
    expect(highlightSearchText('ﬃ / e\u0301📄ＡＢＡＢＡ', ['fi', 'é', 'aba'])).toEqual([
      { text: 'ﬃ', matched: true }, { text: ' / ', matched: false }, { text: 'e\u0301', matched: true },
      { text: '📄', matched: false }, { text: 'ＡＢＡＢＡ', matched: true }
    ])
    expect(highlightSearchText('项目·项目', ['项目', '项目']).map(part => part.matched)).toEqual([true, false, true])
  })
  it('连续查询复用索引并在快照变化后更新结果', () => {
    const index = createGlobalSearchIndex(projects)
    for (const query of ['', ' 验收 ', '.PDF', '签字', '客户1', '不存在', '负责人']) {
      expect(index(query)).toEqual(globalSearchResults(projects, query))
    }
    const updated = project('1')
    updated.name = '新项目'
    updated.events[0].items[0].attachments[0].name = '新附件.pdf'
    const next = createGlobalSearchIndex([updated])
    expect(next('新项目').map(row => row.key)).toEqual(['project:1'])
    expect(next('新附件').map(row => row.key)).toEqual(['attachment:a1'])
    expect(next('同名项目')).toEqual([])
    expect(index('同名项目').map(row => row.key)).toEqual(['project:1', 'project:2'])
  })
  it('响应深层名称、待办和产出版本变化', () => {
    const state = reactive({ projects: [project('1')], outputs: [] as ProjectOutput[] })
    const query = ref('')
    const index = computed(() => createGlobalSearchIndex(state.projects, state.outputs))
    const results = computed(() => query.value ? index.value(query.value) : [])
    query.value = '验收记录'
    expect(results.value.map(row => row.key)).toEqual(['attachment:a1'])
    state.projects[0].events[0].items[0].attachments[0].name = '新附件.pdf'
    expect(results.value).toEqual([])
    query.value = '新附件'
    expect(results.value.map(row => row.key)).toEqual(['attachment:a1'])
    state.projects[0].events[0].items[0].tasks[0].name = '复核待办'
    query.value = '复核'
    expect(results.value.map(row => row.key)).toEqual(['task:t1'])
    state.outputs.push({
      id: 'o1', projectId: '1', eventId: 'e1', itemId: 'i1', attachmentId: null, name: '产出', fileName: '稿.pdf',
      path: '', sha256: '', currentVersion: 1, finalVersionId: null, exists: true, contentMismatch: false,
      pendingVersions: [], createdAt: '', updatedAt: '', versions: [{
        id: 'v1', outputId: 'o1', version: 1, attachmentId: null, fileName: '存储.pdf', originalName: '旧稿.pdf',
        path: '', sha256: '', exists: true, contentMismatch: false, status: 'confirmed', reversible: false, createdAt: ''
      }]
    })
    query.value = '旧稿'
    expect(results.value.map(row => row.key)).toEqual(['version:v1'])
    state.outputs[0].versions[0].originalName = '新稿.pdf'
    expect(results.value).toEqual([])
    query.value = '新稿'
    expect(results.value.map(row => row.key)).toEqual(['version:v1'])
  })
  it('按原名及产出名查找版本，标记归属和最终版并去除关联附件', () => {
    const version = (id: string, number: number, attachmentId: string | null): OutputVersion => ({
      id, outputId: 'o1', version: number, attachmentId, fileName: '存储名.pdf', originalName: number === 1 ? '签字原稿.pdf' : '最新稿.pdf',
      path: '', sha256: '', exists: true, contentMismatch: false, status: 'confirmed', reversible: false, createdAt: ''
    })
    const output: ProjectOutput = { id: 'o1', projectId: '1', eventId: 'e1', itemId: 'i1', attachmentId: 'a1',
      name: '交付产出', fileName: '最新稿.pdf', path: '', sha256: '', currentVersion: 2, finalVersionId: 'v1',
      exists: true, contentMismatch: false, versions: [version('v1', 1, 'a1'), version('v2', 2, null)], pendingVersions: [], createdAt: '', updatedAt: '' }
    const results = globalSearchResults(projects, '.pdf', [output])
    expect(results.map(r => r.key)).toEqual(['version:v1', 'version:v2', 'attachment:a2'])
    expect(results[0]).toMatchObject({ kind: 'output', title: '签字原稿.pdf', context: '同名项目 · 客户1 · 负责人 · 验收 · 验收单 · 交付产出 · V1 · 最终版' })
    expect(results[1].context).toContain('当前版')
    expect(globalSearchResults(projects, '交付产出', [output]).map(r => r.key)).toEqual(['version:v2'])
    const tagged = { ...output, versions: [{ ...output.versions[0], label: '初审定稿' }, output.versions[1]] }
    expect(globalSearchResults(projects, '初审', [tagged])).toMatchObject([
      { key: 'version:v1', matchedField: '版本标签', matchedText: '初审定稿' }
    ])
    expect(globalSearchResults(projects, '验收记录', [tagged]).map(r => r.key)).toEqual(['version:v1', 'attachment:a2'])
    const missing = { ...output, versions: [{ ...output.versions[0], status: 'missing' as const }, output.versions[1]] }
    expect(globalSearchResults(projects, '验收记录', [missing]).map(r => r.key)).toEqual(['attachment:a1', 'attachment:a2'])
    expect(globalSearchResults(projects, '签字原稿', [missing])[0].context).toContain('缺少原件')
    expect(globalSearchResults(projects, '签字原稿', [{ ...output, versions: [{ ...output.versions[0], status: 'deleted' }] }])).toEqual([])
  })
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
  it('单关键词保持首个字段命中和结果优先顺序', () => {
    const p = project('single')
    p.name = '验收项目'
    p.customer = '验收客户'
    p.owner = '验收负责人'
    p.events[0].name = '验收事项'
    p.events[0].owner = '验收经办人'
    p.events[0].items[0].name = '验收文件'
    p.events[0].items[0].attachments[0].name = '验收附件.pdf'
    p.events[0].items[0].tasks[0].name = '验收待办'

    expect(createGlobalSearchIndex([p])('验收').map(row => [row.key, row.matchedField, row.matchedText])).toEqual([
      ['project:single', '项目', '验收项目'],
      ['event:esingle', '事项', '验收事项'],
      ['item:isingle', '文件项', '验收文件'],
      ['attachment:asingle', '附件', '验收附件.pdf'],
      ['task:tsingle', '待办', '验收待办']
    ])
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
