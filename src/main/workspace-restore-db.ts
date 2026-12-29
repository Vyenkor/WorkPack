import Database from 'better-sqlite3'
import path from 'node:path'
import { z } from 'zod'
import { PENDING_VIEW_PREFERENCE_KEY } from '../shared/model'
import { parseProjectLink } from './linear-project-links'
import { parseImportBatch } from './linear-import-history'
import { parseIssueLink, verifyIssueProjects } from './linear-issue-links'
import type { WorkPackService } from './service'
import { portablePath } from './workspace-backup-paths'
import { outputVersionDetails } from './output-version-details'

type Column = { name: string; type: string }
type Row = Record<string, string | number | null>
const uuid = z.string().uuid()

// Validate legacy v17 rows during restore without exposing them to the application.
const legacyText = z.string().trim().max(4000).refine(value => !value.includes('\0'))
const legacyRow = z.object({
  name: z.string().trim().min(1).max(100).refine(value => !/[\r\n\0]/.test(value)),
  contact: legacyText, note: legacyText
}).strict()

function normalizeLegacyRow(row: Row) {
  const profile = legacyRow.safeParse(row)
  if (!profile.success || profile.data.name !== row.name) throw new Error('备份中的旧版记录无效。')
  row.contact = profile.data.contact
  row.note = profile.data.note
}

function normalizeRow(table: string, row: Row, projectFolders: Map<string, string>) {
  if ('id' in row && !uuid.safeParse(row.id).success) throw new Error('备份记录标识无效。')
  if (table === 'linear_project_links') parseProjectLink(row)
  if (table === 'linear_issue_links') parseIssueLink(row)
  if (table === 'linear_issue_imports') parseImportBatch(row)
  if (table === 'output_version_details') {
    const parsed = outputVersionDetails.safeParse({ note: row.note, operator: row.operator_name })
    if (!parsed.success) throw new Error('备份中的产出版本说明或操作人无效。')
    row.note = parsed.data.note
    row.operator_name = parsed.data.operator
  }
  if (table === 'customers') normalizeLegacyRow(row)
  if (table === 'project_archives' && !z.iso.datetime().safeParse(row.archived_at).success) {
    throw new Error('备份中的项目归档时间无效。')
  }
  if (table === 'projects') {
    const folder = projectFolders.get(String(row.id))
    if (!folder) throw new Error('项目与备份清单不一致。')
    row.folder = folder
  }
  if (table === 'events' && row.date !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(String(row.date))) {
    throw new Error('事项日期格式无效。')
  }
  for (const key of ['path', 'draft_path']) {
    if (!(key in row) || (table === 'output_versions' && row[key] === '')) continue
    const raw = row[key]
    if (typeof raw !== 'string') throw new Error('备份没有登记文件路径。')
    const parts = portablePath(raw.replaceAll('\\', '/'))
    row[key] = parts.join(path.sep)
    if (key === 'draft_path') {
      if (parts.length !== 4 || parts[0] !== '.workpack' || parts[1] !== 'editing' ||
          parts[2] !== row.id || parts[3] !== row.file_name) throw new Error('草稿目录与登记记录不符。')
    } else if (/^\.workpack(?:-project\.json)?$/i.test(parts[0])) throw new Error('登记文件不能指向受管目录。')
  }
  // An executable remembered by a different installation cannot be trusted here.
  if (table === 'edit_sessions') row.editor_id = 'system'
  if (table === 'pending_operations' || (table === 'output_git_heads' && row.pending !== null)) {
    throw new Error('备份中还有未完成的文件操作。')
  }
  if (table === 'outputs' && (!Number.isSafeInteger(row.current_version) || Number(row.current_version) < 1 || Number(row.current_version) > 1_000_000)) {
    throw new Error('产出版本号无效。')
  }
}

/** Only data enters the new database. Use WorkPack's own tables, constraints, indexes and triggers. */
export function importWorkspaceRows(file: string, service: WorkPackService, projectFolders: Map<string, string>, schema: number) {
  const source = new Database(file, { readonly: true, fileMustExist: true })
  const target = service.db
  try {
    source.pragma('trusted_schema = OFF')
    if (source.pragma('user_version', { simple: true }) !== schema) throw new Error('备份数据库版本不匹配。')
    const tables = target.prepare<[], { name: string }>(`SELECT name FROM main.sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'
      ORDER BY name='activity_times', name`).all().map(row => row.name)
      .filter(name => schema >= 10 || name !== 'linear_project_links')
      .filter(name => schema >= 11 || name !== 'linear_project_overrides')
      .filter(name => schema >= 12 || name !== 'linear_issue_links')
      .filter(name => schema >= 13 || name !== 'linear_issue_imports')
      .filter(name => schema >= 14 || name !== 'output_restore_sources')
      .filter(name => schema >= 15 || name !== 'output_version_details')
      .filter(name => schema >= 16 || name !== 'project_archives')
      .filter(name => schema >= 17 || name !== 'customers')
    const available = source.prepare<[], { name: string; type: string }>(
      "SELECT name, type FROM pragma_table_list WHERE schema='main' AND name NOT LIKE 'sqlite_%'"
    ).all()
    if (available.length !== tables.length || available.some(row => row.type !== 'table' || !tables.includes(row.name))) {
      throw new Error('备份数据库的表与当前版本不匹配。')
    }
    if (source.pragma('quick_check', { simple: true }) !== 'ok' || source.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('备份数据库未通过完整性检查。')
    }
    target.transaction(() => {
      target.pragma('defer_foreign_keys = ON')
      for (const table of tables) {
        // Insert triggers made fresh timestamps while importing. Restore the original timestamps last.
        if (table === 'activity_times') target.exec('DELETE FROM activity_times')
        const columns = target.prepare<[string], Column>('SELECT name, type FROM pragma_table_info(?)').all(table)
        const saved = source.prepare<[string], Column>('SELECT name, type FROM pragma_table_xinfo(?)').all(table)
        if (columns.length !== saved.length || columns.some(col => !saved.some(c => c.name === col.name && c.type === col.type))) {
          throw new Error('备份数据库字段与当前版本不匹配。')
        }
        // Identifiers below are taken exclusively from our freshly created database.
        const names = columns.map(col => '"' + col.name + '"').join(', ')
        const insert = target.prepare(`INSERT INTO "${table}" (${names}) VALUES (${columns.map(() => '?').join(', ')})`)
        for (const row of source.prepare<[], Row>(`SELECT ${names} FROM "${table}" ORDER BY rowid`).iterate()) {
          if (table === 'preferences' && row.key !== PENDING_VIEW_PREFERENCE_KEY) continue
          for (const col of columns) {
            const value = row[col.name]
            if (value !== null && (col.type === 'INTEGER' ? !Number.isSafeInteger(value) :
                typeof value !== 'string' || value.includes('\0'))) throw new Error('备份记录类型无效。')
          }
          normalizeRow(table, row, projectFolders)
          insert.run(...columns.map(col => row[col.name]))
        }
      }
      verifyIssueProjects(target)
      if (target.prepare(`SELECT 1 FROM output_restore_sources r
          JOIN output_versions v ON v.id=r.version_id
          LEFT JOIN output_versions src ON src.id=r.source_id
          WHERE r.source_number>=v.version OR (r.source_id IS NOT NULL AND
            (src.output_id<>v.output_id OR src.version<>r.source_number OR src.sha256<>v.sha256))
          LIMIT 1`).get()) throw new Error('备份中的产出恢复来源不一致。')
      if (target.prepare('PRAGMA foreign_key_check').get()) throw new Error('恢复后的记录关联不完整。')
    })()
  } finally { source.close() }
}
