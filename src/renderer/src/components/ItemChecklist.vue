<script setup lang="ts">
import { confirmUnsaved } from '../confirm-unsaved'
import VersionDetails from './VersionDetails.vue'
import VersionTechnicalInfo from './VersionTechnicalInfo.vue'
import { computed, nextTick, reactive, ref } from 'vue'
import { finalVersion, formatOutputVersion, outputStageText, isSupportedDocumentName, type DetectedEditor, type EditSession, type Item, type OutputVersion, type ProjectOutput, type ResolveOutputVersionInput, type Template } from '../../../shared/model'
import { visibleVersionCount, outputDeleteLabel, canDeleteOutputVersion, canExportSavedVersion } from '../output-library'
import { draftBadge as sessionBadge, hasSupportedDraft } from '../draft-inbox'
import UiIcon from './UiIcon.vue'
import ActionMenu from './ActionMenu.vue'

const props = defineProps<{
  items: Item[]
  busy: boolean
  savingSessionId: string | null
  templates: Template[]
  editSessions: EditSession[]
  outputs: ProjectOutput[]
  retainedItemIds: ReadonlySet<string>
  editors: DetectedEditor[]
}>()

const emit = defineEmits<{
  addItem: []
  task: [id: string, done: boolean, control: HTMLElement]
  addTask: [item: Item]
  removeTask: [id: string]
  edit: [item: Item]
  remove: [item: Item]
  removeOutput: [outputId: string]
  renameOutput: [output: ProjectOutput]
  addAttachments: [id: string, files?: File[]]
  importOutput: [itemId: string, outputId: string | null, file?: File]
  importWithTasks: [itemId: string, file?: File]
  dropError: [message: string]
  open: [id: string]
  openOutput: [id: string]
  openOutputVersion: [versionId: string]
  exportOutputVersion: [versionId: string]
  editStages: [versionId: string]
  setOutputFinal: [output: ProjectOutput, version: OutputVersion | null]
  exportOutputFinal: [outputId: string, versionId: string]
  restoreOutputVersion: [version: OutputVersion]
  relocate: [id: string]
  relocateOutputVersion: [versionId: string]
  detach: [id: string, name: string]
  deleteOutputVersion: [input: { outputId: string; versionId?: string; name: string; versionLabel: string; isCurrent: boolean; visibleVersionCount: number }]
  startTemplateEdit: [itemId: string, editorId?: string, assetId?: string]
  startAttachmentEdit: [attachmentId: string, editorId?: string]
  startOutputEdit: [outputId: string, editorId?: string, versionId?: string]
  reopenSession: [sessionId: string, editorId?: string]
  openSessionFolder: [sessionId: string]
  refreshSession: [sessionId: string]
  commitSession: [sessionId: string, selectedFile?: string]
  discardSession: [sessionId: string]
  resolveOutputVersion: [input: ResolveOutputVersionInput]
  updateOutputVersionLabel: [versionId: string, label: string, restoreFocus?: boolean]
  reconcileOutputBackup: []
}>()

const collapsedItems = reactive(new Set<string>())
const allCollapsed = computed(() => props.items.every(item => collapsedItems.has(item.id)))
const allExpanded = computed(() => props.items.every(item => !collapsedItems.has(item.id)))

const collapseButton = ref<HTMLButtonElement>()
const expandButton = ref<HTMLButtonElement>()
async function foldAll(collapse: boolean) {
  const control = collapse ? collapseButton.value : expandButton.value
  const restoreFocus = document.activeElement === control
  if (collapse) {
    for (const item of props.items) collapsedItems.add(item.id)
  } else collapsedItems.clear()
  await nextTick()
  if (restoreFocus) (collapse ? expandButton : collapseButton).value?.focus({ preventScroll: true })
}

function toggleItem(id: string) {
  if (collapsedItems.has(id)) collapsedItems.delete(id)
  else collapsedItems.add(id)
}

const dropTarget = ref<string | null>(null)
const pendingOutput = ref<{ itemId: string; file: File } | null>(null)

function overOutputs(event: DragEvent) {
  return event.target instanceof Element && !!event.target.closest('.output-drop-zone')
}

function droppedOutput(id: string) {
  return pendingOutput.value?.itemId === id ? pendingOutput.value.file : undefined
}

function clearDrop(id: string) {
  if (pendingOutput.value?.itemId === id) pendingOutput.value = null
}

function dragOver(event: DragEvent, id: string) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = props.busy ? 'none' : 'copy'
  dropTarget.value = props.busy ? null : overOutputs(event) ? `output:${id}` : id
}

function dragLeave(event: DragEvent, id: string) {
  if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return
  if (dropTarget.value === id || dropTarget.value === `output:${id}`) dropTarget.value = null
}

function dropFiles(event: DragEvent, id: string) {
  dropTarget.value = null
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  if (props.busy) return
  pendingOutput.value = null
  const files = Array.from(event.dataTransfer.files)
  if (!overOutputs(event)) return emit('addAttachments', id, files)
  if (files.length !== 1) return emit('dropError', '请每次拖入一份产出文件。')
  if (event.dataTransfer.items[0]?.webkitGetAsEntry()?.isDirectory) {
    return emit('dropError', '请拖入文件，暂不支持文件夹。')
  }
  pendingOutput.value = { itemId: id, file: files[0] }
}

const selectedFiles = reactive<Record<string, string>>({})
const pendingAssignments = reactive<Record<string, string>>({})
const specificEditors = computed(() => props.editors.filter(editor => editor.available && editor.kind !== 'system'))
const editingVersionId = ref<string | null>(null)
defineExpose({ editingVersionId })
const editingVersionDraft = ref('')
const versionInputRef = ref<HTMLInputElement | HTMLInputElement[] | null>(null)
let cancelingVersionEdit = false
let confirmingVersionEdit = false

function itemTemplate(item: Item) {
  return props.templates.find(template => template.id === item.templateId)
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

function missingVersionsForItem(itemId: string) {
  return itemOutputs(itemId).flatMap(output =>
    output.versions
      .filter(ver => ver.status === 'missing')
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
      if (version.status === 'missing' || version.status === 'deleted') continue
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

  const hasTemplate = Boolean(itemTemplate(item))

  return [
    {
      id: 'attachments',
      title: '附件',
      rows: attachments,
      visible: attachments.length > 0 || (!hasTemplate && item.attachments.length === 0 && outputs.length === 0 && !itemHasPendingHistory(item.id))
    },
    { id: 'outputs', title: '产出文件', rows: outputs, visible: true }
  ].filter(group => group.visible)
}

function canOpenRow(row: ChecklistFileRow) {
  return row.exists && !row.contentMismatch && isSupportedDocumentName(row.name)
}

function openRow(row: ChecklistFileRow) {
  if (props.busy || !canOpenRow(row)) return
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
  const base = formatOutputVersion(row.info.version.version, row.info.version.label)
  return editorNameText ? `用 ${editorNameText} 基于 ${base} 编辑新版本` : `基于 ${base} 编辑新版本`
}

function canEditOutput(row: ChecklistFileRow) {
  return Boolean(canOpenRow(row) && row.info && !row.info.version.archiveMissing && (row.info.hasVersionRecord || row.info.output.exists))
}

function canEditAttachment(row: ChecklistFileRow) {
  return Boolean(canOpenRow(row) && row.file && !row.info)
}

function canRelocateRow(row: ChecklistFileRow, itemId: string) {
  if (row.info?.version.archived && !row.info.isCurrent) return false
  if (row.info) return (!row.exists || row.contentMismatch) && (row.info.hasVersionRecord || Boolean(row.file))
  return Boolean(row.file && (!itemHasPendingHistory(itemId) || !row.exists))
}

function canExport(row: ChecklistFileRow) {
  return Boolean(row.info?.hasVersionRecord && canExportSavedVersion(row.info.version))
}

function isFinal(row: ChecklistFileRow) {
  return Boolean(row.info?.hasVersionRecord && row.info.output.finalVersionId === row.info.version.id)
}

function finalLabel(row: ChecklistFileRow) {
  if (!row.info) return ''
  if (isFinal(row)) return `最终版 V${row.info.version.version}`
  const selected = row.info.isCurrent && finalVersion(row.info.output)
  return selected ? `当前 V${row.info.version.version} · 最终版 V${selected.version}` : ''
}

function canRestore(row: ChecklistFileRow) {
  return canExport(row) && (!row.info?.isCurrent || !row.exists || row.contentMismatch)
}

function canDeleteRow(row: ChecklistFileRow, itemId: string) {
  if (row.info) return canDeleteOutputVersion(row.info.output, row.info.version)
  return Boolean(row.file && (!row.exists || !itemHasPendingHistory(itemId)))
}

function deleteRow(row: ChecklistFileRow) {
  if (row.info) {
    emit('deleteOutputVersion', {
      outputId: row.info.output.id,
      versionId: row.info.hasVersionRecord ? row.info.version.id : undefined,
      name: row.name,
      versionLabel: formatOutputVersion(row.info.version.version, row.info.version.label),
      isCurrent: row.info.isCurrent,
      visibleVersionCount: visibleVersionCount(row.info.output)
    })
    return
  }
  if (row.file) emit('detach', row.file.id, row.file.name)
}

function hasRowMenuSecondaryActions(row: ChecklistFileRow, itemId: string) {
  return Boolean(row.info?.isCurrent || isFinal(row) || canExport(row) || row.info?.version.reversible || canRelocateRow(row, itemId) || canDeleteRow(row, itemId))
}

function hasRowMenu(row: ChecklistFileRow, itemId: string) {
  return Boolean(canEditOutput(row) || canEditAttachment(row) || hasRowMenuSecondaryActions(row, itemId))
}

function attachmentTitle(row: ChecklistFileRow) {
  if (!isSupportedDocumentName(row.name)) return '此文件类型请在项目文件夹中确认后手动打开'
  if (row.info) {
    return row.contentMismatch
      ? '文件内容与已登记记录不一致，请重新定位原件'
      : '只读打开副本。要修改并生成新版本，请选择右侧菜单中的「编辑新版本」。'
  }
  return '只读打开副本。要修改文件，请选择右侧菜单中的「编辑副本」。'
}

function startVersionLabelEdit(row: ChecklistFileRow) {
  if (props.busy || !row.info?.hasVersionRecord) return
  const { version } = row.info
  cancelingVersionEdit = false
  editingVersionId.value = version.id
  editingVersionDraft.value = version.label?.trim() || formatOutputVersion(version.version)
  void nextTick(() => {
    const input = Array.isArray(versionInputRef.value) ? versionInputRef.value[0] : versionInputRef.value
    input?.focus()
    input?.select()
  })
}

function commitVersionLabelEdit(row: ChecklistFileRow, restoreFocus = false) {
  if (confirmingVersionEdit) return
  if (cancelingVersionEdit || !row.info?.hasVersionRecord || editingVersionId.value !== row.info.version.id) {
    cancelingVersionEdit = false
    return
  }
  const { version } = row.info
  const trimmed = editingVersionDraft.value.trim()
  const normalized = trimmed === formatOutputVersion(version.version) ? '' : trimmed
  const current = (version.label ?? '').trim()
  editingVersionId.value = null
  editingVersionDraft.value = ''
  if (normalized === current) {
    if (restoreFocus) {
      void nextTick(() => document.querySelector<HTMLButtonElement>(`[data-version-tag="${version.id}"]`)?.focus())
    }
    return
  }
  emit('updateOutputVersionLabel', version.id, normalized, restoreFocus)
}

function submitVersionLabelEdit(event: KeyboardEvent, row: ChecklistFileRow) {
  if (event.isComposing) return
  commitVersionLabelEdit(row, true)
}

async function cancelVersionLabelEdit(version: OutputVersion) {
  if (confirmingVersionEdit) return
  const initial = version.label?.trim() || formatOutputVersion(version.version)
  if (editingVersionDraft.value.trim() !== initial) {
    // Opening the native dialog can blur the input. Never save a label while asking to discard it.
    confirmingVersionEdit = true
    const discard = await confirmUnsaved([`版本「${initial}」的标签修改`], message => emit('dropError', message))
    confirmingVersionEdit = false
    if (editingVersionId.value !== version.id) return
    if (!discard) {
      const input = Array.isArray(versionInputRef.value) ? versionInputRef.value[0] : versionInputRef.value
      input?.focus()
      return
    }
  }
  cancelingVersionEdit = true
  editingVersionId.value = null
  editingVersionDraft.value = ''
  void nextTick(() => {
    document.querySelector<HTMLButtonElement>(`[data-version-tag="${version.id}"]`)?.focus()
  })
}

function sessionHint(session: EditSession) {
  if (!session.fileExists && !session.extraFiles.length) return '放弃草稿后可重新开始编辑。'
  if (!hasSupportedDraft(session)) return '请在草稿文件夹中处理此文件。'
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
  <div class="checklist-heading">
    <h3>文件清单</h3>
    <div class="heading-actions">
      <template v-if="items.length > 1">
        <button v-if="!allCollapsed" ref="collapseButton" type="button" class="icon-button" aria-label="全部折叠" title="全部折叠" data-tip="全部折叠" @click="foldAll(true)"><UiIcon name="chevrons-up" /></button>
        <button v-if="!allExpanded" ref="expandButton" type="button" class="icon-button" aria-label="全部展开" title="全部展开" data-tip="全部展开" @click="foldAll(false)"><UiIcon name="chevrons-down" /></button>
      </template>
      <button type="button" class="button primary small" @click="emit('addItem')"><UiIcon name="plus" /><span>添加文件项</span></button>
    </div>
  </div>
  <div class="document-list">
    <article v-for="item in items" :key="item.id" class="document-card"
      :class="{ 'drop-target': dropTarget === item.id }"
      @dragenter="dragOver($event, item.id)" @dragover="dragOver($event, item.id)"
      @dragleave="dragLeave($event, item.id)" @drop="dropFiles($event, item.id)"
      :data-testid="`item-${item.id}`" :data-flip-key="item.id">
      <div class="document-card-heading">
        <div class="document-card-title">
          <button type="button" class="icon-button document-fold" :data-search-key="'item:' + item.id"
            :aria-expanded="!collapsedItems.has(item.id)" :aria-controls="`item-body-${item.id}`"
            :aria-label="`${collapsedItems.has(item.id) ? '展开' : '收起'}文件项：${item.name}`"
            :title="collapsedItems.has(item.id) ? '展开文件项' : '收起文件项'" @click="toggleItem(item.id)">
            <UiIcon name="chevron-down" />
          </button>
          <h4>{{ item.name }}</h4>
        </div>
        <div class="inline-actions"><button type="button" class="button secondary small" :disabled="busy" title="选择文件，或将文件拖到此卡片" @click="emit('addAttachments', item.id)"><UiIcon name="plus" /><span>{{ dropTarget === item.id ? '松开添加' : '添加附件' }}</span></button><ActionMenu :label="`${item.name}操作`" :disabled="busy"><button @click="emit('edit', item)"><UiIcon name="edit" />编辑</button><template v-if="pendingOutputsForItem(item.id).length || hasReversibleHistoryForItem(item.id)"><hr><button @click="emit('reconcileOutputBackup')">用备份核对历史版本</button><button v-for="entry in missingVersionsForItem(item.id).filter(row => row.version.reversible)" :key="entry.version.id" @click="emit('resolveOutputVersion', { action: 'unlink', versionId: entry.version.id })">撤回 {{ entry.output.name }} {{ formatOutputVersion(entry.version.version, entry.version.label) }} 的缺失标记</button></template><hr><button class="danger" @click="emit('remove', item)">{{ retainedItemIds.has(item.id) ? '移除文件项' : '删除文件项' }}</button></ActionMenu></div></div>
      <div :id="`item-body-${item.id}`" class="document-card-body" :inert="collapsedItems.has(item.id)">
        <p v-if="item.note" class="document-card-note">{{ item.note }}</p>
        <div class="document-task-area"><div class="document-tasks"><div v-for="task in item.tasks" :key="task.id" class="document-task" :data-flip-key="task.id" :data-search-key="'task:' + task.id" tabindex="-1"><label><input type="checkbox" :checked="task.done && (task.position !== 0 || item.attachments.some(file => file.exists))" :disabled="busy || (task.position === 0 && !task.done && !item.attachments.some(file => file.exists))" @change="toggle(task.id, $event)"><span>{{ task.name }}</span></label><button v-if="task.position !== 0" class="task-remove" :disabled="busy" :aria-label="`删除${task.name}`" @click.prevent="emit('removeTask', task.id)">×</button></div><button class="link" :disabled="busy" @click="emit('addTask', item)"><UiIcon name="plus" />添加待办</button></div></div>
        <div v-if="itemSessions(item.id).length" class="edit-session-list">
          <div v-for="session in itemSessions(item.id)" :key="session.id" class="edit-session-banner" :data-session-id="session.id" tabindex="-1" :data-testid="`edit-session-${session.id}`">
            <div class="edit-session-info">
              <div class="edit-session-title">
                <UiIcon name="file" />
                <strong>{{ session.fileName }}</strong>
                <span class="tag" :class="sessionBadge(session).tone"><i v-if="sessionBadge(session).live" class="editing-dot" aria-hidden="true"></i>{{ sessionBadge(session).label }}</span>
              </div>
              <p class="edit-session-meta">{{ sessionHint(session) }}</p>
              <div v-if="session.extraFiles.length" class="edit-session-picker">
                <label>
                  <span>选择要保存的稿件</span>
                  <select v-model="selectedFiles[session.id]" aria-label="选择要保存的稿件">
                    <option value="">请选择要保存的稿件…</option>
                    <option v-if="session.fileExists" :value="session.fileName" :disabled="!isSupportedDocumentName(session.fileName)">{{ session.fileName }}（当前草稿）</option>
                    <option v-for="extra in session.extraFiles" :key="extra" :value="extra" :disabled="!isSupportedDocumentName(extra)">{{ extra }}（{{ isSupportedDocumentName(extra) ? '另存件' : '请在项目文件夹中处理' }}）</option>
                  </select>
                </label>
              </div>
            </div>
            <div class="edit-session-actions">
              <button class="button small" :class="[{ 'is-busy': savingSessionId === session.id }, ((session.modified && !session.extraFiles.length) || Boolean(selectedFiles[session.id])) && !session.locked && hasSupportedDraft(session) ? 'primary' : 'secondary']" :disabled="busy || !hasSupportedDraft(session)" @click="submitSession(session)"><span :key="String(savingSessionId === session.id)" class="button-label">{{ savingSessionId === session.id ? '正在保存…' : '保存到项目' }}</span></button>
              <button class="button secondary small" :disabled="busy || !session.fileExists || !isSupportedDocumentName(session.fileName)" @click="emit('reopenSession', session.id)"><span>继续编辑</span></button>
              <button type="button" class="icon-button" aria-label="打开草稿文件夹" data-tip="打开草稿文件夹"
                :title="['打开草稿文件夹', session.draftFullPath || session.draftPath].filter(Boolean).join(' · ')"
                :disabled="busy" @click="emit('openSessionFolder', session.id)"><UiIcon name="project" /></button>
              <button type="button" class="icon-button" aria-label="刷新状态" title="刷新状态" data-tip="刷新状态" :disabled="busy" @click="emit('refreshSession', session.id)"><UiIcon name="refresh" /></button>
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
                <span v-else-if="!isSupportedDocumentName(asset.name)" class="file-warning">请在项目文件夹中编辑</span>
                <button v-if="asset.exists" type="button" class="button secondary small" :disabled="busy || !isSupportedDocumentName(asset.name)" :title="isSupportedDocumentName(asset.name) ? '使用此模板创建草稿' : '此文件类型请在项目文件夹中确认后手动打开'" @click="emit('startTemplateEdit', item.id, undefined, asset.id)"><UiIcon name="edit" /><span>用模板编辑</span></button>
              </div>
              <span v-if="!itemTemplate(item)?.assets.length" class="muted">未导入模板文件</span>
            </div>
          </section>
          <section v-for="group in attachmentGroups(item)" :key="group.id" class="document-file-group" :aria-label="group.title"
            :class="{ 'output-drop-zone': group.id === 'outputs', 'drop-target': group.id === 'outputs' && dropTarget === 'output:' + item.id }">
            <div v-if="group.id === 'outputs'" class="output-group-heading">
              <h5>{{ group.title }}</h5>
              <ActionMenu label="添加产出文件" :disabled="busy" :open-request="droppedOutput(item.id)" @close="clearDrop(item.id)">
                <template #trigger><UiIcon name="plus" />{{ dropTarget === 'output:' + item.id ? '松开选择归属' : '添加产出文件' }}</template>
                <div v-if="droppedOutput(item.id)" class="output-import-caption">{{ droppedOutput(item.id)?.name }}</div>
                <button @click="emit('importOutput', item.id, null, droppedOutput(item.id))"><UiIcon name="plus" />新增产出文件</button>
                <template v-if="itemOutputs(item.id).length">
                  <hr>
                  <div class="output-import-caption">作为已有产出的新版本</div>
                  <button v-for="output in itemOutputs(item.id)" :key="output.id"
                    @click="emit('importOutput', item.id, output.id, droppedOutput(item.id))">
                    <span>{{ output.name }}<br><small class="muted">{{ output.fileName }} · V{{ output.currentVersion }}</small></span>
                  </button>
                </template>
                <hr>
                <button type="button" @click="emit('importWithTasks', item.id, droppedOutput(item.id))">填写版本信息并上传</button>
                <template v-if="droppedOutput(item.id)">
                  <hr>
                  <button type="button">取消</button>
                </template>
              </ActionMenu>
            </div>
            <h5 v-else>{{ group.title }}</h5>
            <div v-if="group.id === 'outputs' && pendingOutputsForItem(item.id).length" class="output-history-banner">
              <div class="output-history-header">
                <div>
                  <strong>待确认的历史版本</strong>
                  <p>确认版本前，附件会以只读副本打开。要修改文件，请选择「编辑副本」。</p>
                </div>
                <button class="button secondary small" :disabled="busy" @click="emit('reconcileOutputBackup')"><span>用备份核对</span></button>
              </div>
              <div v-for="output in pendingOutputsForItem(item.id)" :key="output.id" class="output-history-group">
                <div v-for="ver in output.versions.filter(v => v.status === 'unverified')" :key="ver.id" class="output-history-row">
                  <span>{{ output.name }} · 待核对 {{ formatOutputVersion(ver.version, ver.label) }} · {{ ver.fileName }}</span>
                  <div class="output-history-actions">
                    <button class="button secondary small" :disabled="busy" @click="emit('resolveOutputVersion', { action: 'confirm', versionId: ver.id })"><span>确认关联</span></button>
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
                    <button v-if="unclaimedAttachments(item).length" class="button secondary small" :disabled="busy || !pendingAssignments[assignmentKey(output.id, missingVer)]" @click="assignPendingVersion(output.id, missingVer)"><span>关联为 {{ formatOutputVersion(missingVer) }}</span></button>
                    <button class="link" :disabled="busy" @click="emit('resolveOutputVersion', { action: 'dismiss', outputId: output.id, version: missingVer })">标记缺少原件</button>
                  </div>
                </div>
              </div>
            </div>
            <template v-if="group.id === 'outputs'">
              <div v-for="{ output, version } in missingVersionsForItem(item.id)" :key="version.id"
                class="output-history-row" :data-output-key="'version:' + version.id" tabindex="-1">
                <span>{{ output.name }} · {{ formatOutputVersion(version.version, version.label) }} · 缺少原件</span>
              </div>
            </template>
            <div class="document-attachments">
              <div v-for="row in group.rows" :key="row.key" class="document-attachment"
                :data-search-key="row.file ? 'attachment:' + row.file.id : undefined" :data-output-key="row.info ? row.key : undefined" tabindex="-1">
                <UiIcon name="file" />
                <div class="attachment-details">
                  <button class="attachment-name" :title="attachmentTitle(row)" :disabled="busy || !canOpenRow(row)" @click="openRow(row)">
                    {{ row.name }}
                    <span v-if="finalLabel(row)" class="output-final-label" :class="{ designated: isFinal(row) }">{{ finalLabel(row) }}</span>
                  </button>
                  <small v-if="row.info?.version.restoredFrom" class="muted">从 V{{ row.info.version.restoredFrom }} 恢复</small>
                  <VersionDetails v-if="row.info?.version.details" :details="row.info.version.details" />
                  <VersionTechnicalInfo v-if="row.info?.hasVersionRecord" :version="row.info.version" />
                  <button v-if="row.info?.hasVersionRecord && row.info.version.status === 'confirmed'" type="button"
                    class="version-stages" :disabled="busy" :aria-label="`设置 V${row.info.version.version} 阶段，${outputStageText(row.info.version.stages)}`"
                    @click="emit('editStages', row.info.version.id)">
                    {{ outputStageText(row.info.version.stages) }}<UiIcon name="edit" />
                  </button>
                </div>
                <input
                  v-if="row.info?.hasVersionRecord && editingVersionId === row.info.version.id"
                  ref="versionInputRef"
                  v-model="editingVersionDraft"
                  type="text"
                  class="version-tag-input"
                  maxlength="40"
                  :aria-label="`修改${formatOutputVersion(row.info.version.version)}标签`"
                  @keydown.enter.prevent="submitVersionLabelEdit($event, row)"
                  @keydown.esc.stop.prevent="cancelVersionLabelEdit(row.info.version)"
                  @blur="commitVersionLabelEdit(row)"
                >
                <button
                  v-else-if="row.info?.hasVersionRecord"
                  type="button"
                  class="tag version-tag-button"
                  :class="row.info.version.status === 'unverified' ? 'orange' : row.info.isCurrent ? 'green' : 'neutral'"
                  :data-version-tag="row.info.version.id"
                  :disabled="busy"
                  :title="`点击修改版本标签（默认 ${formatOutputVersion(row.info.version.version)}）`"
                  :aria-label="`修改版本标签：${formatOutputVersion(row.info.version.version, row.info.version.label)}`"
                  @click="startVersionLabelEdit(row)"
                ><span>{{ formatOutputVersion(row.info.version.version, row.info.version.label) }}</span><UiIcon name="edit" class="version-tag-icon" /></button>
                <span v-else-if="row.info" class="tag" :class="row.info.version.status === 'unverified' ? 'orange' : row.info.isCurrent ? 'green' : 'neutral'">{{ formatOutputVersion(row.info.version.version, row.info.version.label) }}</span>
                <span v-if="row.info?.version.archiveMissing" class="file-warning">请恢复项目版本库</span>
                <span v-else-if="!row.exists" class="file-warning">文件失效</span>
                <span v-else-if="row.contentMismatch" class="file-warning">内容不一致</span>
                <span v-else-if="!isSupportedDocumentName(row.name)" class="file-warning">请在项目文件夹中打开</span>
                <button v-if="(!row.exists || row.contentMismatch) && canRelocateRow(row, item.id)" class="link" :disabled="busy" @click="relocateRow(row)">重新定位</button>
                <button v-else-if="row.exists" class="button secondary small" :disabled="busy || !canOpenRow(row)" :title="attachmentTitle(row)" @click="openRow(row)"><span>只读打开</span></button>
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
                  <template v-if="row.info && isFinal(row)">
                    <button v-if="canExport(row)" @click="emit('exportOutputFinal', row.info.output.id, row.info.version.id)">导出最终版</button>
                    <button @click="emit('setOutputFinal', row.info.output, null)">取消指定最终版</button>
                  </template>
                  <button v-else-if="row.info && canExport(row)" @click="emit('setOutputFinal', row.info.output, row.info.version)">设为最终版</button>
                  <button v-if="row.info && canExport(row)" @click="emit('exportOutputVersion', row.info.version.id)">导出此版本</button>
                  <button v-if="row.info && canRestore(row)" @click="emit('restoreOutputVersion', row.info.version)">恢复为新版本</button>
                  <button v-if="row.info?.version.reversible && !isFinal(row)" @click="emit('resolveOutputVersion', { action: 'unlink', versionId: row.info.version.id })">撤回历史版本关联</button>
                  <button v-if="canRelocateRow(row, item.id)" @click="relocateRow(row)">重新定位</button>
                  <button v-if="row.info?.isCurrent" @click="emit('removeOutput', row.info.output.id)">移除产出</button>
                  <button v-if="row.info?.isCurrent" @click="emit('renameOutput', row.info.output)"><UiIcon name="edit" />修改显示名称</button>
                  <button v-if="canDeleteRow(row, item.id)" class="danger" @click="deleteRow(row)">{{ row.info ? outputDeleteLabel(visibleVersionCount(row.info.output), row.info.isCurrent) : '删除附件' }}</button>
                </ActionMenu>
              </div>
              <div v-if="group.id === 'attachments' && !group.rows.length" class="document-attachment">
                <UiIcon name="file" />
                <span class="attachment-name muted">暂无附件</span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </article>
    <div v-if="!items.length" class="empty compact">暂无文件项</div>
  </div>
</template>
