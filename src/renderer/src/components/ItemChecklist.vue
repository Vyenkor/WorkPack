<script setup lang="ts">
import { computed } from 'vue'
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
  reopenSession: [sessionId: string, editorId?: string]
  refreshSession: [sessionId: string]
  commitSession: [sessionId: string]
  discardSession: [sessionId: string]
}>()

const specificEditors = computed(() => props.editors.filter(editor => editor.available && editor.kind !== 'system'))

function templateAvailable(item: Item) {
  if (!item.templateId) return false
  const template = props.templates.find(entry => entry.id === item.templateId)
  return Boolean(template && template.assets.some(asset => asset.exists))
}

function itemSessions(itemId: string) {
  return props.editSessions.filter(session => session.itemId === itemId)
}

function outputForAttachment(attachmentId: string) {
  return props.outputs.find(output => output.attachmentId === attachmentId) ?? null
}

function editorName(editorId: string) {
  return props.editors.find(editor => editor.id === editorId)?.name ?? '系统默认程序'
}

function sessionBadge(session: EditSession) {
  if (!session.fileExists) return { label: '草稿丢失', tone: 'danger' }
  if (session.locked) return { label: '编辑中（占用）', tone: 'orange' }
  if (session.modified) return { label: '已检测到修改', tone: 'green' }
  return { label: '编辑中', tone: 'neutral' }
}

function sessionHint(session: EditSession) {
  if (!session.fileExists) return '追踪的草稿文件已不存在，请放弃该草稿后重新发起编辑。'
  if (session.locked) return '文档正在外部编辑器中占用，请先保存（Ctrl+S）并关闭文档后再点击「保存到项目」。'
  if (session.modified) return '已检测到修改，可保存为项目产出；模板原件不受影响。'
  return '请直接保存当前追踪文件（Ctrl+S）并关闭编辑器；若使用了「另存为」更改路径，请手动上传新文件。'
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
          </div>
          <div class="edit-session-actions">
            <button :class="session.modified && !session.locked && session.fileExists ? 'button primary small' : 'button secondary small'" :disabled="busy || !session.fileExists" @click="emit('commitSession', session.id)">保存到项目</button>
            <button class="button secondary small" :disabled="busy || !session.fileExists" @click="emit('reopenSession', session.id)">继续编辑</button>
            <button class="button secondary small" :disabled="busy" @click="emit('refreshSession', session.id)">刷新状态</button>
            <button class="link danger" :disabled="busy" @click="emit('discardSession', session.id)">放弃</button>
          </div>
        </div>
      </div>
      <div class="document-attachments"><div v-for="file in item.attachments" :key="file.id" class="document-attachment"><UiIcon name="file" /><button class="attachment-name" :title="file.path" :disabled="busy || !file.exists" @click="emit('open', file.id)">{{ file.name }}</button><span v-if="outputForAttachment(file.id)" class="tag green">产出 V{{ outputForAttachment(file.id)!.currentVersion }}</span><span v-if="!file.exists" class="file-warning">文件失效</span><button v-if="!file.exists" class="link" :disabled="busy" @click="emit('relocate', file.id)">重新定位</button><button v-else class="button secondary small" :disabled="busy" @click="emit('open', file.id)">打开</button><ActionMenu :label="`${file.name}附件操作`" :disabled="busy"><template v-if="file.exists"><button @click="emit('startAttachmentEdit', file.id)"><UiIcon name="edit" />新建副本编辑</button><button v-for="editor in specificEditors" :key="editor.id" @click="emit('startAttachmentEdit', file.id, editor.id)"><UiIcon name="edit" />用 {{ editor.name }} 编辑副本</button><hr></template><button @click="emit('relocate', file.id)">重新定位</button><button class="danger" @click="emit('detach', file.id)">移除附件</button></ActionMenu></div><div v-if="!item.attachments.length" class="document-attachment"><UiIcon name="file" /><span class="attachment-name muted">未上传</span><button class="button secondary small" :disabled="busy" @click="emit('upload', item.id)"><UiIcon name="upload" />上传</button></div></div>
    </article>
    <div v-if="!items.length" class="empty compact">暂无文件项</div>
  </div>
</template>
