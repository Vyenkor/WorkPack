import { matchesPendingDeadline, type PendingDeadlineFilter, type Project } from '../../shared/model'

export interface ProjectListSummary {
  done: number
  total: number
  percent: number
  complete: boolean
  missingAttachments: number
  hasGaps: boolean
}

/** Create a cache for one immutable snapshot; create a new reader after each snapshot replacement. */
export function createProjectSummaryReader() {
  const cache = new WeakMap<Project, ProjectListSummary>()
  return (project: Project) => {
    let summary = cache.get(project)
    if (!summary) { summary = summarizeProject(project); cache.set(project, summary) }
    return summary
  }
}

export function matchesProjectListTargetDate(project: Project, summary: Pick<ProjectListSummary, 'hasGaps'> | undefined, filter: PendingDeadlineFilter, today: string) {
  return filter === 'overdue'
    ? projectListOverdue(project, summary, today)
    : matchesPendingDeadline(project.targetDate, false, filter, today)
}

export function projectListOverdue(project: Pick<Project, 'targetDate'>, summary: Pick<ProjectListSummary, 'hasGaps'> | undefined, today: string) {
  return Boolean(project.targetDate && project.targetDate < today && summary?.hasGaps)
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
    done, total, percent: total ? Math.round(done / total * 100) : itemCount ? 100 : 0,
    complete, missingAttachments, hasGaps
  }
}
