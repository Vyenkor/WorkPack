<script setup lang="ts">
import { ref, watch } from 'vue'
import { linearDateLabel, type LinearProjectDetails, type LinearProjectFields } from '../../../shared/linear'
import { urgencyLabels, type Project } from '../../../shared/model'

const props = defineProps<{ project: Project }>()
const opened = ref(false)
const source = ref<LinearProjectDetails>()
const error = ref('')
const labels: Record<keyof LinearProjectFields, string> = {
  name: '项目名称', owner: '负责人', customer: '客户', plannedStart: '计划开始', targetDate: '目标完成', urgency: '紧急程度'
}

watch([opened, () => props.project], async ([open, project], _, onCleanup) => {
  if (!open) return
  let stale = false
  onCleanup(() => { stale = true })
  error.value = ''
  try {
    const value = await window.workpack.linearProjectSource(project.id)
    if (!stale) source.value = value
  } catch {
    if (!stale) { source.value = undefined; error.value = '无法读取本地保存的来源信息。' }
  }
})
</script>

<template>
  <details class="linear-source" @toggle="opened = ($event.target as HTMLDetailsElement).open">
    <summary>Linear 来源</summary>
    <dl v-if="source">
      <dt>工作空间</dt><dd>{{ source.workspace }}</dd>
      <dt>项目</dt><dd>{{ source.project.name }}</dd>
      <dt>来源状态</dt><dd>{{ source.project.status.name }}</dd>
      <dt>负责人</dt><dd>{{ source.project.lead?.displayName || '未设置' }}</dd>
      <dt>客户</dt><dd>{{ source.customer?.name || '未关联' }}</dd>
      <dt>紧急程度</dt><dd>{{ urgencyLabels[source.project.urgency] }}</dd>
      <dt>计划开始</dt><dd>{{ linearDateLabel(source.project.startDate, source.project.startDateResolution) }}</dd>
      <dt>目标完成</dt><dd>{{ linearDateLabel(source.project.targetDate, source.project.targetDateResolution) }}</dd>
      <dt>来源说明</dt><dd>{{ source.project.description || '暂无说明' }}</dd>
      <dt>项目链接</dt><dd>{{ source.project.url }}</dd>
      <dt>关联时间</dt><dd>{{ new Date(source.syncedAt).toLocaleString('zh-CN', { hour12: false }) }}</dd>
      <template v-if="source.localFields.length">
        <dt>本地另填</dt><dd>{{ source.localFields.map(key => labels[key]).join('、') }}</dd>
      </template>
    </dl>
    <p v-else-if="error" role="alert">{{ error }}</p>
  </details>
</template>

<style scoped>
.linear-source { font-size: var(--font-body-sm); color: var(--color-ink-muted); }
.linear-source summary { width: fit-content; cursor: pointer; }
.linear-source dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--spacing-xs) var(--spacing-lg); margin: var(--spacing-sm) 0 0; }
.linear-source dd { white-space: pre-wrap; color: var(--color-ink); margin: 0; overflow-wrap: anywhere; user-select: text; }
.linear-source [role="alert"] { color: var(--color-danger); }
</style>
