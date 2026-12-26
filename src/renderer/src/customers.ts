import { finalVersion, type BusinessEvent, type CustomerProfile, type Item, type Project, type ProjectOutput } from '../../shared/model'
import { compareNames } from './name-sort'
import { visitActivity, type Activity } from './project-activity'

export interface Customer extends CustomerProfile {
  projects: Project[]
  contacts: string[]
}

/** Search folds case and width. Profile identity uses the stored name exactly, like project filters. */
export function customerDirectory(projects: Project[], profiles: CustomerProfile[] = []) {
  const directory = new Map<string, Customer>()
  for (const profile of profiles) directory.set(profile.name, { ...profile, projects: [], contacts: [] })
  for (const project of projects) {
    const name = project.customer
    if (!name.trim()) continue
    let customer = directory.get(name)
    if (!customer) {
      customer = { name, contact: '', note: '', projects: [], contacts: [] }
      directory.set(name, customer)
    }
    customer.projects.push(project)
  }
  for (const customer of directory.values()) {
    const contacts = [customer.contact, ...customer.projects.map(project => project.contact.trim())]
    customer.contacts = [...new Set(contacts.filter(Boolean))]
  }
  return directory
}

export function sortedCustomers(directory: Map<string, Customer>) {
  return [...directory.values()].sort((a, b) => compareNames(a.name, b.name))
}

export function customerContact(customer: Customer) {
  return customer.contact || (customer.contacts.length === 1 ? customer.contacts[0] : '')
}

export function customerOutputs(customer: Customer, outputs: ProjectOutput[]) {
  const ids = new Set(customer.projects.map(project => project.id))
  return outputs.filter(output => ids.has(output.projectId))
}

export function customerHistory(customer: Customer, outputs: ProjectOutput[]) {
  const rows: Activity[] = []
  visitActivity({ projects: customer.projects, outputs }, entry => {
    if (Number.isFinite(entry.at)) rows.push(entry)
  })
  return rows.sort((a, b) => b.at - a.at)
}

export interface CustomerMaterial {
  project: Project
  event: BusinessEvent
  item: Item
  target: string
  name: string
  fileName?: string
  version?: number
  final?: number
  warning?: string
}

function outputMaterial(project: Project, event: BusinessEvent, item: Item, output: ProjectOutput): CustomerMaterial {
  const current = output.versions.find(v => v.version === output.currentVersion && v.status !== 'deleted' && v.status !== 'missing')
  const warning = current?.status === 'unverified' ? '待核对' : !output.exists ? '文件失效' :
    output.contentMismatch ? '内容不一致' : current?.archiveMissing ? '版本库不可用' : ''
  const fileName = current?.originalName || output.fileName
  const name = fileName.replace(/\.[^.]+$/, '') === output.name ? fileName : output.name
  return {
    project, event, item, name, fileName,
    target: current ? 'version:' + current.id : 'output:' + output.id,
    version: output.currentVersion, final: finalVersion(output)?.version, warning
  }
}

/** A managed version may share a physical attachment. Only independent attachments get another row. */
export function customerMaterials(customer: Customer, outputs: ProjectOutput[]) {
  const byItem = new Map<string, ProjectOutput[]>()
  for (const output of outputs) {
    const group = byItem.get(output.itemId)
    if (group) group.push(output)
    else byItem.set(output.itemId, [output])
  }
  const rows: CustomerMaterial[] = []
  for (const project of customer.projects) for (const event of project.events) for (const item of event.items) {
    const start = rows.length
    const claimed = new Set<string>()
    for (const output of byItem.get(item.id) ?? []) {
      if (output.projectId !== project.id || output.eventId !== event.id) continue
      if (output.attachmentId) claimed.add(output.attachmentId)
      for (const version of output.versions) {
        if (version.attachmentId && version.status !== 'deleted' && version.status !== 'missing') claimed.add(version.attachmentId)
      }
      rows.push(outputMaterial(project, event, item, output))
    }
    for (const file of item.attachments) {
      if (claimed.has(file.id)) continue
      rows.push({ project, event, item, target: 'attachment:' + file.id, name: file.name, warning: file.exists ? '' : '附件失效' })
    }
    if (rows.length === start) rows.push({ project, event, item, target: 'item:' + item.id, name: item.name, warning: '未上传' })
  }
  return rows
}

export const customerTabs = [
  { id: 'projects', label: '项目' }, { id: 'materials', label: '资料' }, { id: 'history', label: '历史记录' }
] as const
export type CustomerTab = typeof customerTabs[number]['id']
export const customerBatch = 30
export interface CustomerFilter {
  keyword: string
  selected: Record<string, string>
  limit: number
}
export function newCustomerFilter(): CustomerFilter {
  return { keyword: '', selected: {}, limit: customerBatch }
}
export function newCustomerView() {
  return { tab: 'projects' as CustomerTab, projects: newCustomerFilter(), materials: newCustomerFilter(), history: newCustomerFilter() }
}
export type CustomerView = ReturnType<typeof newCustomerView>
