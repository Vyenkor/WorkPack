import path from 'node:path'
import type Database from 'better-sqlite3'

// A fast negative check for one export batch. A matching name still requires
// the regular canonical path check, including aliases and hidden records.
export class ExportReservations {
  private names: Set<string> | undefined
  private revision?: { local: number; external: number }

  constructor(private readonly db: Database.Database, private readonly batchSize: number) {}

  private readNames() {
    // Avoid a synchronous scan of a large library for a small batch. Only
    // read names when that costs fewer rows than the repeated root checks.
    const overBudget = this.db.prepare<[number]>(`
      SELECT 1 FROM assets UNION ALL SELECT 1 FROM attachments
      UNION ALL SELECT 1 FROM outputs UNION ALL SELECT 1 FROM output_versions
      LIMIT 1 OFFSET min(4096, ? * (1 + (SELECT count(*) FROM projects)))
    `).get(this.batchSize)
    if (overBudget) return
    const rows = this.db.prepare<[], { path: unknown }>(`
      SELECT path FROM assets UNION ALL SELECT path FROM attachments
      UNION ALL SELECT path FROM outputs UNION ALL SELECT path FROM output_versions
    `)
    const names = new Set<string>()
    for (const row of rows.iterate()) {
      if (typeof row.path === 'string' && row.path) names.add(path.basename(path.normalize(row.path)).toLowerCase())
    }
    return names
  }

  mayContain(file: string) {
    // Never retain an uncommitted view that could later be rolled back.
    if (this.db.inTransaction || (this.revision && !this.names)) return true
    const now = this.db.prepare<[], { local: number; external: number }>(
      'SELECT total_changes() AS local, data_version AS external FROM pragma_data_version'
    ).get()!
    if (now.local !== this.revision?.local || now.external !== this.revision.external) {
      this.names = this.readNames()
      this.revision = now
    }
    return this.names?.has(path.basename(file).toLowerCase()) ?? true
  }
}
