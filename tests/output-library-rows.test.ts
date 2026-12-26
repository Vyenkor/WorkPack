import { expect, it, vi } from 'vitest'
import { defaultPendingFilter, type OutputVersion, type Project, type ProjectOutput, type Snapshot } from '../src/shared/model'
import { withCheckedOutputs } from '../src/renderer/src/snapshot-updates'
import {
  buildOutputLibraryRows, defaultOutputLibraryFilters, filterOutputLibrary, outputHistoryEntries
} from '../src/renderer/src/output-library'

function project(id: string): Project {
  return {
    id, name: '项目', customer: '客户', owner: '', contact: '', note: '', folder: '', folderExists: true,
    events: [{ id: id + '-event', projectId: id, name: '签收', date: '', owner: '', templateId: '', templateIds: [], items: [] }]
  }
}

function output(id: string): ProjectOutput {
  const version = (n: number, status: OutputVersion['status']): OutputVersion => ({
    outputId: id, id: id + '-' + n, version: n, status, attachmentId: null, fileName: '版本' + n + '.docx',
    path: '', sha256: '', exists: true, contentMismatch: false, reversible: false, createdAt: ''
  })
  return {
    id, projectId: 'a', eventId: 'a-event', itemId: 'item', attachmentId: null,
    name: '验收', fileName: '版本3.docx', currentVersion: 3, finalVersionId: id + '-1',
    createdAt: '', updatedAt: '', path: '', sha256: '', exists: true, contentMismatch: false, pendingVersions: [],
    versions: [version(1, 'confirmed'), version(2, 'missing'), version(3, 'confirmed'), version(4, 'deleted')]
  }
}

it('merges file checks without overwriting newer metadata or applying a stale version result', () => {
  const first = output('first'), second = output('second')
  const base: Snapshot = {
    projects: [project('a')], templates: [], categories: [], editSessions: [], outputs: [first, second],
    pendingView: { groupBy: 'project', filter: defaultPendingFilter() }
  }
  expect(withCheckedOutputs(base, [output('first')])).toBe(base)
  const checked = output('first')
  checked.name = '此前的名称'
  checked.contentMismatch = true
  checked.versions[0].exists = false
  const next = withCheckedOutputs(base, [checked])
  expect(next.outputs[0]).toMatchObject({ name: first.name, contentMismatch: true })
  expect(next.outputs[0].versions[0].exists).toBe(false)
  expect(first.contentMismatch).toBe(false)
  expect(first.versions[0].exists).toBe(true)
  expect(next.outputs[0].versions[1]).toBe(first.versions[1])
  expect(next.outputs[1]).toBe(second)
  expect(withCheckedOutputs(next, [checked])).toBe(next)
  checked.versions[0].sha256 = 'different-content'
  expect(withCheckedOutputs(base, [checked])).toBe(base)
  expect(withCheckedOutputs(base, [{ ...output('first'), currentVersion: 4, exists: false }])).toBe(base)
})

it('keeps history searchable without reading the detailed entries of collapsed rows', () => {
  const first = output('first'), second = output('second')
  const details = vi.fn(() => ({ note: '已签收', operator: '经办人' }))
  Object.defineProperty(first.versions[0], 'details', { get: details })
  Object.defineProperty(second.versions[0], 'details', { get: details })
  const rows = buildOutputLibraryRows([project('a')], [first, second])
  expect(rows[0]).toMatchObject({
    historyCount: 3, visibleVersionCount: 2, currentId: 'first-3', canExportCurrent: true,
    final: { id: 'first-1', version: 1, canExport: true }
  })
  const [match] = filterOutputLibrary(rows, { ...defaultOutputLibraryFilters(), keyword: '版本1' })
  expect(match.matchedFile).toEqual({ version: 1, name: '版本1.docx' })
  expect(match.historySource).toBe(first)
  expect(details).not.toHaveBeenCalled()
  const entries = outputHistoryEntries(match.historySource!)
  expect(entries.map(entry => entry.version)).toEqual([3, 2, 1])
  expect(entries[1].warning).toBe('缺少原件')
  expect(entries[2]).toMatchObject({ final: true, details: { note: '已签收' } })
  expect(details).toHaveBeenCalledTimes(1)
})

it('indexes only referenced projects once and never borrows an event from another project', () => {
  const a = project('a'), b = project('b')
  const readA = vi.fn(() => a.events), readB = vi.fn(() => b.events)
  const rows = buildOutputLibraryRows([{ ...a, get events() { return readA() } }, { ...b, get events() { return readB() } }], [
    output('first'), { ...output('foreign'), eventId: 'b-event' },
    { ...output('removed'), projectId: 'removed' }, output('second')
  ])
  expect(rows.map(row => row.id)).toEqual(['first', 'second'])
  expect(readA).toHaveBeenCalledTimes(1)
  expect(readB).not.toHaveBeenCalled()
})
