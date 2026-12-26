import { computed, type ComputedRef } from 'vue'
import type { Project } from '../../shared/model'

export interface ProjectListSummary {
  itemCount: number
  done: number
  total: number
  percent: number
  complete: boolean
  missingAttachments: number
  hasGaps: boolean
}

/** Reuse summaries across filters without holding on to projects from a previous snapshot. */
export function createProjectSummaryReader() {
  const cache = new WeakMap<Project, ComputedRef<ProjectListSummary>>()
  return (project: Project) => {
    let summary = cache.get(project)
    if (!summary) {
      summary = computed(() => summarizeProject(project))
      cache.set(project, summary)
    }
    return summary.value
  }
}

/** Aggregate the work shown by a project row in one pass. */
export function summarizeProject(project: Project): ProjectListSummary {
  let done = 0
  let total = 0
  let itemCount = 0
  let missingAttachments = 0
  let hasGaps = false
  let complete = project.events.length > 0

  for (const event of project.events) {
    if (!event.items.length) complete = false
    for (const item of event.items) {
      itemCount++
      let hasReadyAttachment = false
      for (const attachment of item.attachments) {
        if (attachment.exists) hasReadyAttachment = true
        else { missingAttachments++; hasGaps = true }
      }
      for (const task of item.tasks) {
        total++
        if (task.done && (task.position !== 0 || hasReadyAttachment)) done++
        else hasGaps = true
      }
    }
  }

  complete &&= !hasGaps
  return {
    itemCount, done, total, percent: total ? Math.round(done / total * 100) : itemCount ? 100 : 0,
    complete, missingAttachments, hasGaps
  }
}
