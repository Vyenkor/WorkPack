import { normalizeSearchText, searchTerms } from '../../shared/search-text'
import type { BusinessEvent } from '../../shared/model'

export function matchesProjectMatter(event: BusinessEvent, query: string) {
  const terms = searchTerms(query)
  if (!terms.length) return true
  const fields = [event.name, event.linear?.identifier ?? '', event.owner]
  for (const item of event.items) {
    fields.push(item.name, ...item.tasks.map(task => task.name))
  }
  const text = normalizeSearchText(fields.join(' '))
  return terms.every(term => text.includes(term))
}
