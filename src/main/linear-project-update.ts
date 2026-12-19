import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  chosenProjectFields, linearProjectFields, projectFields,
  type LinearCustomer, type LinearProjectDetails, type LinearProjectField, type LinearProjectSource, type LinearProjectUpdate
} from '../shared/linear'
import { sourceSchema } from './linear-project-links'
import { linearId } from './linear-projects'
import { safeName, type WorkPackService } from './service'

export const projectUpdateChoice = z.object({
  ticket: z.uuid(), customerId: linearId.optional(),
  follow: z.array(z.enum(projectFields)).max(projectFields.length).refine(keys => new Set(keys).size === keys.length)
}).strict()

export function projectUpdatePreview(service: WorkPackService, projectId: string, previous: LinearProjectDetails,
  next: LinearProjectSource, customerUnavailable: boolean): LinearProjectUpdate {
  const blocked = blockedFields(service, projectId, previous, next, customerUnavailable)
  return { state: 'ready', ticket: randomUUID(), projectId, previous, next, customerUnavailable, blocked }
}

function blockedFields(service: WorkPackService, projectId: string, previous: LinearProjectDetails,
  next: LinearProjectSource, customerUnavailable: boolean) {
  const blocked: LinearProjectUpdate['blocked'] = {}
  const fields = linearProjectFields(next.project, next.customer)
  try {
    safeName(fields.name)
    if (fields.name !== previous.local.name && service.db.prepare(
      'SELECT 1 FROM projects WHERE name=? COLLATE NOCASE AND id<>?'
    ).get(fields.name, projectId)) blocked.name = '本地已有同名项目'
  } catch { blocked.name = '来源名称不适用于本地项目' }
  if (!fields.owner) blocked.owner = '来源未指定负责人'
  else if (fields.owner.length > 100) blocked.owner = '负责人超过 100 个字符'
  if (!next.customer) blocked.customer = '未关联客户'
  else if (customerUnavailable) blocked.customer = '客户关联暂不可用，保留上次记录'
  else if (fields.customer.length > 100) blocked.customer = '客户名称超过 100 个字符'
  for (const key of ['plannedStart', 'targetDate'] as const) {
    if (fields[key].startsWith('0000')) blocked[key] = '日期超出可用范围'
  }
  return blocked
}

/** Keep all filesystem paths intact. Only an explicit choice may adopt a new display name. */
export function applyProjectUpdate(service: WorkPackService, draft: LinearProjectUpdate,
  follow: LinearProjectField[], choice?: LinearCustomer) {
  const { db } = service
  const { projectId, next, previous } = draft
  const incoming = sourceSchema.parse({ ...next, customer: choice ?? next.customer })
  const customerUnavailable = draft.customerUnavailable && !choice
  return db.transaction(() => {
    const current = service.linearProjectSource(projectId)
    if (!isDeepStrictEqual(current, previous) || current.workspaceId !== incoming.workspaceId ||
      current.project.id !== incoming.project.id || current.customer?.id !== next.customer?.id) {
      throw new Error('项目或来源已变化，请重新预览。')
    }
    // A conflicting local project could have been created while the preview was open.
    const blocked = blockedFields(service, projectId, previous, incoming, customerUnavailable)
    for (const field of follow) if (blocked[field]) throw new Error(blocked[field])
    const values = chosenProjectFields({ ...draft, next: incoming }, follow)
    if (values.plannedStart && values.targetDate && values.plannedStart > values.targetDate) {
      throw new Error('目标完成日期不能早于计划开始日期。请核对两个日期的选择。')
    }
    db.prepare(`UPDATE projects SET name=?, customer=?, owner=?, planned_start=?, target_date=?, urgency=?
      WHERE id=?`).run(values.name, values.customer, values.owner, values.plannedStart, values.targetDate, values.urgency, projectId)
    db.prepare('UPDATE linear_project_links SET source_json=?, synced_at=? WHERE project_id=?')
      .run(JSON.stringify(incoming), new Date().toISOString(), projectId)
    db.prepare('DELETE FROM linear_project_overrides WHERE project_id=?').run(projectId)
    const pin = db.prepare('INSERT INTO linear_project_overrides(project_id,field) VALUES (?,?)')
    for (const key of projectFields) {
      if (follow.includes(key)) continue
      if (customerUnavailable && key === 'customer' && !previous.localFields.includes(key)) continue
      pin.run(projectId, key)
    }
    return {
      updated: follow.filter(key => previous.local[key] !== values[key]),
      kept: projectFields.filter(key => !follow.includes(key))
    }
  })()
}
