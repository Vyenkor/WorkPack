<script setup lang="ts">
import { ref, watch } from 'vue'
import { linearDateLabel } from '../../../shared/linear'
import type { LinearIssueDetails, LinearIssueFields } from '../../../shared/linear-issues'
import { urgencyLabels, type BusinessEvent } from '../../../shared/model'

const props = defineProps<{ event: BusinessEvent }>()
const opened = ref(false)
const source = ref<LinearIssueDetails>()
const error = ref('')
const labels: Record<keyof LinearIssueFields, string> = {
  name: '事项名称', owner: '经办人', deadline: '资料截止日期', urgency: '紧急程度'
}

watch([opened, () => props.event], async ([open, event], _, onCleanup) => {
  if (!open) return
  let stale = false
  onCleanup(() => { stale = true })
  error.value = ''
  try {
    const value = await window.workpack.linearIssueSource(event.id)
    if (!stale) source.value = value
  } catch {
    if (!stale) { source.value = undefined; error.value = '无法读取本地保存的来源事项。' }
  }
})
</script>

<template>
  <details class="issue-source" @toggle="opened = ($event.target as HTMLDetailsElement).open">
    <summary>Linear 来源 · {{ event.linear?.identifier }}</summary>
    <dl v-if="source">
      <dt>工作空间</dt><dd>{{ source.workspace }}</dd>
      <dt>事项名称</dt><dd>{{ source.issue.title }}</dd>
      <dt>来源状态</dt><dd>{{ source.issue.state.name }}</dd>
      <dt>经办人</dt><dd>{{ source.issue.assignee?.displayName || '未设置' }}</dd>
      <dt>资料截止日期</dt><dd>{{ linearDateLabel(source.issue.dueDate, null) }}</dd>
      <dt>紧急程度</dt><dd>{{ urgencyLabels[source.issue.urgency] }}</dd>
      <dt>来源说明</dt><dd>{{ source.issue.description || '暂无说明' }}</dd>
      <dt>事项链接</dt><dd>{{ source.issue.url }}</dd>
      <dt>关联时间</dt><dd>{{ new Date(source.syncedAt).toLocaleString('zh-CN', { hour12: false }) }}</dd>
      <template v-if="source.localFields.length">
        <dt>本地另填</dt><dd>{{ source.localFields.map(key => labels[key]).join('、') }}</dd>
      </template>
    </dl>
    <p v-else-if="error" role="alert">{{ error }}</p>
  </details>
</template>

<style scoped>
.issue-source { color: var(--color-ink-muted); font-size: var(--font-body-sm); margin-bottom: var(--spacing-sm); }
.issue-source summary { cursor: pointer; width: fit-content; max-width: 100%; overflow-wrap: anywhere; }
.issue-source dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--spacing-xs) var(--spacing-lg); margin: var(--spacing-sm) 0; }
.issue-source dd { color: var(--color-ink); margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.issue-source [role="alert"] { color: var(--color-danger); }
</style>
