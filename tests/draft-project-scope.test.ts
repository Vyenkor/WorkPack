import { describe, expect, it } from 'vitest'
import type { EditSession, Project } from '../src/shared/model'
import { projectFilterOptions } from '../src/renderer/src/project-filter-options'
import { draftRows } from '../src/renderer/src/draft-inbox'

const project = (id: string, name: string, customer: string): Project => ({
  id, name, customer, contact: '', owner: '', note: '', folder: '', folderExists: true,
  events: [{ id: 'event-' + id, projectId: id, templateId: '', templateIds: [], name: '验收', date: '', owner: '',
    items: [{ id: 'item-' + id, eventId: 'event-' + id, name: '签收', note: '', templateId: null, tasks: [], attachments: [] }] }]
})
const session = (id: string, projectId: string, updatedAt: string, modified = false): EditSession => ({
  id, projectId, eventId: 'event-' + projectId, itemId: 'item-' + projectId, sourceKind: 'template', sourceId: '', outputId: null,
  fileName: '签收.docx', draftPath: '', draftFullPath: '', editorId: 'system', initialSha256: '', currentSha256: '',
  modified, locked: false, fileExists: true, extraFiles: [], createdAt: '', updatedAt
})

describe('草稿项目筛选', () => {
  const projects = [project('p1', '设备', '甲'), project('p2', '设备', '乙'), project('p3', '设备', '甲')]
  const sessions = [session('s1', 'p1', '2026-01-01', true), session('s2', 'p2', '2026-01-03'), session('s3', 'p3', '2026-01-02', true)]

  it('同名项目按客户及编号区分', () => {
    expect(projectFilterOptions(projects)).toEqual([
      { id: 'p1', label: '设备 · 甲 · p1' }, { id: 'p2', label: '设备 · 乙' }, { id: 'p3', label: '设备 · 甲 · p3' }
    ])
  })
  it('同客户同名项目用尾号区分，尾号重复时保留完整编号', () => {
    const ids = ['a-12345678', 'b-87654321', 'c-87654321']
    expect(projectFilterOptions(ids.map(id => project(id, '设备', '甲')))).toEqual([
      { id: ids[0], label: '设备 · 甲 · 12345678' },
      { id: ids[1], label: '设备 · 甲 · b-87654321' },
      { id: ids[2], label: '设备 · 甲 · c-87654321' }
    ])
  })
  it('按空白分词后跨项目、事项、稿件与状态匹配，保留项目范围', () => {
    expect(draftRows(projects, sessions, '验收　ＤＯＣＸ  设备 修改').map(row => row.session.id)).toEqual(['s3', 's1'])
    expect(draftRows(projects, sessions, '设备 修改', 'p2')).toEqual([])
    const extra = { ...sessions[0], extraFiles: ['ＡＢＣ.docx'] }
    expect(draftRows(projects, [extra], 'abc 签收 另存件')).toHaveLength(1)
  })
  it('按编号组合状态搜索并保持更新时间顺序', () => {
    expect(draftRows(projects, sessions, '').map(row => row.session.id)).toEqual(['s2', 's3', 's1'])
    expect(draftRows(projects, sessions, '草稿已修改', 'p1').map(row => row.session.id)).toEqual(['s1'])
    expect(draftRows(projects, sessions, '草稿已修改', 'p2')).toEqual([])
    expect(draftRows(projects, sessions, '验收', 'p3').map(row => row.session.id)).toEqual(['s3'])
    expect(draftRows(projects.slice(1), sessions, '', 'p1')).toEqual([])
  })
})
