import { normalizeSearchText, searchTerms } from '../../shared/search-text'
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

export function draftRows(projects: Project[], sessions: EditSession[], keyword: string, projectId = '') {
  const terms = searchTerms(keyword)
  return sessions.flatMap(session => {
    if (projectId && session.projectId !== projectId) return []
    const project = projects.find(p => p.id === session.projectId)
    const event = project?.events.find(e => e.id === session.eventId)
    const item = event?.items.find(i => i.id === session.itemId)
    if (!project || !event || !item) return []
    const badge = draftBadge(session)
    if (terms.length) {
      const text = normalizeSearchText([project.name, event.name, item.name, session.fileName, badge.label, ...session.extraFiles].join(' '))
      if (!terms.every(term => text.includes(term))) return []
    }
    return [{ session, project, event, item, badge }]
  }).sort((a, b) => b.session.updatedAt.localeCompare(a.session.updatedAt) || a.session.id.localeCompare(b.session.id))
}
