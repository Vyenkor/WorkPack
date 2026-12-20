import { describe, expect, it } from 'vitest'
import { gaps, missingAttachmentCount, progress, type Item } from '../src/shared/model'

function item(exists: boolean[]): Item {
  return {
    id: 'item', eventId: 'event', name: '文件', note: '', templateId: null,
    attachments: exists.map((present, i) => ({
      id: String(i), itemId: 'item', name: `文件 ${i}`, path: String(i), exists: present, createdAt: ''
    })),
    tasks: [
      { id: 'prepare', itemId: 'item', name: '准备文件', position: 0, done: true },
      { id: 'sign', itemId: 'item', name: '签字', position: 1, done: true }
    ]
  }
}

describe('附件状态与待办进度', () => {
  it('统计每份失效附件，同时保留准备文件及其他待办的进度语义', () => {
    const partial = item([true, false, false])
    const missing = item([false])
    expect(missingAttachmentCount([partial, missing])).toBe(3)
    expect(progress([partial])).toEqual({ done: 2, total: 2, percent: 100 })
    expect(progress([missing])).toEqual({ done: 1, total: 2, percent: 50 })
    expect(gaps(partial)).toEqual(['附件失效'])
    expect(gaps(missing)).toEqual(['待准备文件', '附件失效'])
  })

  it('恢复后不再报告失效，空清单也没有提示', () => {
    expect(missingAttachmentCount([])).toBe(0)
    expect(missingAttachmentCount([item([]), item([true, true])])).toBe(0)
    expect(gaps(item([true, true]))).toEqual([])
  })
})
