import path from 'node:path'
import type { WorkPackService } from './service'

type OutputCheck = { path: string; project: string; name: string; version: number; sha256: string }

function key(file: string) {
  return path.posix.normalize(file.replaceAll('\\', '/')).normalize('NFC').toLowerCase()
}

/** Base tables include recoverably removed outputs. Git-only versions have no physical path. */
export function physicalOutputChecks(service: WorkPackService): OutputCheck[] {
  const rows = service.db.prepare<[], {
    projectId: string; project: string; name: string; version: number; file: string; sha256: string
  }>(`
    SELECT o.project_id AS projectId, p.name AS project, o.name, o.current_version AS version,
      o.path AS file, o.sha256
    FROM outputs o JOIN projects p ON p.id=o.project_id
    LEFT JOIN output_versions v ON v.output_id=o.id AND v.version=o.current_version
    WHERE o.path<>'' AND (v.id IS NULL OR v.source NOT IN ('deleted','missing_confirmed','unverified_legacy'))
    UNION ALL
    SELECT o.project_id, p.name, o.name, v.version, v.path, v.sha256
    FROM output_versions v JOIN outputs o ON o.id=v.output_id JOIN projects p ON p.id=o.project_id
    WHERE v.path<>'' AND v.source NOT IN ('deleted','missing_confirmed','unverified_legacy')
  `).all()
  return rows.filter(row => row.sha256.trim()).map(row => ({
    path: `projects/${row.projectId}/${row.file.replaceAll('\\', '/')}`,
    project: row.project, name: row.name, version: row.version, sha256: row.sha256.trim().toLowerCase()
  }))
}

/** Digests come from the copied files or the verified backup manifest. */
export function verifyPhysicalOutputs(checks: OutputCheck[], entries: readonly { path: string; sha256: string }[]) {
  const digests = new Map(entries.map(entry => [key(entry.path), entry.sha256]))
  for (const check of checks) {
    if (digests.get(key(check.path)) !== check.sha256) {
      throw new Error(`项目「${check.project}」产出「${check.name}」Version ${check.version} 的文件内容与登记记录不一致，请在事项中核对原件后重试。\n${check.path}`)
    }
  }
}
