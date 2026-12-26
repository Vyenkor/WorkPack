import type { DocumentTaskDoneResult, Item, ProjectOutput, Snapshot } from '../../shared/model'

function sameAttachments(item: Item, update: DocumentTaskDoneResult) {
  return item.attachments.length === update.attachments.length && item.attachments.every((file, index) => {
    const current = update.attachments[index]
    return file.id === current.id && file.path === current.path && file.exists === current.exists
  })
}

function replace<T>(rows: T[], original: T, updated: T): T[] {
  return rows.map(row => row === original ? updated : row)
}

/** Replace just the affected path. A null result asks the caller to refresh the full workspace. */
export function withTaskCompletion(snapshot: Snapshot, update: DocumentTaskDoneResult): Snapshot | null {
  if (update.position === 0) return null
  const project = snapshot.projects.find(row => row.id === update.projectId)
  if (!project || project.folder !== update.folder || project.folderExists !== update.folderExists) return null
  const event = project.events.find(row => row.id === update.eventId)
  const item = event?.items.find(row => row.id === update.itemId)
  const task = item?.tasks.find(row => row.id === update.id)
  if (!event || !item || !task || task.position !== update.position || !sameAttachments(item, update)) return null
  const tasks = replace(item.tasks, task, { ...task, done: update.done, completedAt: update.completedAt })
  const items = replace(event.items, item, { ...item, tasks })
  const events = replace(project.events, event, { ...event, items })
  return { ...snapshot, projects: replace(snapshot.projects, project, { ...project, events }) }
}

function sameOutputCheckIdentity(current: ProjectOutput, checked: ProjectOutput) {
  if (current.id !== checked.id || current.projectId !== checked.projectId || current.eventId !== checked.eventId ||
      current.itemId !== checked.itemId || current.attachmentId !== checked.attachmentId || current.path !== checked.path ||
      current.sha256 !== checked.sha256 || current.currentVersion !== checked.currentVersion ||
      current.finalVersionId !== checked.finalVersionId || current.versions.length !== checked.versions.length) return false
  return current.versions.every((version, index) => {
    const result = checked.versions[index]
    return version.id === result.id && version.outputId === result.outputId && version.version === result.version &&
      version.attachmentId === result.attachmentId && version.path === result.path && version.sha256 === result.sha256 &&
      version.status === result.status && version.archived === result.archived && version.gitCommit === result.gitCommit
  })
}
function mergeOutputFileStatus(current: ProjectOutput, checked: ProjectOutput) {
  if (!sameOutputCheckIdentity(current, checked)) return current
  let changed = current.exists !== checked.exists || current.contentMismatch !== checked.contentMismatch
  const versions = current.versions.map((version, index) => {
    const latest = checked.versions[index]
    if (version.exists === latest.exists && version.contentMismatch === latest.contentMismatch && version.archiveMissing === latest.archiveMissing) return version
    changed = true
    return { ...version, exists: latest.exists, contentMismatch: latest.contentMismatch, archiveMissing: latest.archiveMissing }
  })
  // The content checker only verifies physical files. Preserve current output metadata and version identity.
  return changed ? { ...current, exists: checked.exists, contentMismatch: checked.contentMismatch, versions } : current
}

/** Keep the same root when a repeated disk check finds nothing new. */
export function withCheckedOutputs(snapshot: Snapshot, results: ProjectOutput[]): Snapshot {
  if (!results.length) return snapshot
  const checked = new Map(results.map(output => [output.id, output]))
  let outputs: ProjectOutput[] | undefined
  snapshot.outputs.forEach((output, index) => {
    const next = checked.get(output.id)
    if (!next) return
    const merged = mergeOutputFileStatus(output, next)
    if (merged !== output) {
      outputs ??= snapshot.outputs.slice()
      outputs[index] = merged
    }
  })
  return outputs ? { ...snapshot, outputs } : snapshot
}
