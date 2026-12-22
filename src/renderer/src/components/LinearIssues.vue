<script setup lang="ts">
import { confirmUnsaved } from '../confirm-unsaved'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import LinearIssueReview from './LinearIssueReview.vue'
import { linearDateLabel } from '../../../shared/linear'
import { linearIssueFields, type LinearIssue, type LinearIssueSelection } from '../../../shared/linear-issues'
import { urgencyLabels, type Project, type RemovedRecord } from '../../../shared/model'
import UiIcon from './UiIcon.vue'

const props = defineProps<{
  removed: RemovedRecord[]
  project: Project
  busy: boolean
  refresh: () => Promise<void>
  run: (action: () => Promise<void>) => Promise<void>
}>()
const emit = defineEmits<{ close: [] }>()

const dirty = defineModel<boolean>('dirty', { required: true })
function finish() {
  dirty.value = false
  emit('close')
}
const previewId = ref('')
const chosen = ref(new Map<string, LinearIssueSelection & { identifier: string }>())
const reviewing = ref(false)
const removedIssues = computed(() => new Set(props.removed.flatMap(row =>
  row.kind === 'event' && row.linear && row.linear.workspaceId === props.project.linear?.workspaceId ? [row.linear.externalId] : [])))
const alreadyImported = computed(() => new Set([
  ...removedIssues.value, ...props.project.events.flatMap(event => event.linear ? [event.linear.externalId] : [])
]))
const choices = computed(() => [...chosen.value.values()])
const reviewButton = ref<HTMLButtonElement>()
let scrollPosition = 0
function review() {
  scrollPosition = list.value?.scrollTop ?? 0
  reviewing.value = true
}
const changed = ref(false)
watch(() => chosen.value.size, size => { dirty.value = !!size }, { flush: 'sync' })
function selectIssue(issue: LinearIssue) {
  if (chosen.value.has(issue.id)) chosen.value.delete(issue.id)
  else if (chosen.value.size < 100 && !alreadyImported.value.has(issue.id)) {
    chosen.value.set(issue.id, { externalId: issue.id, identifier: issue.identifier,
      updatedAt: issue.updatedAt, values: linearIssueFields(issue) })
  }
}
async function back() {
  reviewing.value = false
  await nextTick()
  if (list.value) list.value.scrollTop = scrollPosition
  reviewButton.value?.focus()
}

const search = ref('')
const submitted = ref('')
const rows = ref<LinearIssue[]>([])
const expanded = ref('')
const after = ref<string | null>(null)
const reading = ref(false)
const cancelling = ref(false)
const error = ref('')
const field = ref<HTMLInputElement>()
const retry = ref<HTMLButtonElement>()
const list = ref<HTMLElement>()

async function read(more = false) {
  if (props.busy || reading.value) return
  if (!more && chosen.value.size && !await confirmUnsaved([`已勾选的 ${chosen.value.size} 个事项及已填字段`], message => { error.value = message })) return
  reading.value = true
  error.value = ''
  if (!more) {
    after.value = null
    expanded.value = ''
    submitted.value = search.value.trim()
    rows.value = []
    chosen.value.clear()
    changed.value = false
    previewId.value = ''
  }
  const start = rows.value.length
  await props.run(async () => {
    try {
      const page = await window.workpack.linearIssues({
        projectId: props.project.id, search: submitted.value, after: after.value
      })
      previewId.value = page.previewId
      if (cancelling.value) throw new Error('已取消 Linear 请求。')
      const byId = new Map(rows.value.map(row => [row.id, row]))
      for (const issue of page.items) {
        const selected = chosen.value.get(issue.id)
        if (selected && selected.updatedAt !== issue.updatedAt) {
          chosen.value.delete(issue.id)
          changed.value = true
        }
        byId.set(issue.id, issue)
      }
      rows.value = [...byId.values()]
      after.value = page.next
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '无法读取 Linear 事项，请重试。'
    } finally {
      reading.value = false
      cancelling.value = false
    }
  })
  await nextTick()
  if (error.value) retry.value?.focus()
  else if (more) (list.value?.querySelectorAll<HTMLButtonElement>('.issue-title')[start] ?? field.value)?.focus()
  else field.value?.focus()
}

async function cancelRead() {
  cancelling.value = true
  try { await window.workpack.cancelLinearRead() }
  catch { cancelling.value = false }
}

onMounted(() => read())
onBeforeUnmount(() => {
  if (previewId.value) void window.workpack.closeLinearIssues(previewId.value).catch(() => {})
})
</script>

<template>
  <div class="modal-heading">
    <h2 id="modal-title">Linear 事项</h2>
    <button type="button" class="modal-close" aria-label="关闭弹窗" :disabled="busy" @click="$emit('close')">
      <UiIcon name="close" />
    </button>
  </div>
  <section class="linear-issues" aria-label="来源事项">
    <div class="issue-header">
      <strong>{{ project.name }}</strong>
      <span v-if="rows.length">已读取 {{ rows.length }} 项</span>
    </div>
    <LinearIssueReview v-if="reviewing" :project-id="project.id" :preview-id="previewId" :choices="choices"
      :busy="busy" :run="run" :refresh="refresh" @back="back" @finish="finish" @saved="dirty = false" />
    <template v-else>
      <form class="issue-search" role="search" @submit.prevent="read()">
        <label class="filter-search"><UiIcon name="search" /><input ref="field" v-model="search" aria-label="搜索 Linear 事项" type="search" placeholder="搜索事项标题"
          :disabled="busy" maxlength="200"></label>
        <button class="button secondary" type="submit" :disabled="busy"><span>搜索</span></button>
      </form>
      <ul v-if="rows.length" ref="list" class="issue-list">
        <li v-for="issue in rows" :key="issue.id" class="issue">
          <div class="issue-row">
            <input type="checkbox" :aria-label="'选择 ' + issue.identifier + ' ' + issue.title"
              :checked="chosen.has(issue.id)" :disabled="busy || alreadyImported.has(issue.id) || (chosen.size >= 100 && !chosen.has(issue.id))"
              @change="selectIssue(issue)">
            <button type="button" class="issue-title" :disabled="busy" :aria-expanded="expanded === issue.id"
              @click="expanded = expanded === issue.id ? '' : issue.id">
              <span>{{ issue.identifier }}</span>
              <strong>{{ issue.title }}</strong>
              <span>{{ removedIssues.has(issue.id) ? '已移除，请先恢复' : alreadyImported.has(issue.id) ? '已导入' : issue.state.name }}</span>
              <span class="issue-deadline">{{ issue.dueDate ? linearDateLabel(issue.dueDate, null) : '未设截止' }}</span>
            </button>
          </div>
          <dl v-if="expanded === issue.id" class="issue-detail">
            <template v-if="alreadyImported.has(issue.id)"><dt>来源状态</dt><dd>{{ issue.state.name }}</dd></template>
            <dt>经办人</dt><dd>{{ issue.assignee?.displayName || '未设置' }}</dd>
            <dt>紧急程度</dt><dd>{{ urgencyLabels[issue.urgency] }}</dd>
            <dt>来源说明</dt><dd>{{ issue.description || '暂无说明' }}</dd>
            <dt>事项链接</dt><dd>{{ issue.url }}</dd>
          </dl>
        </li>
      </ul>
      <div v-if="reading" class="inline-actions">
        <span role="status" class="inline-loading">正在读取事项…</span>
        <button type="button" class="link" :disabled="cancelling" @click="cancelRead">取消读取</button>
      </div>
      <div v-else-if="error" class="inline-actions">
        <p role="alert">{{ error }}</p>
        <button ref="retry" type="button" class="link" :disabled="busy" @click="read(Boolean(after))">重试</button>
      </div>
      <button v-else-if="after" type="button" class="button secondary more" :disabled="busy" @click="read(true)"><span>加载更多事项</span></button>
      <div v-else-if="!rows.length" role="status" class="empty compact"><UiIcon name="search" class="empty-icon" /><h3>{{ submitted ? '没有匹配的事项' : '当前项目没有可读取的事项' }}</h3></div>
      <p v-if="changed" role="status">部分已勾选的事项有变化，请重新核对并勾选。</p>
      <div v-if="rows.length" class="issue-actions">
        <span>{{ chosen.size === 100 ? '已选满 100 项，请分批导入' : '已选 ' + chosen.size + ' 项' }}</span>
        <button ref="reviewButton" type="button" class="button primary" :disabled="busy || !chosen.size"
          @click="review"><span>核对并导入</span></button>
      </div>
    </template>
  </section>
</template>

<style scoped>
:global(.modal-card.linear-issues-modal) { width: min(720px, 100%); padding: var(--spacing-lg); }
.linear-issues { display: grid; gap: var(--spacing-sm); font-size: var(--font-body-sm); min-width: 0; }
.issue-header, .issue-search { display: flex; align-items: center; justify-content: space-between; gap: var(--spacing-sm); }
.issue-header strong { overflow-wrap: anywhere; }
.issue-header span { color: var(--color-ink-muted); white-space: nowrap; }
.issue-search input { flex: 1; }
.issue-list { list-style: none; margin: 0; padding: var(--spacing-xs); max-height: 44vh; overflow-y: auto; }
.issue-row { display: grid; grid-template-columns: 26px minmax(0, 1fr); align-items: center; }
.issue-row input { margin: 0; }
.issue-actions { display: flex; align-items: center; justify-content: flex-end; gap: var(--spacing-md); color: var(--color-ink-muted); }
.issue { display: grid; min-width: 0; border-bottom: 1px solid var(--color-hairline); }
.issue-title { display: grid; grid-template-columns: 100px minmax(0, 1fr) 90px 114px; align-items: center; text-align: left;
  gap: var(--spacing-xs); min-height: 42px; width: 100%; padding: var(--spacing-xs); color: var(--color-ink-muted); }
.issue-title:hover { background: var(--color-surface-hover); }
.issue-title strong { color: var(--color-ink); font-weight: 500; }
.issue-title span, .issue-title strong { overflow-wrap: anywhere; }
.issue-deadline { text-align: right; }
.issue-detail { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--spacing-xs) var(--spacing-md); margin: 0; padding: var(--spacing-sm); }
.issue-detail dt { color: var(--color-ink-muted); }
.issue-detail dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.linear-issues p { margin: 0; color: var(--color-ink-muted); }
.linear-issues [role="alert"] { color: var(--color-danger); }
.more { justify-self: start; }
</style>
