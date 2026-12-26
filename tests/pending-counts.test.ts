import { describe, expect, it } from 'vitest'
import { defaultPendingFilter, gaps, type BusinessEvent, type Item, type Project } from '../src/shared/model'
import { pendingColumnCounts, type PendingCountRow } from '../src/renderer/src/pending-counts'

function item(id: string, done = false, exists = false): Item {
  return {
    id, eventId: 'event', name: '文件' + id, note: '', templateId: null,
    attachments: exists ? [{ id: 'attachment-' + id, itemId: id, name: '文件.docx', path: id, exists: true, createdAt: '' }] : [],
    tasks: [{ id: 'task-' + id, itemId: id, name: '准备文件', done, position: 0 }]
  }
}

function project(id: string, eventId: string, items: Item[], customer = ''): Project {
  const event: BusinessEvent = { id: eventId, projectId: id, templateId: '', templateIds: [], name: '事项' + eventId, date: '', owner: '', items }
  return { id, name: '项目' + id, customer, contact: '', owner: '', note: '', folder: '', folderExists: true, events: [event] }
}

function rows(project: Project): PendingCountRow[] {
  return project.events.flatMap(event => event.items.map(item => ({ project, event, item, gaps: gaps(item) })))
}

describe('pending filter menu counts', () => {
  it('counts completed files independently of the active open-status filter', () => {
    const open = item('open')
    const done = item('done', true, true)
    const alpha = project('alpha', 'alpha-event', [open, done])
    const counts = pendingColumnCounts(rows(alpha), [alpha], { ...defaultPendingFilter(), status: 'open' }, 'status', '2026-12-25', [])
    expect(counts.get('open')).toBe(1)
    expect(counts.get('done')).toBe(1)
    expect(counts.get('')).toBe(2)
  })

  it('counts another project without keeping an event selected in the current project', () => {
    const alpha = project('alpha', 'alpha-event', [item('alpha-open')])
    const beta = project('beta', 'beta-event', [item('beta-one'), item('beta-two')])
    const allRows = [...rows(alpha), ...rows(beta)]
    const filter = { ...defaultPendingFilter(), projectId: 'alpha', eventId: 'alpha-event' }
    const counts = pendingColumnCounts(allRows, [alpha, beta], filter, 'projectId', '2026-12-25', [])
    expect(counts.get('alpha')).toBe(1)
    expect(counts.get('beta')).toBe(2)
    expect(counts.get('')).toBe(1)
  })

  it('counts another customer without keeping an event selected under the current customer', () => {
    const alpha = project('alpha', 'alpha-event', [item('alpha-open')], '客户甲')
    const beta = project('beta', 'beta-event', [item('beta-one'), item('beta-two')], '客户乙')
    const allRows = [...rows(alpha), ...rows(beta)]
    const filter = { ...defaultPendingFilter(), eventId: 'alpha-event' }
    const counts = pendingColumnCounts(allRows, [alpha, beta], filter, 'customer', '2026-12-25', [])
    expect(counts.get('客户甲')).toBe(1)
    expect(counts.get('客户乙')).toBe(2)
    expect(counts.get('')).toBe(1)
  })

  it('looks up the selected event once for all rows, even when its files are filtered out', () => {
    const alpha = project('alpha', 'other', Array.from({ length: 100 }, (_, i) => item(String(i))), '甲')
    const selected = project('alpha', 'selected', [item('done', true, true)], '甲').events[0]
    alpha.events.push(selected)
    const beta = project('beta', 'beta-event', [item('other-project')], '乙')
    const allRows = [...rows(alpha), ...rows(beta)]
    let lookups = 0
    const events = alpha.events
    Object.defineProperty(alpha, 'events', { get() { lookups++; return events } })
    const filter = { ...defaultPendingFilter(), eventId: selected.id, status: 'open' as const }
    const counts = pendingColumnCounts(allRows, [alpha, beta], filter, 'projectId', '2026-12-25', [])
    expect(counts.get('') ?? 0).toBe(0)
    expect(counts.get('alpha') ?? 0).toBe(0)
    expect(counts.get('beta')).toBe(1)
    expect(lookups).toBeLessThanOrEqual(1)
  })

  it('keeps the selected event for its whole customer and drops a stale event for every option', () => {
    const projects = [project('a', 'first', [item('1')], '甲'), project('b', 'second', [item('2')], '甲'),
      project('c', 'third', [item('3')], '乙')]
    const allRows = projects.flatMap(rows)
    const counts = (eventId: string) => pendingColumnCounts(allRows, projects, { ...defaultPendingFilter(), eventId },
      'customer', '2026-12-25', [])
    expect(Object.fromEntries(counts('first'))).toEqual({ '': 1, 甲: 1, 乙: 1 })
    expect(Object.fromEntries(counts('deleted'))).toEqual({ '': 3, 甲: 2, 乙: 1 })
  })
})
