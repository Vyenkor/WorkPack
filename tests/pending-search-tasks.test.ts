import { describe, expect, it } from 'vitest'
import { computed, reactive } from 'vue'
import { createPendingSearchIndex, defaultPendingFilter, matchesPendingFilters, matchesPendingQuery, pendingKeywordTarget, type Item, type Project } from '../src/shared/model'

const item = (id: string, task: string, file: string, done = false): Item => ({
  id, eventId: 'e', name: '文件项' + id, note: '', templateId: null,
  tasks: [{ id: 'prepare' + id, itemId: id, name: '准备文件', done: true, position: 0 },
    { id: 'task' + id, itemId: id, name: task, done, position: 1 }],
  attachments: [{ id: 'file' + id, itemId: id, name: file, path: file, exists: true, createdAt: '' }]
})
const project: Project = { id: 'p', name: '项目甲', customer: '客户甲', contact: '', owner: '负责人', note: '', folder: '', folderExists: true,
  events: [{ id: 'e', projectId: 'p', templateId: '', templateIds: [], name: '交付', date: '', deadline: '2020-01-01', owner: '经办人',
    items: [item('1', '签字复核', 'Report.pdf'), item('2', '盖章审核', '合同.pdf', true)] }] }
const event = project.events[0]
const rows = event.items.map(item => ({ project, event, item }))
const query = (keyword: string) => ({ ...defaultPendingFilter(), status: 'all' as const, keyword })

describe('pending task and attachment search', () => {
  it('reuses row text for successive queries and keeps the original matches in display order', () => {
    const state = structuredClone(rows)
    let reads = 0
    const file = state[0].item.attachments[0]
    const filename = file.name
    Object.defineProperty(file, 'name', { get() { reads++; return filename } })
    const search = createPendingSearchIndex(state)
    for (const input of ['签字', '项目甲　ＲＥＰＯＲＴ ＰＤＦ', '盖章 合同', '待签字', '签字 盖章', '   ', '交付']) {
      const expected = rows.filter(row => matchesPendingQuery(row, query(input)))
      const found = search(input)
      expect(found.map(row => row.item.id)).toEqual(expected.map(row => row.item.id))
      found.forEach((row, i) => expect(row).toBe(state[rows.indexOf(expected[i])]))
    }
    expect(reads).toBe(1)
  })

  it('rebuilds the index when an attachment, task or selected scope changes', () => {
    const state = reactive(structuredClone(rows))
    const filters = reactive(defaultPendingFilter())
    const candidates = computed(() => state.filter(row => matchesPendingFilters(row, filters, '2026-12-20')))
    const search = computed(() => createPendingSearchIndex(candidates.value))
    const initial = search.value
    filters.keyword = '待签字'
    expect(search.value).toBe(initial)
    expect(search.value(filters.keyword)).toHaveLength(1)
    state[0].item.tasks[1].done = true
    expect(search.value(filters.keyword)).toHaveLength(0)
    state[0].item.attachments[0].exists = false
    expect(search.value('待准备文件 附件失效')).toHaveLength(1)
    state[0].item.attachments[0].name = '新名称.pdf'
    expect(search.value('report')).toHaveLength(0)
    expect(search.value('新名称')).toHaveLength(1)
    filters.projectId = 'another'
    expect(search.value('新名称')).toHaveLength(0)
  })

  it('combines terms within the same file row and ignores case and whitespace', () => {
    expect(matchesPendingQuery(rows[0], query(' 项目甲  交付 签字 REPORT '))).toBe(true)
    expect(matchesPendingQuery(rows[1], query('项目甲 交付 签字 REPORT'))).toBe(false)
    expect(rows.some(row => matchesPendingQuery(row, query('签字 盖章')))).toBe(false)
    expect(rows.some(row => matchesPendingQuery(row, query('签字 合同')))).toBe(false)
    expect(matchesPendingQuery(rows[0], query('待签字'))).toBe(true)
  })
  it('全角查询的附件命中和定位保持一致', () => {
    const keyword = '项目甲　ＲＥＰＯＲＴ ＰＤＦ'
    expect(matchesPendingQuery(rows[0], query(keyword))).toBe(true)
    expect(pendingKeywordTarget(rows[0], keyword)).toEqual({ kind: 'attachment', id: 'file1' })
    expect(matchesPendingQuery(rows[1], query(keyword))).toBe(false)
  })
  it('locates the matching task or attachment and leaves context-only searches at the item', () => {
    expect(pendingKeywordTarget(rows[0], '项目甲 签字')).toEqual({ kind: 'task', id: 'task1' })
    expect(pendingKeywordTarget(rows[1], '交付 合同')).toEqual({ kind: 'attachment', id: 'file2' })
    expect(pendingKeywordTarget(rows[0], '项目甲 交付')).toBeUndefined()
    expect(pendingKeywordTarget(rows[0], '盖章')).toBeUndefined()
  })
  it('respects completion and deadlines and includes missing attachment names', () => {
    rows[1].item.attachments[0].exists = false
    try {
      expect(matchesPendingQuery(rows[1], query('交付 附件失效'))).toBe(true)
      expect(pendingKeywordTarget(rows[1], '附件失效')).toEqual({ kind: 'attachment', id: 'file2' })
      expect(matchesPendingQuery(rows[1], { ...query('合同'), status: 'open', deadline: 'overdue' }, '2026-12-20')).toBe(true)
      expect(matchesPendingQuery(rows[1], { ...query('合同'), status: 'done' })).toBe(false)
    } finally { rows[1].item.attachments[0].exists = true }
    expect(matchesPendingQuery(rows[1], { ...query('盖章'), status: 'done' })).toBe(true)
    expect(matchesPendingQuery(rows[1], { ...query('盖章'), status: 'open' })).toBe(false)
    expect(matchesPendingQuery(rows[0], { ...query('签字'), deadline: 'today' }, '2026-12-20')).toBe(false)
  })
})
