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

export function templateHealthGroup(health: TemplateHealth) {
  return health === 'missing' || health === 'partial' ? 'unavailable' : health
}

export function matchesTemplateHealth(template: Pick<Template, 'assets'>, filter: TemplateHealthFilter) {
  return filter === 'all' || templateHealthGroup(templateFileHealth(template)) === filter
}
