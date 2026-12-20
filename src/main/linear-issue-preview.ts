import { randomUUID } from 'node:crypto'
import type { LinearIdentity, LinearPage } from '../shared/linear'
import type { LinearIssue, LinearIssueImport, LinearIssuePage, LinearIssuesInput } from '../shared/linear-issues'

type ProjectLink = { workspaceId: string; externalId: string }
const expired = '事项预览已变化，请重新读取后勾选。'

/** One import dialog owns the current page sequence. Only source values read by the main process can be linked. */
export class IssuePreview {
  readonly id = randomUUID()
  private readonly items = new Map<string, LinearIssue>()
  private readonly cursors = new Set<string>()
  private latest?: { after: string | null; page: LinearIssuePage }

  constructor(private readonly scope: object, private readonly project: ProjectLink,
    private readonly query: LinearIssuesInput) {}

  accepts(scope: object, link: ProjectLink, query: LinearIssuesInput) {
    return this.scope === scope && this.query.projectId === query.projectId &&
      this.project.workspaceId === link.workspaceId && this.project.externalId === link.externalId &&
      this.query.search === query.search && query.after !== null &&
      (this.latest?.page.next === query.after || this.latest?.after === query.after)
  }

  // The renderer may have cancelled after IPC completed and still hold the previous cursor.
  replay(after: string | null) {
    if (after && this.latest?.after === after) return this.latest.page
  }

  add(page: LinearPage<LinearIssue>, after: string | null): LinearIssuePage {
    if (page.next && this.cursors.has(page.next)) throw new Error('Linear 重复返回同一页，请重试。')
    if (page.next) this.cursors.add(page.next)
    for (const issue of page.items) this.items.set(issue.id, issue)
    this.latest = { after, page: { ...page, previewId: this.id } }
    return this.latest.page
  }

  selected(scope: object, user: LinearIdentity, input: LinearIssueImport) {
    if (this.scope !== scope || this.id !== input.previewId || this.query.projectId !== input.projectId ||
        this.project.workspaceId !== user.workspaceId) throw new Error(expired)
    return input.selections.map(selection => {
      const issue = this.items.get(selection.externalId)
      if (!issue || issue.projectId !== this.project.externalId || issue.updatedAt !== selection.updatedAt) {
        throw new Error(expired)
      }
      return { issue, values: selection.values }
    })
  }
}
