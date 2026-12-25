import type { LibraryCategory, Template } from '../../shared/model'
import { matchesSearchTerms, searchTerms } from '../../shared/search-text'
import { templateFileHealth, templateHealthGroup, type TemplateHealthFilter } from './template-health'

export type TemplateSort = { column: 'name' | 'category' | 'health'; direction: 'ascending' | 'descending' }
export const healthFilters = {
  all: '全部状态', unavailable: '有失效文件', empty: '未导入文件', available: '全部可用'
} satisfies Record<TemplateHealthFilter, string>

const collator = new Intl.Collator('zh-CN-u-co-pinyin', { numeric: true, sensitivity: 'base' })
const healthRank = { missing: 0, partial: 1, empty: 2, available: 3 }

export function templateLibrary(templates: Template[], categories: LibraryCategory[], query: string,
  category: string | null, health: TemplateHealthFilter, order: TemplateSort | null) {
  const terms = searchTerms(query)
  const names = new Map(categories.map(c => [c.id, c.name]))
  const categoryCounts = new Map<string | null, number>()
  const healthCounts = { all: 0, unavailable: 0, empty: 0, available: 0 }
  const rows: Template[] = []
  const ranks = new Map<string, number>()
  // Each menu counts matches under the other filters, including zero-count categories.
  for (const file of templates) {
    if (terms.length && !matchesSearchTerms([file.name, file.purpose, ...file.assets.map(asset => asset.name)], terms)) continue
    const id = file.categoryId ?? ''
    const status = templateFileHealth(file)
    const group = templateHealthGroup(status)
    const inCategory = category === null || category === id
    if (inCategory) {
      healthCounts.all++
      healthCounts[group]++
    }
    if (health !== 'all' && health !== group) continue
    categoryCounts.set(null, (categoryCounts.get(null) ?? 0) + 1)
    categoryCounts.set(id, (categoryCounts.get(id) ?? 0) + 1)
    if (inCategory) {
      rows.push(file)
      ranks.set(file.id, healthRank[status])
    }
  }
  const sort: TemplateSort | null = order ?? (category === null ? { column: 'category', direction: 'ascending' } : null)
  if (sort) {
    const sign = sort.direction === 'ascending' ? 1 : -1
    rows.sort((a, b) => {
      if (sort.column === 'name') return sign * collator.compare(a.name, b.name)
      if (sort.column === 'health') return sign * (ranks.get(a.id)! - ranks.get(b.id)!)
      if (!a.categoryId || !b.categoryId) return Number(!a.categoryId) - Number(!b.categoryId)
      return sign * collator.compare(names.get(a.categoryId) ?? '', names.get(b.categoryId) ?? '')
    })
  }
  const categoryOptions = [
    { id: null, name: '全部分类' }, { id: '', name: '未分类' },
    ...[...categories].sort((a, b) => collator.compare(a.name, b.name))
  ].map(item => ({ ...item, count: categoryCounts.get(item.id) ?? 0 }))
  return { rows, sort, categoryOptions, healthCounts, names }
}
