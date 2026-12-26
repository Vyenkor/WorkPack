import type { BusinessEvent, Project, Snapshot } from '../../shared/model'

export interface Activity {
  id: string
  target?: string
  icon: 'archive' | 'cube' | 'event' | 'file' | 'check'
  title: string
  at: number
  project: Project
  event?: BusinessEvent
}

function managedAttachments(outputs: Snapshot['outputs']) {
  const ids = new Set<string>()
  for (const output of outputs) {
    if (output.attachmentId) ids.add(output.attachmentId)
    for (const version of output.versions) if (version.attachmentId) ids.add(version.attachmentId)
  }
  return ids
}

// The workbench retains six entries. Customer history keeps every recorded action in its own scope.
export function visitActivity(snapshot: Pick<Snapshot, 'projects' | 'outputs'>, add: (activity: Activity) => void) {
  const events = new Map<string, { project: Project; event: BusinessEvent }>()
  const outputFiles = managedAttachments(snapshot.outputs)
  for (const project of snapshot.projects) {
    if (project.archivedAt) add({ project, id: 'archive:' + project.id, icon: 'archive', title: '归档项目 ' + project.name, at: Date.parse(project.archivedAt) })
    if (project.createdAt) add({ project, id: project.id, icon: 'cube', title: '新建项目 ' + project.name, at: Date.parse(project.createdAt) })
    for (const event of project.events) {
      events.set(event.id, { project, event })
      if (event.createdAt) add({ project, event, id: event.id, icon: 'event', title: '新建事项 ' + event.name, at: Date.parse(event.createdAt) })
      for (const item of event.items) {
        for (const file of item.attachments) {
          if (!outputFiles.has(file.id)) add({ project, event, id: file.id, target: 'attachment:' + file.id, icon: 'file', title: '添加附件 ' + file.name, at: Date.parse(file.createdAt) })
        }
        for (const task of item.tasks) {
          if (task.done && task.completedAt) add({ project, event, id: task.id, target: 'task:' + task.id, icon: 'check', title: `完成 ${item.name} · ${task.name}`, at: Date.parse(task.completedAt) })
        }
      }
    }
  }
  for (const output of snapshot.outputs) {
    const target = events.get(output.eventId)
    if (!target || target.project.id !== output.projectId) continue
    for (const version of output.versions) {
      if (version.status !== 'confirmed') continue
      const title = version.version === 1 ? '新增产出 ' + version.fileName : `更新产出 ${version.fileName} · V${version.version}`
      add({ ...target, id: version.id, target: 'version:' + version.id, icon: 'file', title, at: Date.parse(version.createdAt) })
    }
  }
}
