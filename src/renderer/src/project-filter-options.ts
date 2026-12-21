import type { Project } from '../../shared/model'

export function projectFilterOptions(projects: readonly Project[]) {
  // Only add the next detail when the shorter label still has duplicates.
  const counts = new Map<string, number>()
  const options = projects.map(({ id, name, customer }) => {
    const base = [name, customer].filter(Boolean).join(' · ')
    const labels = [...new Set([name, base, base + ' · ' + id.slice(-8)])]
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
    return { id, base, labels }
  })
  return options.map(({ id, base, labels }) => ({
    id, label: labels.find(label => counts.get(label) === 1) ?? base + ' · ' + id
  }))
}

export function sortedProjectOptions(projects: readonly Project[]) {
  return projectFilterOptions(projects).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))
}
