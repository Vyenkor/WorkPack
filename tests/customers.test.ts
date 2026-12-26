import { afterEach, beforeEach, expect, it } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WorkPackService } from '../src/main/service'

let root: string
let service: WorkPackService
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-customers-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
})
afterEach(() => {
  service.close()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

const customer = { name: '云峰', contact: '陈经理', note: '周五对账' }
function create(name: string, client = customer.name) {
  return service.saveProject({ name, customer: client, contact: name + '专线', owner: '陈工', note: '' })
}

it('validates customer fields and blocks duplicates and deletion of linked profiles', () => {
  for (const name of ['', '  ', '客户\n甲', 'A'.repeat(101)]) expect(() => service.saveCustomer({ ...customer, name })).toThrow()
  expect(() => service.saveCustomer({ ...customer, note: 'n'.repeat(4001) })).toThrow()
  expect(() => service.saveCustomer({ ...customer, contact: 'x\0y' })).toThrow()
  expect(() => service.saveCustomer({ ...customer, unknown: true })).toThrow()
  expect(service.saveCustomer({ ...customer, name: ' 云峰 ' })).toBe(customer.name)
  expect(() => service.saveCustomer(customer)).toThrow('同名')
  service.deleteCustomer(customer.name)
  const id = create('第一期')
  expect(() => service.saveCustomer(customer)).toThrow('同名')
  service.saveCustomer({ ...customer, previousName: customer.name })
  service.setProjectArchived({ projectId: id, archived: true })
  expect(() => service.deleteCustomer(customer.name)).toThrow('关联项目')
  expect(service.snapshot().customers).toEqual([customer])
  expect(service.snapshot().projects[0].contact).toBe('第一期专线')
})

it('checks the exact project set before renaming and keeps contacts, folders and archive status', () => {
  const a = create('一期'), b = create('二期')
  create('三期', '云峰分部')
  service.setProjectArchived({ projectId: a, archived: true })
  const before = service.snapshot()
  const update = { ...customer, previousName: customer.name, name: '云峰总部', projectIds: [b, a] }
  expect(() => service.saveCustomer({ ...update, name: '云峰分部' })).toThrow('同名')
  expect(() => service.saveCustomer({ ...update, projectIds: [a] })).toThrow('已变化')
  expect(service.snapshot().projects).toEqual(before.projects)
  service.saveCustomer(update)
  expect(service.snapshot().projects).toEqual(before.projects.map(p => p.customer === customer.name ? { ...p, customer: update.name } : p))
  expect(service.snapshot().customers).toEqual([{ ...customer, name: update.name }])
  expect(() => service.saveCustomer(update)).toThrow('已变化')
})

it('rolls back the entire edit if profile storage fails', () => {
  const id = create('合同')
  service.saveCustomer({ ...customer, previousName: customer.name })
  const before = service.snapshot()
  service.db.exec("CREATE TEMP TRIGGER fail_profile BEFORE INSERT ON customers BEGIN SELECT RAISE(ABORT,'storage failed'); END")
  expect(() => service.saveCustomer({ ...customer, previousName: customer.name, name: '新名称', projectIds: [id] })).toThrow('storage failed')
  expect(service.snapshot()).toEqual(before)
})

it('excludes removed projects from rename and retains their previous customer on restore', () => {
  const visible = create('今年')
  const hidden = create('去年')
  const eventId = service.createLibraryEvent({ projectId: hidden, name: '验收' })
  service.saveItem({ eventId, name: '合同', note: '' })
  const project = service.snapshot().projects.find(p => p.id === hidden)!
  const file = path.join(project.folder, '合同.pdf')
  fs.writeFileSync(file, 'signed')
  service.recordOutput(file, { projectId: hidden, itemId: project.events[0].items[0].id, outputId: randomUUID(),
    imported: true, version: 1, sha256: createHash('sha256').update('signed').digest('hex') })
  service.removeRecord({ kind: 'project', targetId: hidden })
  const removal = service.snapshot().removed![0]
  service.saveCustomer({ ...customer, previousName: customer.name, name: '新云峰', projectIds: [visible] })
  service.restoreRecord(removal.id)
  const projects = service.snapshot().projects
  expect(projects.find(p => p.id === visible)?.customer).toBe('新云峰')
  expect(projects.find(p => p.id === hidden)?.customer).toBe(customer.name)
})
