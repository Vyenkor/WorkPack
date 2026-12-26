import { describe, expect, it } from 'vitest'
import { computed, reactive, ref } from 'vue'
import { matchesProjectTargetDate, missingAttachmentCount, progress, projectComplete, projectOverdue, type Attachment, type BusinessEvent, type DocumentTask, type Item, type Project } from '../src/shared/model'
import { createProjectSummaryReader, summarizeProject } from '../src/renderer/src/project-list'

const attachment = (id: string, exists: boolean): Attachment => ({ id, itemId: 'item', path: '', name: `${id}.pdf`, exists, createdAt: '' })
const task = (id: string, position: number, done: boolean): DocumentTask => ({ id, itemId: 'item', name: id, position, done })
const item = (id: string, tasks: DocumentTask[] = [], attachments: Attachment[] = []): Item => ({
  id, eventId: 'event', name: id, note: '', templateId: null, tasks, attachments
})
const event = (id: string, items: Item[]): BusinessEvent => ({
  id, projectId: 'project', name: id, date: '', deadline: '', owner: '', templateId: '', templateIds: [], items
})
const project = (events: BusinessEvent[]): Project => ({
  id: 'project', name: '交付项目', customer: '客户', contact: '', owner: '负责人', note: '', folder: '', folderExists: true,
  targetDate: '2020-01-01', events
})

describe('project list summaries', () => {
  it('preserves progress, completion, overdue, and attachment counts', () => {
    const ready = item('ready', [task('prepare', 0, true), task('review', 1, true)], [attachment('source', true)])
    const incomplete = item('incomplete', [task('sign', 1, false)], [attachment('lost', false)])
    const value = project([event('filled', [ready, incomplete]), event('empty', [])])
    const summary = summarizeProject(value)
    const items = value.events.flatMap(row => row.items)

    expect(summary).toEqual({ itemCount: 2, done: 2, total: 3, percent: 67, complete: false, missingAttachments: 1, hasGaps: true })
    expect(summary.complete).toBe(projectComplete(value))
    expect(summary.done).toBe(progress(items).done)
    expect(summary.total).toBe(progress(items).total)
    expect(summary.percent).toBe(progress(items).percent)
    expect(summary.missingAttachments).toBe(missingAttachmentCount(items))
    expect(summary.hasGaps).toBe(projectOverdue(value, '2026-12-26'))
  })

  it('keeps empty projects and items without tasks equivalent to the existing helpers', () => {
    expect(summarizeProject(project([]))).toMatchObject({ complete: false, done: 0, total: 0, percent: 0, hasGaps: false })
    expect(summarizeProject(project([event('empty', [item('no-tasks')])]))).toMatchObject({
      complete: true, done: 0, total: 0, percent: 100, missingAttachments: 0, hasGaps: false
    })
    expect(summarizeProject(project([event('prepare', [item('unready', [task('prepare', 0, true)])])]))).toMatchObject({
      complete: false, done: 0, total: 1, percent: 0, hasGaps: true
    })
  })

  it('matches project target date filters with the existing date and overdue semantics', () => {
    const overdue = project([event('incomplete', [item('missing', [task('sign', 1, false)])])])
    const undated = { ...overdue, targetDate: '' }
    for (const value of [overdue, undated]) {
      const summary = summarizeProject(value)
      for (const filter of ['all', 'overdue', 'today', 'next7', 'unset'] as const) {
        expect(matchesProjectTargetDate(value, filter, '2026-12-26', summary.hasGaps))
          .toBe(matchesProjectTargetDate(value, filter, '2026-12-26'))
      }
    }
  })

  it('caches a project summary for repeated reads within one snapshot', () => {
    let taskReads = 0, attachmentReads = 0
    const tasks = [task('review', 1, true)]
    const attachments = [attachment('source', true)]
    const countedItem = { ...item('counted'),
      get tasks() { taskReads++; return tasks }, get attachments() { attachmentReads++; return attachments }
    } as Item
    const value = project([event('counted', [countedItem])])
    const read = createProjectSummaryReader()
    const first = read(value), second = read(value)
    expect(second).toBe(first)
    expect({ taskReads, attachmentReads }).toEqual({ taskReads: 1, attachmentReads: 1 })
    expect(createProjectSummaryReader()(value)).toEqual(first)
    expect({ taskReads, attachmentReads }).toEqual({ taskReads: 2, attachmentReads: 2 })
  })

  it('recomputes overdue rows when today changes without rescanning snapshot data', () => {
    let taskReads = 0
    const source = item('counted')
    const countedItem = { ...source, get tasks() { taskReads++; return [task('review', 1, false)] } } as Item
    const value = project([event('counted', [countedItem])])
    const today = ref('2019-12-31')
    const summaryFor = createProjectSummaryReader()
    const overdue = computed(() => projectOverdue(value, today.value, summaryFor(value).hasGaps))

    expect(overdue.value).toBe(false)
    today.value = '2020-01-01'
    expect(overdue.value).toBe(false)
    today.value = '2020-01-02'
    expect(overdue.value).toBe(true)
    expect(taskReads).toBe(1)
  })

  it('refreshes the summary if an existing reactive item changes in place', () => {
    const read = createProjectSummaryReader()
    const value = reactive(project([event('one', [item('item', [task('prepare', 0, true)], [attachment('file', true)])])]))
    const summary = computed(() => read(value))
    expect(summary.value).toMatchObject({ complete: true, percent: 100, missingAttachments: 0 })
    value.events[0].items[0].attachments[0].exists = false
    expect(summary.value).toMatchObject({ complete: false, percent: 0, missingAttachments: 1 })
    value.events[0].items[0].attachments[0].exists = true
    value.events[0].items[0].tasks[0].done = false
    expect(summary.value).toMatchObject({ complete: false, percent: 0, missingAttachments: 0 })
  })

  it('recomputes the summary after a replacement snapshot arrives', () => {
    const read = createProjectSummaryReader()
    const before = project([event('before', [item('item', [task('review', 1, false)])])])
    const after = project([event('after', [item('item', [task('review', 1, true)])])])

    expect(read(before).complete).toBe(false)
    expect(read(after).complete).toBe(true)
    expect(read(after).done).toBe(1)
  })
})
