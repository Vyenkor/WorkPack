// Bundle with esbuild and run with Node 26. See docs/DEVELOPMENT.md.
import { performance } from 'node:perf_hooks'
import { createGlobalSearchIndex, globalSearchResults } from '../src/shared/global-search'
import type { Project, ProjectOutput } from '../src/shared/model'

export const projects: Project[] = Array.from({ length: 20 }, (_, p) => ({
  id: 'p' + p, name: '设备项目 ' + p, customer: '客户 ' + p, owner: '李工', contact: '', note: '',
  folder: '', folderExists: true,
  events: Array.from({ length: 50 }, (_, e) => {
    const id = p + '-' + e
    return { id, projectId: 'p' + p, templateId: '', templateIds: [], name: '现场验收事项 ' + id,
      date: '2026-12-01', owner: '王工', items: Array.from({ length: 4 }, (_, i) => {
        const itemId = id + '-' + i
        return { id: itemId, eventId: id, name: '验收资料 ' + itemId, note: '', templateId: null,
          tasks: [{ id: 't' + itemId, itemId, name: '客户签字', position: 1, done: false }],
          attachments: [{ id: 'a' + itemId, itemId, name: '报告-' + itemId + '.pdf', path: '', exists: true, createdAt: '' }] }
      }) }
  })
}))
export const outputs: ProjectOutput[] = projects.flatMap(project => project.events.flatMap(event => event.items.map(item => ({
  id: 'o' + item.id, projectId: project.id, eventId: event.id, itemId: item.id, attachmentId: null,
  name: '交付稿 ' + item.id, fileName: '交付稿-' + item.id + '.docx', path: '', sha256: '',
  currentVersion: 2, finalVersionId: null, exists: true, contentMismatch: false, pendingVersions: [], createdAt: '', updatedAt: '',
  versions: [1, 2].map(version => ({ id: 'v' + version + item.id, outputId: 'o' + item.id, version,
    attachmentId: null, fileName: '交付稿-' + item.id + '.docx', originalName: '交付稿-' + item.id + '.docx',
    path: '', sha256: '', exists: true, contentMismatch: false, status: 'confirmed' as const, reversible: false, createdAt: '' }))
}))))
export const queries = ['验', '验收', '验收资', '验收资料', '验收资料 1', '验收资料 1-', '验收资料 1-2',
  '客户', '客户签字', '报告', '报告-1-2', '交付稿', '不存在']
let checksum = 0
function median(action: () => void) {
  for (let i = 0; i < 2; i++) action()
  const samples = Array.from({ length: 7 }, () => { const start = performance.now(); action(); return performance.now() - start })
  return Number(samples.sort((a, b) => a - b)[3].toFixed(2))
}
const emptyMs = median(() => { for (let i = 0; i < 10000; i++) checksum += globalSearchResults(projects, '', outputs).length })
const initMs = median(() => { const index = createGlobalSearchIndex(projects, outputs); checksum += index('').length })
const index = createGlobalSearchIndex(projects, outputs)
const cold = []
for (let i = 0; i < 9; i++) {
  const fresh = createGlobalSearchIndex(projects, outputs)
  const start = performance.now()
  checksum += fresh(queries[0]).length
  if (i >= 2) cold.push(performance.now() - start)
}
const coldMs = Number(cold.sort((a, b) => a - b)[3].toFixed(2))
index(queries[0])
const sequenceMs = median(() => {
  for (const query of queries) checksum += index(query).length
})
const freshSequenceMs = median(() => {
  const fresh = createGlobalSearchIndex(projects, outputs)
  for (const query of queries) checksum += fresh(query).length
})
const perQuery = queries.map(query => ({ query, ms: median(() => { checksum += index(query).length }) }))
console.log(JSON.stringify({ node: process.version, projects: 20, events: 1000, items: 4000, outputs: 4000,
  versions: 8000, samples: 7, emptyBatchMs: emptyMs, initMs, coldMs, sequenceMs, freshSequenceMs, perQuery, checksum }, null, 2))
