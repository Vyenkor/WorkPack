// Run from the repository root with Node 26:
// node -e "require('esbuild').buildSync({entryPoints:['scripts/calendar-search-benchmark.ts'],bundle:true,platform:'node',format:'cjs',outfile:'.workpack-test/calendar-benchmark.cjs'})"
// node .workpack-test/calendar-benchmark.cjs
// Times are medians of seven runs after two warmups. Cold queries use a fresh index.
import { performance } from 'node:perf_hooks'
import { filterCalendarIndex, indexCalendar, offsetDay } from '../src/renderer/src/calendar'
import type { BusinessEvent, Project } from '../src/shared/model'

const start = '2026-12-01'
const projects: Project[] = Array.from({ length: 20 }, (_, p) => ({
  id: 'p' + p, name: '设备项目 ' + p, customer: '客户 ' + p, owner: '李工', contact: '', note: '',
  folder: '', folderExists: true, plannedStart: start, targetDate: offsetDay(start, 59),
  events: Array.from({ length: 50 }, (_, e): BusinessEvent => {
    const id = p + '-' + e
    return {
      id, projectId: 'p' + p, templateId: '', templateIds: [], name: '现场验收事项 ' + id, owner: '王工',
      date: offsetDay(start, (p * 50 + e) % 60), deadline: offsetDay(start, (p * 50 + e + 7) % 60),
      items: Array.from({ length: 4 }, (_, i) => {
        const itemId = id + '-' + i
        return {
          id: itemId, eventId: id, name: '验收资料 ' + itemId, note: '', templateId: null,
          tasks: [{ id: 't' + itemId, itemId, name: '客户签字', position: 1, done: false }],
          attachments: [{ id: 'a' + itemId, itemId, name: '报告-' + itemId + '.pdf', path: '', exists: true, createdAt: '' }]
        }
      })
    }
  })
}))
const queries = ['验', '验收', '验收资', '验收资料', '验收资料 1', '验收资料 1-', '验收资料 1-2', '客户', '客户签字', '报告', '报告-1-2', '不存在']
const index = indexCalendar(projects, start, '', false)
let checksum = 0
function median(samples: number[]) { return [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)] }
function measure(action: () => void) {
  for (let i = 0; i < 2; i++) action()
  const samples = Array.from({ length: 7 }, () => {
    const before = performance.now()
    action()
    return performance.now() - before
  })
  return Number(median(samples).toFixed(2))
}
const initMs = measure(() => { checksum += indexCalendar(projects, start, '', false).days.size })
const coldSamples: number[] = []
for (let i = 0; i < 9; i++) {
  const fresh = indexCalendar(projects, start, '', false)
  const before = performance.now()
  checksum += filterCalendarIndex(fresh, queries[0]).days.size
  if (i >= 2) coldSamples.push(performance.now() - before)
}
const coldQueryMs = Number(median(coldSamples).toFixed(2))
const emptyBatchMs = measure(() => {
  for (let i = 0; i < 10000; i++) checksum += filterCalendarIndex(index, '').days.size
})
const emptyUs = Number((emptyBatchMs / 10).toFixed(3))
const sequenceMs = measure(() => {
  for (const query of queries) checksum += filterCalendarIndex(index, query).days.size
})
const perQuery = queries.map(query => ({ query, medianMs: measure(() => { checksum += filterCalendarIndex(index, query).days.size }) }))
console.log(JSON.stringify({ node: process.version, projects: 20, events: 1000, items: 4000, attachments: 4000,
  dates: index.dates.length, entries: [...index.days.values()].reduce((n, rows) => n + rows.length, 0),
  samples: 7, initMs, emptyUs, coldQueryMs, sequenceMs, perQuery, checksum }, null, 2))
