import type Database from 'better-sqlite3'
import { z } from 'zod'
import type { CustomerProfile } from '../shared/model'

const customerName = z.string().trim().min(1, '请填写客户名称').max(100).refine(value => !/[\r\n\0]/.test(value), '客户名称含无效字符')
const text = z.string().trim().max(4000).refine(value => !value.includes('\0'), '含无效字符')
export const customerProfile = z.object({ name: customerName, contact: text, note: text }).strict()
const customerInput = customerProfile.extend({
  previousName: customerName.optional(),
  projectIds: z.array(z.uuid()).optional()
})

// Unedited profiles come directly from visible projects. No rows are written on upgrade.
export function installCustomers(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS customers (
    name TEXT PRIMARY KEY NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
    contact TEXT NOT NULL CHECK(length(contact) <= 4000),
    note TEXT NOT NULL CHECK(length(note) <= 4000)
  )`)
}

export function savedCustomers(db: Database.Database) {
  return db.prepare<[], CustomerProfile>('SELECT name, contact, note FROM customers').all()
}

function hasProfile(db: Database.Database, name: string) {
  return db.prepare('SELECT 1 FROM customers WHERE name=?').get(name)
}

function renameCustomer(db: Database.Database, name: string, next: string, confirmed: string[]) {
  const ids = new Set(confirmed)
  const projects = db.prepare<[string], { id: string }>('SELECT id FROM active_projects WHERE customer=?').all(name)
  if (projects.length !== ids.size || projects.some(project => !ids.has(project.id))) {
    throw new Error('关联项目已变化，请重新确认。')
  }
  // Keep local overrides for linked projects. Removed projects retain the name they had on removal.
  db.prepare(`INSERT OR IGNORE INTO linear_project_overrides (project_id, field)
    SELECT p.id, 'customer' FROM active_projects p JOIN linear_project_links l ON l.project_id=p.id
    WHERE p.customer=?`).run(name)
  db.prepare('UPDATE projects SET customer=? WHERE id IN (SELECT id FROM active_projects WHERE customer=?)').run(next, name)
  db.prepare('DELETE FROM customers WHERE name=?').run(name)
}

export function saveCustomer(db: Database.Database, input: unknown) {
  const { name, contact, note, previousName, projectIds } = customerInput.parse(input)
  return db.transaction(() => {
    const linked = db.prepare('SELECT 1 FROM active_projects WHERE customer=? LIMIT 1')
    if (previousName && !hasProfile(db, previousName) && !linked.get(previousName)) throw new Error('客户档案已变化，请刷新。')
    if (name !== previousName) {
      if (hasProfile(db, name) || linked.get(name)) throw new Error('已有同名客户')
      if (previousName) renameCustomer(db, previousName, name, projectIds ?? [])
    }
    db.prepare(`INSERT INTO customers(name, contact, note) VALUES (?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET contact=excluded.contact, note=excluded.note`).run(name, contact, note)
    return name
  })()
}

export function deleteCustomer(db: Database.Database, input: unknown) {
  const name = customerName.parse(input)
  const result = db.prepare(`DELETE FROM customers WHERE name=?
    AND NOT EXISTS (SELECT 1 FROM active_projects WHERE customer=?)`).run(name, name)
  if (!result.changes) throw new Error('客户仍有关联项目或已删除。')
}
