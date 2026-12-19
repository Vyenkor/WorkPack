import { expect, it } from 'vitest'
import { defaultPendingFilter, matchesPendingQuery, parsePendingViewState, serializePendingViewState, type Project } from '../src/shared/model'

it('filters effective urgency and its source alongside other pending filters', () => {
  const project: Project = { id: 'p', name: '项目', customer: '客户', contact: '', owner: '', note: '', folder: '', folderExists: true, urgency: 'high', events: [] }
  const event = { id: 'e', projectId: 'p', name: '交付', date: '', deadline: '2026-12-19', owner: '张工', templateId: '', templateIds: [], items: [] }
  const item = { id: 'i', eventId: 'e', name: '文件', note: '', templateId: null, attachments: [], tasks: [{ id: 't', itemId: 'i', name: '准备文件', done: false, position: 0 }] }
  const match = (urgency: 'all' | 'none' | 'low' | 'high' | 'urgent' | 'inherit' | 'custom', source?: 'inherit' | 'none' | 'low' | 'urgent') =>
    matchesPendingQuery({ project, event: { ...event, urgency: source }, item }, { ...defaultPendingFilter(), urgency, deadline: 'overdue', keyword: '交付', owner: '张工' }, '2026-12-20')
  expect(match('high')).toBe(true)
  expect(match('inherit', 'inherit')).toBe(true)
  expect(match('custom', 'urgent')).toBe(true)
  expect(match('urgent', 'urgent')).toBe(true)
  expect(match('high', 'urgent')).toBe(false)
  expect(match('none', 'none')).toBe(true)
  expect(match('inherit', 'none')).toBe(false)
  expect(matchesPendingQuery({ project: { ...project, urgency: 'none' }, event: { ...event, urgency: 'inherit' }, item },
    { ...defaultPendingFilter(), urgency: 'none' })).toBe(true)
  expect(matchesPendingQuery({ project, event: { ...event, urgency: 'urgent' }, item },
    { ...defaultPendingFilter(), urgency: 'urgent', status: 'done' })).toBe(false)
})

it('loads older and invalid preferences and round-trips urgency', () => {
  expect(parsePendingViewState({ filter: { status: 'done' } }).filter).toMatchObject({ status: 'done', urgency: 'all' })
  expect(parsePendingViewState({ filter: { urgency: 'invalid' } }).filter.urgency).toBe('all')
  const state = parsePendingViewState({ filter: { urgency: 'inherit', deadline: 'today' }, groupBy: 'deadline' })
  expect(parsePendingViewState(serializePendingViewState(state))).toEqual(state)
})
