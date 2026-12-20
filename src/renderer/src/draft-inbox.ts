import { isSupportedDocumentName, type EditSession, type Project } from '../../shared/model'

export function hasSupportedDraft(session: EditSession) {
  return (session.fileExists && isSupportedDocumentName(session.fileName)) || session.extraFiles.some(isSupportedDocumentName)
}

export function hasCompetingDraft(session: EditSession, sessions: readonly EditSession[]) {
  return sessions.some(other => other.id !== session.id && other.projectId === session.projectId &&
    (session.outputId ? other.outputId === session.outputId
      : !other.outputId && other.itemId === session.itemId && other.sourceKind === session.sourceKind && other.sourceId === session.sourceId))
}

/** Direct saving requires one unambiguous, modified draft for this target. */
export function canSaveDraftDirectly(session: EditSession, sessions: readonly EditSession[]) {
  return session.fileExists && session.modified && !session.locked && !session.extraFiles.length &&
    isSupportedDocumentName(session.fileName) && !hasCompetingDraft(session, sessions)
}

export function draftBadge(session: EditSession) {
  if (!session.fileExists && !session.extraFiles.length) return { label: '找不到草稿', tone: 'danger' }
  if (!hasSupportedDraft(session)) return { label: '不支持此格式', tone: 'orange' }
  if (session.locked) return { label: '文档占用中', tone: 'orange', live: true }
  if (session.extraFiles.length) return { label: '有另存件', tone: 'orange' }
  if (session.modified) return { label: '草稿已修改', tone: 'green' }
  return { label: '编辑中', tone: 'neutral', live: true }
}

export function draftProjectOptions(projects: Project[]) {
  const names = new Map<string, number>()
  const customers = new Map<string, number>()
  for (const project of projects) {
    names.set(project.name, (names.get(project.name) ?? 0) + 1)
    const key = JSON.stringify([project.name, project.customer])
    customers.set(key, (customers.get(key) ?? 0) + 1)
  }
  return projects.map(project => {
    const sameName = (names.get(project.name) ?? 0) > 1
    const sameCustomer = (customers.get(JSON.stringify([project.name, project.customer])) ?? 0) > 1
    const detail = sameName ? [project.customer, sameCustomer ? project.id : ''].filter(Boolean).join(' · ') : ''
    return { id: project.id, label: detail ? `${project.name} · ${detail}` : project.name }
  })
}

export function draftRows(projects: Project[], sessions: EditSession[], keyword: string, projectId = '') {
  const words = keyword.trim().toLocaleLowerCase()
  return sessions.flatMap(session => {
    if (projectId && session.projectId !== projectId) return []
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
