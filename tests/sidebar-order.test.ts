import { describe, expect, it } from 'vitest'
import { defaultOrder, movePage, readOrder } from '../src/renderer/src/sidebar-order'

describe('sidebar order', () => {
  it('preserves existing choices while removing duplicates and filling new entries', () => {
    expect(readOrder('["removed","unknown","pending","removed",null,"home"]'))
      .toEqual(['removed', 'pending', 'home', 'projects', 'calendar', 'drafts', 'templates', 'customers'])
    for (const raw of [null, 'bad json', '{}', '[]']) expect(readOrder(raw)).toEqual(defaultOrder)
  })

  it('moves either endpoint without mutating saved undo snapshots', () => {
    const order = movePage(defaultOrder, defaultOrder.length - 1, 0)
    expect(order).toEqual(['removed', 'home', 'projects', 'pending', 'calendar', 'drafts', 'templates', 'customers'])
    expect(movePage(order, 0, order.length - 1)).toEqual(defaultOrder)
    expect(order[0]).toBe('removed')
    for (const target of [-1, 0, order.length]) expect(movePage(order, 0, target)).toBe(order)
  })
})
