import type { EventUrgency, Urgency } from '../shared/model'

// Physical SQLite column names. Active views preserve the same column types.
export interface WorkspaceTables {
  projects: {
    id: string; name: string; customer: string; contact: string; owner: string; note: string
    folder: string; template_ids: string; planned_start: string; target_date: string; urgency: Urgency
  }
  events: {
    id: string; project_id: string; template_id: string; type: string; name: string
    date: string; deadline: string; owner: string; urgency: EventUrgency
  }
  items: {
    id: string; event_id: string; name: string; note: string; required: string; states: string; template_id: string | null
  }
  attachments: { id: string; item_id: string; name: string; path: string; created_at: string }
  document_tasks: { id: string; item_id: string; name: string; position: number; done: number }
  templates: { id: string; name: string; type: string; rules: string }
  assets: { id: string; template_id: string; name: string; path: string }
  event_templates: { event_id: string; template_id: string }
  library_categories: { id: string; name: string }
  library_meta: { template_id: string; category_id: string | null; purpose: string }
  pending_operations: { id: string; kind: string; payload: string }
  edit_sessions: {
    id: string; project_id: string; event_id: string; item_id: string; source_kind: string; source_id: string
    output_id: string | null; base_current_version_id: string | null; file_name: string; draft_path: string
    editor_id: string; initial_sha256: string; current_sha256: string; created_at: string; updated_at: string
  }
  outputs: {
    id: string; project_id: string; event_id: string; item_id: string; attachment_id: string | null
    name: string; file_name: string; path: string; sha256: string; current_version: number; import_count: number
    source_kind: string; source_id: string; created_at: string; updated_at: string
  }
  output_versions: {
    id: string; output_id: string; version: number; attachment_id: string | null; file_name: string
    path: string; sha256: string; created_at: string; source: string; label: string | null
    git_commit: string | null; git_name: string | null
  }
}

type VisibleTable = 'projects' | 'events' | 'items' | 'document_tasks' | 'attachments' | 'outputs' | 'output_versions'
export type WorkspaceSources = WorkspaceTables & {
  [Table in VisibleTable as `active_${Table}`]: WorkspaceTables[Table]
}
export type TableWithId = {
  [Table in keyof WorkspaceTables]: WorkspaceTables[Table] extends { id: string } ? Table : never
}[keyof WorkspaceTables]
export type ProjectFolder = Pick<WorkspaceTables['projects'], 'id' | 'folder'>
export type OutputRow = WorkspaceTables['outputs']
export type VersionRow = WorkspaceTables['output_versions']
export type ListedOutput = OutputRow & { final_version_id: string | null }
export type ListedVersion = VersionRow & { note: string | null; operator_name: string | null; restored_from: number | null }
