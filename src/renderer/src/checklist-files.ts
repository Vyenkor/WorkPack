import type { Item } from '../../shared/model'

// The drawer receives files for the entire workspace. Keep only the active event's
// item buckets, in the same order as the source, with the original reactive records.
export function groupChecklistFiles<T extends { itemId: string }>(items: readonly Pick<Item, 'id'>[], files: readonly T[]) {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(item.id, [])
  for (const file of files) groups.get(file.itemId)?.push(file)
  return groups
}
