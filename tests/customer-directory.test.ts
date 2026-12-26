import { expect, it } from 'vitest'
import type { Item, OutputVersion, Project, ProjectOutput } from '../src/shared/model'
import { customerContact, customerDirectory, customerHistory, customerMaterials, customerOutputs } from '../src/renderer/src/customers'

const now = '2026-12-26T09:00:00Z'

function project(id: string, customer = '北辰', contact = '陈工'): Project {
  return {
    id, name: '交付', customer, contact, folder: '', folderExists: true, owner: '周宁', note: '', createdAt: now,
    events: [{ id: 'e-' + id, projectId: id, templateId: '', templateIds: [], date: '', name: '验收', owner: '', items: [], createdAt: now }]
  }
}
function version(number: number): OutputVersion {
  return {
    id: 'v' + number, outputId: 'o', version: number, attachmentId: 'a' + number, fileName: '合同.pdf',
    path: '', sha256: '', exists: true, contentMismatch: false, status: 'confirmed', reversible: true,
    createdAt: new Date(Date.parse(now) + number * 1000).toISOString()
  }
}

it('uses exact stored names for membership and only suggests unambiguous contacts', () => {
  const first = project('1', 'A区')
  const second = { ...project('2', 'A区', '陈工 '), archivedAt: now }
  const projects = [first, second, project('3', 'Ａ区'), project('4', 'a区'), project('5', '')]
  const directory = customerDirectory(projects, [{ name: '预备客户', contact: '周工', note: '' }])
  expect(directory.size).toBe(4)
  expect(directory.get('预备客户')?.projects).toEqual([])
  expect(directory.get('A区')?.projects).toEqual([first, second])
  expect(customerContact(directory.get('A区')!)).toBe('陈工')
  second.contact = '刘工'
  expect(customerContact(customerDirectory(projects).get('A区')!)).toBe('')
  const saved = customerDirectory(projects, [{ name: 'A区', contact: '陈工', note: '核对交付' }]).get('A区')!
  expect(saved.contacts).toEqual(['陈工', '刘工'])
  expect(customerContact(saved)).toBe('陈工')
})

it('lists managed versions once, retains independent files and exposes the correct origin of each activity', () => {
  const current = project('p')
  const item: Item = {
    id: 'i', eventId: 'e-p', templateId: null, name: '合同', note: '',
    tasks: [{ id: 't', itemId: 'i', name: '复核', done: true, completedAt: now, position: 1 }],
    attachments: ['a1', 'a2', 'other'].map(id => ({ id, itemId: 'i', name: id, path: '', exists: id !== 'other', createdAt: now }))
  }
  current.events[0].items.push(item, { ...item, name: '盖章回执', id: 'empty', attachments: [], tasks: [] })
  const archived = { ...project('q'), archivedAt: now }
  const customer = customerDirectory([current, archived]).get('北辰')!
  const output: ProjectOutput = {
    id: 'o', name: '合同', projectId: 'p', eventId: 'e-p', itemId: 'i', attachmentId: 'a2', fileName: '合同.pdf',
    currentVersion: 2, versions: [version(1), version(2)], pendingVersions: [], finalVersionId: 'v1', path: '', sha256: '',
    exists: true, contentMismatch: false, createdAt: now, updatedAt: now
  }
  const other = { ...output, projectId: 'other' }
  const outputs = customerOutputs(customer, [output, other])
  expect(outputs).toEqual([output])
  const materials = customerMaterials(customer, [output, other])
  expect(materials).toHaveLength(3)
  expect(materials[0]).toMatchObject({ name: '合同.pdf', target: 'version:v2', version: 2, final: 1 })
  expect(customerMaterials(customer, [{ ...output, name: '交付协议' }])[0]).toMatchObject({ name: '交付协议', fileName: '合同.pdf' })
  expect(materials[1]).toMatchObject({ target: 'attachment:other', warning: '附件失效' })
  expect(materials[2]).toMatchObject({ target: 'item:empty', warning: '未上传' })
  const history = customerHistory(customer, [output, other])
  expect(history).toHaveLength(9)
  expect(history.slice(0, 2).map(row => row.target)).toEqual(['version:v2', 'version:v1'])
  expect(history.map(row => row.target).filter(Boolean)).toEqual(['version:v2', 'version:v1', 'attachment:other', 'task:t'])
  expect(history.filter(row => row.icon === 'archive').map(row => row.project)).toEqual([archived])
  output.versions[1].status = 'unverified'
  expect(customerMaterials(customer, outputs)[0].warning).toBe('待核对')
  expect(customerHistory(customer, outputs).some(entry => entry.target === 'version:v2')).toBe(false)
  output.versions = []
  output.exists = false
  expect(customerMaterials(customer, outputs)[0]).toMatchObject({ target: 'output:o', warning: '文件失效' })
})
