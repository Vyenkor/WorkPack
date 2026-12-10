<script setup lang="ts">
import { computed, reactive } from 'vue'
import { formatOutputVersion, type DetectedEditor, type EditSession, type Item, type ProjectOutput, type ResolveOutputVersionInput, type Template } from '../../../shared/model'
import UiIcon from './UiIcon.vue'
import ActionMenu from './ActionMenu.vue'

const props = defineProps<{
  items: Item[]
  busy: boolean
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
  relocate: [id: string]
  detach: [id: string]
  startTemplateEdit: [itemId: string, editorId?: string]
  startAttachmentEdit: [attachmentId: string, editorId?: string]
  startOutputEdit: [outputId: string, editorId?: string]
  reopenSession: [sessionId: string, editorId?: string]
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

function outputVersionForAttachment(attachmentId: string) {
  for (const output of props.outputs) {
    const version = output.versions.find(entry => entry.attachmentId === attachmentId)
    if (version) {
      return {
        output,
        version,
        isCurrent: output.attachmentId === attachmentId && version.version === output.currentVersion
      }
    }
    if (output.attachmentId === attachmentId) {
      return {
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
          status: 'confirmed' as const,
          reversible: false,
          createdAt: output.updatedAt
        },
        isCurrent: true
      }
    }
  }
  return null
}

function attachmentGroups(item: Item) {
  const attachments = []
  const outputs = []
  for (const file of item.attachments) {
    const info = outputVersionForAttachment(file.id)
    if (info) outputs.push({ file, info })
    else attachments.push({ file, info: null })
  }
  return [
    { id: 'attachments', title: '附件', rows: attachments, visible: attachments.length > 0 || item.attachments.length === 0 },
    { id: 'outputs', title: '产出文件', rows: outputs, visible: outputs.length > 0 || itemHasPendingHistory(item.id) }
  ].filter(group => group.visible)
}

function attachmentTitle(itemId: string, file: Item['attachments'][number], isOutput: boolean) {
  if (isOutput) return '打开只读副本'
  if (itemHasPendingHistory(itemId)) return '打开只读副本。要修改文件，请选择「编辑副本」。'
  return file.path
}

function editorName(editorId: string) {
  return props.editors.find(editor => editor.id === editorId)?.name ?? '系统默认程序'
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
  if (session.locked) return '按 Ctrl+S 保存后关闭文档，再保存到项目。'
  if (session.extraFiles.length) return '选择要保存的稿件。其余稿件会留在草稿目录。'
  if (session.modified) return session.outputId ? '保存后生成下一个版本。' : '可保存为项目产出。'
  return '按 Ctrl+S 保存草稿后关闭文档。另存到其他位置的文件可在事项中上传。'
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
            <p class="edit-session-meta">{{ editorName(session.editorId) }} · {{ sessionHint(session) }}</p>
            <p class="edit-session-path" :title="session.draftFullPath || session.draftPath">草稿路径 · {{ session.draftFullPath || session.draftPath }}</p>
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
            <button :class="((session.modified && !session.extraFiles.length) || Boolean(selectedFiles[session.id])) && !session.locked && (session.fileExists || session.extraFiles.length > 0) ? 'button primary small' : 'button secondary small'" :disabled="busy || (!session.fileExists && !session.extraFiles.length)" @click="submitSession(session)">保存到项目</button>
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
            <div v-for="{ file, info } in group.rows" :key="file.id" class="document-attachment">
              <UiIcon name="file" />
              <button class="attachment-name" :title="attachmentTitle(item.id, file, !!info)" :disabled="busy || !file.exists" @click="emit('open', file.id)">{{ file.name }}</button>
              <span v-if="info" class="tag" :class="info.version.status === 'unverified' ? 'orange' : info.isCurrent ? 'green' : 'neutral'">{{ formatOutputVersion(info.version.version) }}</span>
              <span v-if="!file.exists" class="file-warning">文件失效</span>
              <button v-if="!file.exists" class="link" :disabled="busy" @click="emit('relocate', file.id)">重新定位</button>
              <button v-else class="button secondary small" :disabled="busy" @click="emit('open', file.id)">打开</button>
              <ActionMenu :label="`${file.name}附件操作`" :disabled="busy">
                <template v-if="file.exists && info">
                  <button @click="emit('startOutputEdit', info.output.id)"><UiIcon name="edit" />编辑新版本</button>
                  <button v-for="editor in specificEditors" :key="editor.id" @click="emit('startOutputEdit', info.output.id, editor.id)"><UiIcon name="edit" />用 {{ editor.name }} 编辑新版本</button>
                  <hr>
                </template>
                <template v-else-if="file.exists">
                  <button @click="emit('startAttachmentEdit', file.id)"><UiIcon name="edit" />编辑副本</button>
                  <button v-for="editor in specificEditors" :key="editor.id" @click="emit('startAttachmentEdit', file.id, editor.id)"><UiIcon name="edit" />用 {{ editor.name }} 编辑副本</button>
                  <hr>
                </template>
                <button v-if="info?.version.reversible" @click="emit('resolveOutputVersion', { action: 'unlink', versionId: info.version.id })">撤回历史版本关联</button>
                <button v-if="(!info && !itemHasPendingHistory(item.id)) || !file.exists" @click="emit('relocate', file.id)">重新定位</button>
                <button class="danger" @click="emit('detach', file.id)">移除附件</button>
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
