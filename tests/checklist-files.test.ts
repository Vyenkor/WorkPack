import { computed, reactive } from 'vue'
import { expect, it } from 'vitest'
import { groupChecklistFiles } from '../src/renderer/src/checklist-files'

it('groups files once by the displayed items and keeps the original order and references', () => {
  let reads = 0
  const file = (id: string, owner: string) => ({ id, get itemId() { reads++; return owner } })
  const first = file('first', 'b'), second = file('second', 'b'), third = file('third', 'a')
  const files = [first, file('other event', 'c'), third, second]
  const grouped = groupChecklistFiles([{ id: 'a' }, { id: 'b' }, { id: 'empty' }], files)
  expect(grouped.has('c')).toBe(false)
  expect(grouped.get('empty')).toEqual([])
  expect(grouped.get('a')?.[0]).toBe(third)
  expect(grouped.get('b')?.[0]).toBe(first)
  expect(grouped.get('b')?.[1]).toBe(second)
  expect(reads).toBe(files.length)
})

it('updates after a draft moves, a file is removed or the drawer switches events', () => {
  const props = reactive({
    items: [{ id: 'a' }, { id: 'b' }],
    files: [{ id: 'draft', itemId: 'a', locked: true }, { id: 'outside', itemId: 'c', locked: false }]
  })
  const byItem = computed(() => groupChecklistFiles(props.items, props.files))
  const initial = byItem.value
  props.files[0].locked = false
  expect(byItem.value).toBe(initial)
  expect(byItem.value.get('a')?.[0].locked).toBe(false)
  props.files[0].itemId = 'b'
  expect(byItem.value.get('a')).toEqual([])
  expect(byItem.value.get('b')?.[0].id).toBe('draft')
  props.files.shift()
  expect(byItem.value.get('b')).toEqual([])
  props.items = [{ id: 'c' }]
  expect([...byItem.value.keys()]).toEqual(['c'])
  expect(byItem.value.get('c')?.[0].id).toBe('outside')
  props.files = [{ id: 'new', itemId: 'c', locked: true }]
  expect(byItem.value.get('c')?.[0].id).toBe('new')
})
