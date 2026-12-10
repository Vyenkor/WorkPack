<script setup lang="ts">
import { computed, reactive } from 'vue'
import { type DetectedEditor, type EditSession, type Item, type ProjectOutput, type Template } from '../../../shared/model'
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
}>()

const selectedFiles = reactive<Record<string, string>>({})
const specificEditors = computed(() => props.editors.filter(editor => editor.available && editor.kind !== 'system'))

function templateAvailable(item: Item) {
  if (!item.templateId) return false
  const template = props.templates.find(entry => entry.id === item.templateId)
  return Boolean(template && template.assets.some(asset => asset.exists))
}

function itemSessions(itemId: string) {
  return props.editSessions.filter(session => session.itemId === itemId)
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
          createdAt: output.updatedAt
        },
        isCurrent: true
      }
    }
  }
  return null
}

function editorName(editorId: string) {
  return props.editors.find(editor => editor.id === editorId)?.name ?? '系统默认程序'
}

function sessionBadge(session: EditSession) {
  if (!session.fileExists && !session.extraFiles.length) return { label: '草稿丢失', tone: 'danger' }
  if (session.locked) return { label: '编辑中（占用）', tone: 'orange' }
  if (session.extraFiles.length) return { label: '检测到另存件', tone: 'orange' }
  if (session.modified) return { label: '已检测到修改', tone: 'green' }
  return { label: '编辑中', tone: 'neutral' }
}

function sessionHint(session: EditSession) {
  if (!session.fileExists && !session.extraFiles.length) return '追踪的草稿文件已不存在，请放弃该草稿后重新发起编辑。'
  if (session.locked) return '文档正在外部编辑器中占用，请先保存（Ctrl+S）并关闭文档后再点击「保存到项目」。'
  if (session.extraFiles.length) return '检测到草稿目录中存在另存文件，请先明确选择要提交的稿件；未提交的其他另存件会保留在草稿目录中。'
  if (session.modified) return session.outputId ? '已检测到修改，保存后将作为该产出的新版本入库；旧版本文件不受影响。' : '已检测到修改，可保存为项目产出；模板原件不受影响。'
  return '请直接保存当前追踪文件（Ctrl+S）并关闭编辑器；若使用了「另存为」更改路径，请手动上传新文件。'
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
      <div class="document-card-heading"><div><h4>{{ item.name }}</h4><p v-if="item.note">{{ item.note }}</p></div><div class="inline-actions"><button v-if="templateAvailable(item)" class="button secondary small" :disabled="busy" @click="emit('startTemplateEdit', item.id)"><UiIcon name="edit" />基于模板编辑</button><button class="button secondary small" :disabled="busy" @click="emit('edit', item)"><UiIcon name="edit" />编辑</button><ActionMenu :label="`${item.name}操作`" :disabled="busy"><template v-if="templateAvailable(item)"><button @click="emit('startTemplateEdit', item.id)"><UiIcon name="edit" />基于模板编辑</button><button v-for="editor in specificEditors" :key="editor.id" @click="emit('startTemplateEdit', item.id, editor.id)"><UiIcon name="edit" />用 {{ editor.name }} 编辑模板副本</button><hr></template><button @click="emit('upload', item.id)"><UiIcon name="upload" />上传文件</button><button class="danger" @click="emit('remove', item)">删除文件项</button></ActionMenu></div></div>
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
            <p class="edit-session-path" :title="session.draftFullPath || session.draftPath">追踪文件：{{ session.draftFullPath || session.draftPath }}</p>
            <div v-if="session.extraFiles.length" class="edit-session-picker">
              <label>
                <span>选择要提交的稿件</span>
                <select v-model="selectedFiles[session.id]" aria-label="选择要提交的稿件">
                  <option value="">请选择要提交的稿件…</option>
                  <option v-if="session.fileExists" :value="session.fileName">{{ session.fileName }}（原草稿）</option>
                  <option v-for="extra in session.extraFiles" :key="extra" :value="extra">{{ extra }}（另存件）</option>
                </select>
              </label>
            </div>
          </div>
          <div class="edit-session-actions">
            <button :class="((session.modified && !session.extraFiles.length) || Boolean(selectedFiles[session.id])) && !session.locked && (session.fileExists || session.extraFiles.length > 0) ? 'button primary small' : 'button secondary small'" :disabled="busy || (!session.fileExists && !session.extraFiles.length)" @click="submitSession(session)">保存到项目</button>
            <button class="button secondary small" :disabled="busy || !session.fileExists" @click="emit('reopenSession', session.id)">继续编辑</button>
            <button class="button secondary small" :disabled="busy" @click="emit('refreshSession', session.id)">刷新状态</button>
            <button class="link danger" :disabled="busy" @click="emit('discardSession', session.id)">放弃</button>
          </div>
        </div>
      </div>
      <div class="document-attachments"><div v-for="file in item.attachments" :key="file.id" class="document-attachment"><UiIcon name="file" /><button class="attachment-name" :title="outputVersionForAttachment(file.id) ? '以只读副本打开，不修改已登记版本' : file.path" :disabled="busy || !file.exists" @click="emit('open', file.id)">{{ file.name }}</button><span v-if="outputVersionForAttachment(file.id)" class="tag" :class="outputVersionForAttachment(file.id)!.isCurrent ? 'green' : 'neutral'">{{ outputVersionForAttachment(file.id)!.isCurrent ? `产出 V${outputVersionForAttachment(file.id)!.version.version}` : `历史 V${outputVersionForAttachment(file.id)!.version.version}` }}</span><span v-if="!file.exists" class="file-warning">文件失效</span><button v-if="!file.exists" class="link" :disabled="busy" @click="emit('relocate', file.id)">重新定位</button><button v-else class="button secondary small" :disabled="busy" @click="emit('open', file.id)">打开</button><ActionMenu :label="`${file.name}附件操作`" :disabled="busy"><template v-if="file.exists && outputVersionForAttachment(file.id)"><button @click="emit('startOutputEdit', outputVersionForAttachment(file.id)!.output.id)"><UiIcon name="edit" />编辑新版本</button><button v-for="editor in specificEditors" :key="editor.id" @click="emit('startOutputEdit', outputVersionForAttachment(file.id)!.output.id, editor.id)"><UiIcon name="edit" />用 {{ editor.name }} 编辑新版本</button><hr></template><template v-else-if="file.exists"><button @click="emit('startAttachmentEdit', file.id)"><UiIcon name="edit" />新建副本编辑</button><button v-for="editor in specificEditors" :key="editor.id" @click="emit('startAttachmentEdit', file.id, editor.id)"><UiIcon name="edit" />用 {{ editor.name }} 编辑副本</button><hr></template><button v-if="!outputVersionForAttachment(file.id) || !file.exists" @click="emit('relocate', file.id)">重新定位</button><button class="danger" @click="emit('detach', file.id)">移除附件</button></ActionMenu></div><div v-if="!item.attachments.length" class="document-attachment"><UiIcon name="file" /><span class="attachment-name muted">未上传</span><button class="button secondary small" :disabled="busy" @click="emit('upload', item.id)"><UiIcon name="upload" />上传</button></div></div>
    </article>
    <div v-if="!items.length" class="empty compact">暂无文件项</div>
  </div>
</template>
