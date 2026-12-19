<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { linearDateLabel } from '../../../shared/linear'
import type { LinearIssue } from '../../../shared/linear-issues'
import { urgencyLabels, type Project } from '../../../shared/model'
import UiIcon from './UiIcon.vue'

const props = defineProps<{
  project: Project
  busy: boolean
  run: (action: () => Promise<void>) => Promise<void>
}>()
defineEmits<{ close: [] }>()

const search = ref('')
const submitted = ref('')
const rows = ref<LinearIssue[]>([])
const expanded = ref('')
const after = ref<string | null>(null)
const seen = new Set<string>()
const reading = ref(false)
const cancelling = ref(false)
const error = ref('')
const field = ref<HTMLInputElement>()
const retry = ref<HTMLButtonElement>()
const list = ref<HTMLElement>()

async function read(more = false) {
  if (props.busy || reading.value) return
  reading.value = true
  error.value = ''
  if (!more) {
    after.value = null
    expanded.value = ''
    submitted.value = search.value.trim()
    rows.value = []
    seen.clear()
  }
  const start = rows.value.length
  await props.run(async () => {
    try {
      const page = await window.workpack.linearIssues({
        projectId: props.project.id, search: submitted.value, after: after.value
      })
      if (cancelling.value) throw new Error('已取消 Linear 请求。')
      if (page.next && seen.has(page.next)) throw new Error('Linear 重复返回同一页，请重新搜索。')
      if (page.next) seen.add(page.next)
      const byId = new Map(rows.value.map(row => [row.id, row]))
      for (const issue of page.items) byId.set(issue.id, issue)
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
    <form class="issue-search" role="search" @submit.prevent="read()">
      <input ref="field" v-model="search" aria-label="搜索 Linear 事项" type="search" placeholder="搜索事项标题"
        :disabled="busy" maxlength="200">
      <button class="button secondary" type="submit" :disabled="busy">搜索</button>
    </form>
    <ul v-if="rows.length" ref="list" class="issue-list">
      <li v-for="issue in rows" :key="issue.id" class="issue">
        <button type="button" class="issue-title" :disabled="busy" :aria-expanded="expanded === issue.id"
          @click="expanded = expanded === issue.id ? '' : issue.id">
          <span>{{ issue.identifier }}</span>
          <strong>{{ issue.title }}</strong>
          <span>{{ issue.state.name }}</span>
          <span class="issue-deadline">{{ issue.dueDate ? linearDateLabel(issue.dueDate, null) : '未设截止' }}</span>
        </button>
        <dl v-if="expanded === issue.id" class="issue-detail">
          <dt>经办人</dt><dd>{{ issue.assignee?.displayName || '未设置' }}</dd>
          <dt>紧急程度</dt><dd>{{ urgencyLabels[issue.urgency] }}</dd>
          <dt>来源说明</dt><dd>{{ issue.description || '暂无说明' }}</dd>
          <dt>事项链接</dt><dd>{{ issue.url }}</dd>
        </dl>
      </li>
    </ul>
    <div v-if="reading" class="inline-actions">
      <span role="status">正在读取事项…</span>
      <button type="button" class="link" :disabled="cancelling" @click="cancelRead">取消读取</button>
    </div>
    <div v-else-if="error" class="inline-actions">
      <p role="alert">{{ error }}</p>
      <button ref="retry" type="button" class="link" :disabled="busy" @click="read(Boolean(after))">重试</button>
    </div>
    <button v-else-if="after" type="button" class="button secondary more" :disabled="busy" @click="read(true)">加载更多事项</button>
    <p v-else-if="!rows.length" role="status">{{ submitted ? '没有匹配的事项' : '当前项目没有可读取的事项' }}</p>
  </section>
</template>

<style scoped>
:global(.modal-card.linear-issues-modal) { width: min(720px, 100%); padding: var(--spacing-lg); }
.linear-issues { display: grid; gap: var(--spacing-sm); font-size: var(--font-body-sm); min-width: 0; }
.issue-header, .issue-search { display: flex; align-items: center; justify-content: space-between; gap: var(--spacing-sm); }
.issue-header strong { overflow-wrap: anywhere; }
.issue-header span { color: var(--color-ink-muted); white-space: nowrap; }
.issue-search input { flex: 1; }
.issue-list { list-style: none; margin: 0; padding: 0; }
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
