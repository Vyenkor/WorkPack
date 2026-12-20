import type { Template } from '../../shared/model'

export type TemplateHealth = 'available' | 'partial' | 'missing' | 'empty'
export type TemplateHealthFilter = 'all' | 'available' | 'unavailable' | 'empty'

export const templateHealthLabels: Record<TemplateHealth, string> = {
  available: '可用', partial: '部分失效', missing: '失效', empty: '未导入'
}

export function templateFileHealth(template: Pick<Template, 'assets'>): TemplateHealth {
  if (!template.assets.length) return 'empty'
  const available = template.assets.filter(asset => asset.exists).length
  if (!available) return 'missing'
  return available === template.assets.length ? 'available' : 'partial'
}

export function matchesTemplateHealth(template: Pick<Template, 'assets'>, filter: TemplateHealthFilter) {
  if (filter === 'all') return true
  const health = templateFileHealth(template)
  return filter === 'unavailable' ? health === 'missing' || health === 'partial' : health === filter
}
