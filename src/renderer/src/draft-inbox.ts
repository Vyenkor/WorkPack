import { isSupportedDocumentName, type EditSession, type Project } from '../../shared/model'

export function hasSupportedDraft(session: EditSession) {
  return (session.fileExists && isSupportedDocumentName(session.fileName)) || session.extraFiles.some(isSupportedDocumentName)
}

export function draftBadge(session: EditSession) {
  if (!session.fileExists && !session.extraFiles.length) return { label: '找不到草稿', tone: 'danger' }
  if (!hasSupportedDraft(session)) return { label: '不支持此格式', tone: 'orange' }
  if (session.locked) return { label: '文档占用中', tone: 'orange', live: true }
  if (session.extraFiles.length) return { label: '有另存件', tone: 'orange' }
  if (session.modified) return { label: '草稿已修改', tone: 'green' }
  return { label: '编辑中', tone: 'neutral', live: true }
}

export function draftRows(projects: Project[], sessions: EditSession[], keyword: string) {
  const words = keyword.trim().toLocaleLowerCase()
  return sessions.flatMap(session => {
    const project = projects.find(p => p.id === session.projectId)
    const event = project?.events.find(e => e.id === session.eventId)
    const item = event?.items.find(i => i.id === session.itemId)
    if (!project || !event || !item) return []
    const badge = draftBadge(session)
    if (words && ![project.name, event.name, item.name, session.fileName, badge.label, ...session.extraFiles]
      .some(value => value.toLocaleLowerCase().includes(words))) return []
    return [{ session, project, event, item, badge }]
  }).sort((a, b) => b.session.updatedAt.localeCompare(a.session.updatedAt) || a.session.id.localeCompare(b.session.id))
}
