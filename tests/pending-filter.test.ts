import { describe, expect, it } from 'vitest'
import { defaultPendingFilter, gaps, groupPendingRows, matchesCompletionFilter, matchesPendingDeadline, matchesPendingQuery, matchesProjectTargetDate, normalizePendingViewState, parsePendingViewState, progress, projectComplete, type Item, type Project } from '../src/shared/model'

const item = (done = false, exists = false): Item => ({ id: 'item', eventId: 'event', name: '发货清单', note: '', templateId: null, attachments: exists ? [{ id: 'attachment', itemId: 'item', name: '清单.docx', path: 'a', exists, createdAt: '' }] : [], tasks: [{ id: 'task', itemId: 'item', name: '准备文件', done, position: 0 }] })
const project = (): Project => ({ id: 'project', name: '项目甲', customer: '客户甲', contact: '', owner: '负责人', note: '', folder: '/tmp/project', folderExists: true, events: [{ id: 'event', projectId: 'project', templateId: '', templateIds: [], name: '第一批', date: '2026-11-04', owner: '经办甲', items: [item()] }] })

describe('current pending view', () => {
  it('filters project targets by local day and uses actual gaps for overdue', () => {
    const today = '2028-12-31'
    const p = { ...project(), targetDate: '2028-12-30' }
    expect(matchesProjectTargetDate(p, 'overdue', today)).toBe(true)
    p.events[0].items = [item(true, true)]
    expect(matchesProjectTargetDate(p, 'overdue', today)).toBe(false)
    expect(matchesProjectTargetDate({ ...p, targetDate: today }, 'today', today)).toBe(true)
    expect(matchesProjectTargetDate({ ...p, targetDate: today }, 'next7', today)).toBe(false)
    expect(matchesProjectTargetDate({ ...p, targetDate: '2029-01-07' }, 'next7', today)).toBe(true)
    expect(matchesProjectTargetDate({ ...p, targetDate: '2029-01-08' }, 'next7', today)).toBe(false)
    expect(matchesProjectTargetDate({ ...p, targetDate: '', plannedStart: today }, 'unset', today)).toBe(true)
    expect(matchesProjectTargetDate({ ...p, targetDate: '' }, 'all', today)).toBe(true)
  })
  it('defaults to unfinished files and preserves explicitly saved status choices', () => {
    const p = project(), event = p.events[0]
    const rows = [item(), item(true, true)].map(item => ({ project: p, event, item }))
    expect(rows.filter(row => matchesPendingQuery(row, defaultPendingFilter()))).toEqual([rows[0]])
    for (const raw of [null, '{}', 'invalid json', { filter: { status: 'invalid' } }]) {
      expect(parsePendingViewState(raw).filter.status).toBe('open')
    }
    for (const status of ['all', 'open', 'done'] as const) {
      expect(parsePendingViewState({ filter: { status }, groupBy: 'owner' })).toMatchObject({ filter: { status }, groupBy: 'owner' })
    }
  })
  it('filters local calendar deadlines across years and excludes completed files from overdue', () => {
    const today = '2028-12-31'
    expect(matchesPendingDeadline('2028-12-30', true, 'overdue', today)).toBe(true)
    expect(matchesPendingDeadline('2028-12-30', false, 'overdue', today)).toBe(false)
    expect(matchesPendingDeadline(today, true, 'today', today)).toBe(true)
    expect(matchesPendingDeadline(today, true, 'next7', today)).toBe(false)
    expect(matchesPendingDeadline('2029-01-01', true, 'next7', today)).toBe(true)
    expect(matchesPendingDeadline('2029-01-07', true, 'next7', today)).toBe(true)
    expect(matchesPendingDeadline('2029-01-08', true, 'next7', today)).toBe(false)
    expect(matchesPendingDeadline('', true, 'unset', today)).toBe(true)
    expect(matchesPendingDeadline(undefined, true, 'today', today)).toBe(false)
    const p = project(), event = { ...p.events[0], deadline: '2028-12-30' }
    const row = { project: p, event, item: event.items[0] }
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), deadline: 'overdue', owner: '经办甲' }, today)).toBe(true)
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), deadline: 'overdue', owner: '其他' }, today)).toBe(false)
  })
  it('persists deadline filters and defaults older or invalid preferences', () => {
    expect(parsePendingViewState({ filter: { status: 'all' } }).filter.deadline).toBe('all')
    expect(parsePendingViewState({ filter: { deadline: 'invalid' } }).filter.deadline).toBe('all')
    expect(parsePendingViewState(JSON.stringify({ filter: { deadline: 'next7' } })).filter.deadline).toBe('next7')
  })
  it('filters projects by completion', () => {
    for (const complete of [true, false]) {
      expect(matchesCompletionFilter(complete, 'all')).toBe(true)
      expect(matchesCompletionFilter(complete, 'done')).toBe(complete)
      expect(matchesCompletionFilter(complete, 'open')).toBe(!complete)
    }
  })
  it('completes a project only when no file has a gap, whatever the rounded percentage says', () => {
    const empty = project()
    empty.events = []
    expect(projectComplete(empty)).toBe(false)
    const emptyMatter = project()
    emptyMatter.events[0].items = []
    expect(projectComplete(emptyMatter)).toBe(false)
    const done = project()
    done.events[0].items = [item(true, true)]
    expect(projectComplete(done)).toBe(true)
    const separateEmptyMatter = project()
    separateEmptyMatter.events[0].items = [item(true, true)]
    separateEmptyMatter.events.push({ ...separateEmptyMatter.events[0], id: 'empty-event', items: [] })
    expect(projectComplete(separateEmptyMatter)).toBe(false)

    const almost = project(), busy = item(true, true)
    for (let n = 1; n < 200; n++) busy.tasks.push({ id: `t${n}`, itemId: busy.id, name: `步骤${n}`, done: n !== 199, position: n })
    almost.events[0].items = [busy]
    expect(progress([busy]).percent).toBe(100)
    expect(projectComplete(almost)).toBe(false)

    const broken = project(), twoFiles = item(true, true)
    twoFiles.attachments.push({ id: 'missing', itemId: twoFiles.id, name: '旧版.docx', path: 'b', exists: false, createdAt: '' })
    broken.events[0].items = [twoFiles]
    expect(progress([twoFiles]).percent).toBe(100)
    expect(gaps(twoFiles)).toEqual(['附件失效'])
    expect(projectComplete(broken)).toBe(false)
  })
  it('counts only active custom tasks and requires a usable file for preparation', () => {
    expect(progress([item(true, false)]).percent).toBe(0)
    expect(progress([item(true, true)]).percent).toBe(100)
    expect(gaps(item(true, false))).toEqual(['待准备文件'])
    expect(gaps(item(true, true))).toEqual([])
    const custom = item(true, true)
    custom.tasks.push({ id: 'custom', itemId: custom.id, name: '归档', done: false, position: 1 })
    expect(progress([custom]).percent).toBe(50)
    expect(gaps(custom)).toEqual(['待归档'])
  })
  it('filters by current fields and groups by project or owner', () => {
    const p = project(), row = { project: p, event: p.events[0], item: p.events[0].items[0] }
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), keyword: '发货', customer: '客户甲', owner: '经办甲', status: 'open' })).toBe(true)
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), keyword: '不存在' })).toBe(false)
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), status: 'done' })).toBe(false)
    expect(groupPendingRows([row], 'project')[0].label).toBe('项目甲')
    expect(groupPendingRows([row], 'owner')[0].label).toBe('经办甲')

  })
  it('keeps equally named events separate and clears stale event selections', () => {
    const p = project(), event = p.events[0]
    const first = { project: p, event, item: event.items[0] }
    const other = { ...first, event: { ...event, id: 'other' } }
    const state = parsePendingViewState({ filter: { eventId: event.id, projectId: p.id }, groupBy: 'event' })
    expect(state.groupBy).toBe('event')
    expect([first, other].filter(row => matchesPendingQuery(row, state.filter))).toEqual([first])
    expect(groupPendingRows([first, other], state.groupBy).map(group => group.key)).toEqual([event.id, 'other'])
    expect(normalizePendingViewState(state, { projectIds: [p.id], eventProjectId: p.id })).toEqual(state)
    expect(normalizePendingViewState(state, { projectIds: [p.id] }).filter.eventId).toBe('')
    expect(normalizePendingViewState(state, { projectIds: [p.id], eventProjectId: 'different' }).filter.eventId).toBe('')
  })
  it('区分未填写经办人、全部经办人和同名用户，并保留筛选', () => {
    const p = project(), event = p.events[0]
    const row = { project: p, event, item: item(false, false) }
    const query = parsePendingViewState(JSON.stringify({ filter: { owner: null } })).filter
    expect(query.owner).toBeNull()
    event.owner = '未填写经办人'
    expect(matchesPendingQuery(row, query)).toBe(false)
    expect(matchesPendingQuery(row, defaultPendingFilter())).toBe(true)
    event.owner = ''
    expect(matchesPendingQuery(row, query)).toBe(true)
  })
  it('filters each file independently of project progress and treats missing attachments as open', () => {
    const p = project(), event = p.events[0]
    const completed = item(true, true)
    const row = { project: p, event, item: completed }
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), status: 'done' })).toBe(true)
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), status: 'open' })).toBe(false)
    completed.attachments.push({ ...completed.attachments[0], id: 'missing', exists: false })
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), status: 'done' })).toBe(false)
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), status: 'open' })).toBe(true)
    expect(matchesPendingQuery(row, defaultPendingFilter())).toBe(true)
    completed.attachments = []
    expect(matchesPendingQuery(row, { ...defaultPendingFilter(), status: 'done' })).toBe(false)
    const noTasks = { ...completed, tasks: [] }
    expect(matchesPendingQuery({ ...row, item: noTasks }, { ...defaultPendingFilter(), status: 'done' })).toBe(false)
    expect(matchesPendingQuery({ ...row, item: noTasks }, { ...defaultPendingFilter(), status: 'all' })).toBe(true)
  })
  it('drops removed project filters and retired filter keys from saved preferences', () => {
    const old = JSON.stringify({ filter: { ...defaultPendingFilter(), projectId: 'missing', templateId: 'old', gap: 'unsigned' }, groupBy: 'owner' })
    const parsed = parsePendingViewState(old)
    expect(parsed.filter).not.toHaveProperty('templateId')
    expect(parsed.filter).not.toHaveProperty('gap')
    expect(normalizePendingViewState(parsed, { projectIds: [] }).filter.projectId).toBe('')
  })
})
