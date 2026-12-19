import type { BusinessEvent } from '../../shared/model'

export function matchesProjectMatter(event: BusinessEvent, query: string) {
  const terms = query.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean)
  if (!terms.length) return true
  const fields = [event.name, event.linear?.identifier ?? '', event.owner]
  for (const item of event.items) {
    fields.push(item.name, ...item.tasks.map(task => task.name))
  }
  const text = fields.join(' ').normalize('NFKC').toLocaleLowerCase()
  return terms.every(term => text.includes(term))
}
