<script setup lang="ts">
import { computed, reactive } from 'vue'
import { formatOutputVersion, type DetectedEditor, type EditSession, type Item, type OutputVersion, type ProjectOutput, type ResolveOutputVersionInput, type Template } from '../../../shared/model'
import UiIcon from './UiIcon.vue'
import ActionMenu from './ActionMenu.vue'

const props = defineProps<{
  items: Item[]
  busy: boolean
  savingSessionId: string | null
  templates: Template[]
  editSessions: EditSession[]
  outputs: ProjectOutput[]
  editors: DetectedEditor[]
}>()

const emit = defineEmits<{
  task: [id: string, done: boolean, control: HTMLElement]
  addTask: [item: Item]
  removeTask: [id: string]
  edit: [item: Item]
  remove: [item: Item]
  upload: [id: string]
  open: [id: string]
  openOutput: [id: string]
  openOutputVersion: [versionId: string]
  exportOutputVersion: [versionId: string]
  restoreOutputVersion: [version: OutputVersion]
  relocate: [id: string]
  relocateOutputVersion: [versionId: string]
  detach: [id: string]
  startTemplateEdit: [itemId: string, editorId?: string]
  startAttachmentEdit: [attachmentId: string, editorId?: string]
  startOutputEdit: [outputId: string, editorId?: string, versionId?: string]
  reopenSession: [sessionId: string, editorId?: string]
  openSessionFolder: [sessionId: string]
  refreshSession: [sessionId: string]
  commitSession: [sessionId: string, selectedFile?: string]
  discardSession: [sessionId: string]
  resolveOutputVersion: [input: ResolveOutputVersionInput]
  reconcileOutputBackup: []
}>()

const selectedFiles = reactive<Record<string, string>>({})
const pendingAssignments = reactive<Record<string, string>>({})
const specificEditors = computed(() => props.editors.filter(editor => editor.available && editor.kind !== 'system'))

function itemTemplate(item: Item) {
  return props.templates.find(template => template.id === item.templateId)
}

function templateAvailable(item: Item) {
  return itemTemplate(item)?.assets.some(asset => asset.exists)
}

function itemSessions(itemId: string) {
  return props.editSessions.filter(session => session.itemId === itemId)
}

function itemOutputs(itemId: string) {
  return props.outputs.filter(output => output.itemId === itemId)
}

function pendingOutputsForItem(itemId: string) {
  return itemOutputs(itemId).filter(output => output.pendingVersions.length > 0 || output.versions.some(ver => ver.status === 'unverified'))
}

function itemHasPendingHistory(itemId: string) {
  return pendingOutputsForItem(itemId).length > 0
}

function reversibleMissingVersionsForItem(itemId: string) {
  return itemOutputs(itemId).flatMap(output =>
    output.versions
      .filter(ver => ver.status === 'missing' && ver.reversible)
      .map(ver => ({ output, version: ver }))
  )
}

function hasReversibleHistoryForItem(itemId: string) {
  return itemOutputs(itemId).some(output => output.versions.some(ver => ver.reversible))
}

function unclaimedAttachments(item: Item) {
  const claimed = new Set<string>()
  for (const output of itemOutputs(item.id)) {
    if (output.attachmentId) claimed.add(output.attachmentId)
    for (const ver of output.versions) {
      if (ver.attachmentId) claimed.add(ver.attachmentId)
    }
  }
  return item.attachments.filter(att => att.exists && !claimed.has(att.id))
}

function assignmentKey(outputId: string, version: number) {
  return `${outputId}:${version}`
}

function assignPendingVersion(outputId: string, version: number) {
  const key = assignmentKey(outputId, version)
  const attachmentId = pendingAssignments[key]
  if (!attachmentId) return
  emit('resolveOutputVersion', { action: 'assign', outputId, version, attachmentId })
  pendingAssignments[key] = ''
}

type ChecklistFileRow = {
  key: string
  name: string
  path: string
  exists: boolean
  contentMismatch: boolean
  file: Item['attachments'][number] | null
  info: {
    output: ProjectOutput
    version: OutputVersion
    hasVersionRecord: boolean
    isCurrent: boolean
  } | null
}

function versionDisplayName(fileName: string, filePath: string, fallback: string) {
  return fileName || filePath.split(/[\\/]/).pop() || fallback
}

function attachmentGroups(item: Item) {
  const attachmentsById = new Map(item.attachments.map(file => [file.id, file]))
  const matchedAttachmentIds = new Set<string>()
  const outputs: ChecklistFileRow[] = []

  for (const output of itemOutputs(item.id)) {
    let hasCurrentVersionRow = false
    for (const version of output.versions) {
      if (version.status === 'missing') continue
      if (version.version === output.currentVersion) hasCurrentVersionRow = true
      const file = version.attachmentId ? (attachmentsById.get(version.attachmentId) ?? null) : null
      if (file) matchedAttachmentIds.add(file.id)
      outputs.push({
        key: `version:${version.id}`,
        name: file ? file.name : versionDisplayName(version.fileName, version.path, formatOutputVersion(version.version)),
        path: file ? file.path : version.path,
        exists: version.exists,
        contentMismatch: version.contentMismatch,
        file,
        info: {
          output,
          version,
          hasVersionRecord: true,
          isCurrent: version.version === output.currentVersion
        }
      })
    }
    if (!hasCurrentVersionRow) {
      const file = output.attachmentId ? (attachmentsById.get(output.attachmentId) ?? null) : null
      if (file) matchedAttachmentIds.add(file.id)
      outputs.push({
        key: `output:${output.id}`,
        name: file ? file.name : versionDisplayName(output.fileName, output.path, output.name),
        path: file ? file.path : output.path,
        exists: output.exists,
        contentMismatch: output.contentMismatch,
        file,
        info: {
          output,
          version: {
            id: output.id,
            outputId: output.id,
            version: output.currentVersion,
            attachmentId: output.attachmentId,
            fileName: output.fileName,
            path: output.path,
            sha256: output.sha256,
            exists: output.exists,
            contentMismatch: output.contentMismatch,
            status: 'confirmed',
            reversible: false,
            createdAt: output.updatedAt
          },
          hasVersionRecord: false,
          isCurrent: true
        }
      })
    }
  }

  const attachments: ChecklistFileRow[] = []
  for (const file of item.attachments) {
    if (matchedAttachmentIds.has(file.id)) continue
    attachments.push({
      key: `attachment:${file.id}`,
      name: file.name,
      path: file.path,
      exists: file.exists,
      contentMismatch: false,
      file,
      info: null
    })
  }

  return [
    { id: 'attachments', title: '附件', rows: attachments, visible: attachments.length > 0 || item.attachments.length === 0 },
    { id: 'outputs', title: '产出文件', rows: outputs, visible: outputs.length > 0 || itemHasPendingHistory(item.id) }
  ].filter(group => group.visible)
}

function openRow(row: ChecklistFileRow) {
  if (row.info) {
    if (row.info.hasVersionRecord) emit('openOutputVersion', row.info.version.id)
    else emit('openOutput', row.info.output.id)
    return
  }
  if (row.file) emit('open', row.file.id)
}

function relocateRow(row: ChecklistFileRow) {
  if (row.info?.hasVersionRecord) {
    emit('relocateOutputVersion', row.info.version.id)
    return
  }
  if (row.file) emit('relocate', row.file.id)
}

function startOutputEditForRow(row: ChecklistFileRow, editorId?: string) {
  if (!row.info) return
  const versionId = row.info.hasVersionRecord ? row.info.version.id : undefined
  emit('startOutputEdit', row.info.output.id, editorId, versionId)
}

function editOutputLabel(row: ChecklistFileRow, editorNameText?: string) {
  if (!row.info || row.info.isCurrent) {
    return editorNameText ? `用 ${editorNameText} 编辑新版本` : '编辑新版本'
  }
  const base = formatOutputVersion(row.info.version.version)
  return editorNameText ? `用 ${editorNameText} 基于 ${base} 编辑新版本` : `基于 ${base} 编辑新版本`
}

function canEditOutput(row: ChecklistFileRow) {
  return Boolean(row.exists && !row.contentMismatch && row.info && (row.info.hasVersionRecord || row.info.output.exists))
}

function canEditAttachment(row: ChecklistFileRow) {
  return Boolean(row.file && row.exists && !row.info)
}

function canRelocateRow(row: ChecklistFileRow, itemId: string) {
  if (row.info?.version.archived && !row.info.isCurrent) return false
  if (row.info) return (!row.exists || row.contentMismatch) && (row.info.hasVersionRecord || Boolean(row.file))
  return Boolean(row.file && (!itemHasPendingHistory(itemId) || !row.exists))
}

function canExport(row: ChecklistFileRow) {
  const info = row.info
  if (!info?.hasVersionRecord || info.version.status !== 'confirmed') return false
  return (info.isCurrent && info.version.archived) || (row.exists && !row.contentMismatch)
}

function canRestore(row: ChecklistFileRow) {
  return canExport(row) && (!row.info?.isCurrent || !row.exists || row.contentMismatch)
}

function hasRowMenuSecondaryActions(row: ChecklistFileRow, itemId: string) {
  return Boolean(canExport(row) || row.info?.version.reversible || canRelocateRow(row, itemId) || row.file)
}

function hasRowMenu(row: ChecklistFileRow, itemId: string) {
  return Boolean(canEditOutput(row) || canEditAttachment(row) || hasRowMenuSecondaryActions(row, itemId))
}

function attachmentTitle(itemId: string, row: ChecklistFileRow) {
  if (row.info) return row.contentMismatch ? '文件内容与已登记记录不一致，请重新定位原件' : '打开只读副本'
  if (itemHasPendingHistory(itemId)) return '打开只读副本。要修改文件，请选择「编辑副本」。'
  return row.path
}

function sessionBadge(session: EditSession) {
  if (!session.fileExists && !session.extraFiles.length) return { label: '找不到草稿', tone: 'danger' }
  if (session.locked) return { label: '文档占用中', tone: 'orange' }
  if (session.extraFiles.length) return { label: '有另存件', tone: 'orange' }
  if (session.modified) return { label: '草稿已修改', tone: 'green' }
  return { label: '编辑中', tone: 'neutral' }
}

function sessionHint(session: EditSession) {
  if (!session.fileExists && !session.extraFiles.length) return '放弃草稿后可重新开始编辑。'
  if (session.locked) return '按 Ctrl+S 保存并关闭文档，再点「保存到项目」。'
  if (session.extraFiles.length) return '选择要保存的稿件。其余稿件会留在草稿目录。'
  if (session.modified) return session.outputId ? '保存后生成下一个版本。' : '可保存为项目产出。'
  return '按 Ctrl+S 保存并关闭文档，再点「保存到项目」。'
}

function submitSession(session: EditSession) {
  const chosen = session.extraFiles.length ? (selectedFiles[session.id] || undefined) : undefined
  emit('commitSession', session.id, chosen)
}

/** The box shows saved state only: undo the native toggle and let the refreshed snapshot set it. */
function toggle(id: string, event: Event) {
  const input = event.target as HTMLInputElement, done = input.checked
  input.checked = !done
  emit('task', id, done, input)
}
</script>
<template>
  <div class="document-list">
    <article v-for="item in items" :key="item.id" class="document-card" :data-testid="`item-${item.id}`">
      <div class="document-card-heading"><div><h4>{{ item.name }}</h4><p v-if="item.note">{{ item.note }}</p></div><div class="inline-actions"><button v-if="templateAvailable(item)" class="button secondary small" :disabled="busy" @click="emit('startTemplateEdit', item.id)"><UiIcon name="edit" />用模板编辑</button><button class="button secondary small" :disabled="busy" @click="emit('edit', item)"><UiIcon name="edit" />编辑</button><ActionMenu :label="`${item.name}操作`" :disabled="busy"><template v-if="templateAvailable(item)"><button @click="emit('startTemplateEdit', item.id)"><UiIcon name="edit" />用模板编辑</button><button v-for="editor in specificEditors" :key="editor.id" @click="emit('startTemplateEdit', item.id, editor.id)"><UiIcon name="edit" />用 {{ editor.name }} 编辑模板副本</button><hr></template><template v-if="pendingOutputsForItem(item.id).length || hasReversibleHistoryForItem(item.id)"><button @click="emit('reconcileOutputBackup')">用备份核对历史版本</button><button v-for="entry in reversibleMissingVersionsForItem(item.id)" :key="entry.version.id" @click="emit('resolveOutputVersion', { action: 'unlink', versionId: entry.version.id })">撤回 {{ entry.output.name }} {{ formatOutputVersion(entry.version.version) }} 的缺失标记</button><hr></template><button @click="emit('upload', item.id)"><UiIcon name="upload" />上传文件</button><button class="danger" @click="emit('remove', item)">删除文件项</button></ActionMenu></div></div>
      <div class="document-task-area"><div class="document-tasks"><div v-for="task in item.tasks" :key="task.id" class="document-task"><label><input type="checkbox" :checked="task.done && (task.position !== 0 || item.attachments.some(file => file.exists))" :disabled="busy || (task.position === 0 && !task.done && !item.attachments.some(file => file.exists))" @change="toggle(task.id, $event)"><span>{{ task.name }}</span></label><button v-if="task.position !== 0" class="task-remove" :disabled="busy" :aria-label="`删除${task.name}`" @click.prevent="emit('removeTask', task.id)">×</button></div><button class="link" :disabled="busy" @click="emit('addTask', item)"><UiIcon name="plus" />添加待办</button></div><button v-if="item.attachments.length" class="button secondary small" :disabled="busy" @click="emit('upload', item.id)"><UiIcon name="upload" />上传</button></div>
      <div v-if="itemSessions(item.id).length" class="edit-session-list">
        <div v-for="session in itemSessions(item.id)" :key="session.id" class="edit-session-banner" :data-testid="`edit-session-${session.id}`">
          <div class="edit-session-info">
            <div class="edit-session-title">
              <UiIcon name="file" />
              <strong>{{ session.fileName }}</strong>
              <span class="tag" :class="sessionBadge(session).tone">{{ sessionBadge(session).label }}</span>
            </div>
            <p class="edit-session-meta">{{ sessionHint(session) }}</p>
            <div class="edit-session-folder">
              <button
                type="button"
                class="link edit-session-folder-link"
                :title="session.draftFullPath || session.draftPath"
                :disabled="busy"
                @click="emit('openSessionFolder', session.id)"
              ><UiIcon name="project" />打开草稿文件夹</button>
            </div>
            <div v-if="session.extraFiles.length" class="edit-session-picker">
              <label>
                <span>选择要保存的稿件</span>
                <select v-model="selectedFiles[session.id]" aria-label="选择要保存的稿件">
                  <option value="">请选择要保存的稿件…</option>
                  <option v-if="session.fileExists" :value="session.fileName">{{ session.fileName }}（当前草稿）</option>
                  <option v-for="extra in session.extraFiles" :key="extra" :value="extra">{{ extra }}（另存件）</option>
                </select>
              </label>
            </div>
          </div>
          <div class="edit-session-actions">
            <button :class="((session.modified && !session.extraFiles.length) || Boolean(selectedFiles[session.id])) && !session.locked && (session.fileExists || session.extraFiles.length > 0) ? 'button primary small' : 'button secondary small'" :disabled="busy || (!session.fileExists && !session.extraFiles.length)" @click="submitSession(session)">{{ savingSessionId === session.id ? '正在保存…' : '保存到项目' }}</button>
            <button class="button secondary small" :disabled="busy || !session.fileExists" @click="emit('reopenSession', session.id)">继续编辑</button>
            <button class="button secondary small" :disabled="busy" @click="emit('refreshSession', session.id)">刷新状态</button>
            <button class="link danger" :disabled="busy" @click="emit('discardSession', session.id)">放弃草稿</button>
          </div>
        </div>
      </div>
      <div class="document-files">
        <section v-if="itemTemplate(item)" class="document-file-group" aria-label="模板文件">
          <h5>模板文件</h5>
          <div class="document-attachments">
            <div v-for="asset in itemTemplate(item)?.assets" :key="asset.id" class="document-template-file">
              <UiIcon name="file" />
              <span class="attachment-name">{{ asset.name }}</span>
              <span v-if="!asset.exists" class="file-warning">文件失效</span>
            </div>
            <span v-if="!itemTemplate(item)?.assets.length" class="muted">未导入模板文件</span>
          </div>
        </section>
        <section v-for="group in attachmentGroups(item)" :key="group.id" class="document-file-group" :aria-label="group.title">
          <h5>{{ group.title }}</h5>
          <div v-if="group.id === 'outputs' && pendingOutputsForItem(item.id).length" class="output-history-banner">
            <div class="output-history-header">
              <div>
                <strong>待确认的历史版本</strong>
                <p>确认版本前，附件会以只读副本打开。要修改文件，请选择「编辑副本」。</p>
              </div>
              <button class="button secondary small" :disabled="busy" @click="emit('reconcileOutputBackup')">用备份核对</button>
            </div>
            <div v-for="output in pendingOutputsForItem(item.id)" :key="output.id" class="output-history-group">
              <div v-for="ver in output.versions.filter(v => v.status === 'unverified')" :key="ver.id" class="output-history-row">
                <span>{{ output.name }} · 待核对 {{ formatOutputVersion(ver.version) }} · {{ ver.fileName }}</span>
                <div class="output-history-actions">
                  <button class="button secondary small" :disabled="busy" @click="emit('resolveOutputVersion', { action: 'confirm', versionId: ver.id })">确认关联</button>
                  <button class="link danger" :disabled="busy" @click="emit('resolveOutputVersion', { action: 'unlink', versionId: ver.id })">撤回关联</button>
                </div>
              </div>
              <div v-for="missingVer in output.pendingVersions" :key="`${output.id}-${missingVer}`" class="output-history-row">
                <span>{{ output.name }} · 待确认 {{ formatOutputVersion(missingVer) }}</span>
                <div class="output-history-actions">
                  <select v-if="unclaimedAttachments(item).length" v-model="pendingAssignments[assignmentKey(output.id, missingVer)]" :aria-label="`选择 ${formatOutputVersion(missingVer)} 对应的附件`">
                    <option value="">选择对应附件…</option>
                    <option v-for="candidate in unclaimedAttachments(item)" :key="candidate.id" :value="candidate.id">{{ candidate.name }}</option>
                  </select>
                  <button v-if="unclaimedAttachments(item).length" class="button secondary small" :disabled="busy || !pendingAssignments[assignmentKey(output.id, missingVer)]" @click="assignPendingVersion(output.id, missingVer)">关联为 {{ formatOutputVersion(missingVer) }}</button>
                  <button class="link" :disabled="busy" @click="emit('resolveOutputVersion', { action: 'dismiss', outputId: output.id, version: missingVer })">标记缺少原件</button>
                </div>
              </div>
            </div>
          </div>
          <div class="document-attachments">
            <div v-for="row in group.rows" :key="row.key" class="document-attachment">
              <UiIcon name="file" />
              <button class="attachment-name" :title="attachmentTitle(item.id, row)" :disabled="busy || !row.exists" @click="openRow(row)">{{ row.name }}</button>
              <span v-if="row.info" class="tag" :class="row.info.version.status === 'unverified' ? 'orange' : row.info.isCurrent ? 'green' : 'neutral'">{{ formatOutputVersion(row.info.version.version) }}</span>
              <span v-if="!row.exists && row.info?.version.archived && !row.info.isCurrent" class="file-warning">请恢复项目版本库</span>
              <span v-else-if="!row.exists" class="file-warning">文件失效</span>
              <span v-else-if="row.contentMismatch" class="file-warning">内容不一致</span>
              <button v-if="(!row.exists || row.contentMismatch) && canRelocateRow(row, item.id)" class="link" :disabled="busy" @click="relocateRow(row)">重新定位</button>
              <button v-else-if="row.exists" class="button secondary small" :disabled="busy" @click="openRow(row)">打开</button>
              <ActionMenu v-if="hasRowMenu(row, item.id)" :label="row.file ? `${row.name}附件操作` : `${row.name}版本操作`" :disabled="busy">
                <template v-if="canEditOutput(row)">
                  <button @click="startOutputEditForRow(row)"><UiIcon name="edit" />{{ editOutputLabel(row) }}</button>
                  <button v-for="editor in specificEditors" :key="editor.id" @click="startOutputEditForRow(row, editor.id)"><UiIcon name="edit" />{{ editOutputLabel(row, editor.name) }}</button>
                  <hr v-if="hasRowMenuSecondaryActions(row, item.id)">
                </template>
                <template v-else-if="canEditAttachment(row)">
                  <button @click="emit('startAttachmentEdit', row.file!.id)"><UiIcon name="edit" />编辑副本</button>
                  <button v-for="editor in specificEditors" :key="editor.id" @click="emit('startAttachmentEdit', row.file!.id, editor.id)"><UiIcon name="edit" />用 {{ editor.name }} 编辑副本</button>
                  <hr v-if="hasRowMenuSecondaryActions(row, item.id)">
                </template>
                <button v-if="row.info && canExport(row)" @click="emit('exportOutputVersion', row.info.version.id)">导出此版本</button>
                <button v-if="row.info && canRestore(row)" @click="emit('restoreOutputVersion', row.info.version)">恢复为新版本</button>
                <button v-if="row.info?.version.reversible" @click="emit('resolveOutputVersion', { action: 'unlink', versionId: row.info.version.id })">撤回历史版本关联</button>
                <button v-if="canRelocateRow(row, item.id)" @click="relocateRow(row)">重新定位</button>
                <button v-if="row.file" class="danger" @click="emit('detach', row.file.id)">移除附件</button>
              </ActionMenu>
            </div>
            <div v-if="group.id === 'attachments' && !group.rows.length" class="document-attachment">
              <UiIcon name="file" />
              <span class="attachment-name muted">未上传</span>
              <button class="button secondary small" :disabled="busy" @click="emit('upload', item.id)">上传</button>
            </div>
          </div>
        </section>
      </div>
    </article>
    <div v-if="!items.length" class="empty compact">暂无文件项</div>
  </div>
</template>
