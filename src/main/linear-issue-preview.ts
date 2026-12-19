import { randomUUID } from 'node:crypto'
import type { LinearIdentity, LinearPage } from '../shared/linear'
import type { LinearIssue, LinearIssueImport, LinearIssuePage, LinearIssuesInput } from '../shared/linear-issues'

type ProjectLink = { workspaceId: string; externalId: string }
const expired = '事项预览已变化，请重新读取后勾选。'

/** One import dialog owns the current page sequence. Only source values read by the main process can be linked. */
export class IssuePreview {
  readonly id = randomUUID()
  private readonly items = new Map<string, LinearIssue>()
  private next: string | null = null

  constructor(private readonly scope: object, private readonly project: ProjectLink,
    private readonly query: LinearIssuesInput) {}

  accepts(scope: object, link: ProjectLink, query: LinearIssuesInput) {
    return this.scope === scope && this.query.projectId === query.projectId &&
      this.project.workspaceId === link.workspaceId && this.project.externalId === link.externalId &&
      this.query.search === query.search && query.after !== null && this.next === query.after
  }

  add(page: LinearPage<LinearIssue>): LinearIssuePage {
    for (const issue of page.items) this.items.set(issue.id, issue)
    this.next = page.next
    return { ...page, previewId: this.id }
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
