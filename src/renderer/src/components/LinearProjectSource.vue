<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import LinearProjectCompare from './LinearProjectCompare.vue'
import { linearDateLabel, type LinearProjectDetails, type LinearProjectField, type LinearProjectUpdate } from '../../../shared/linear'
import { urgencyLabels, type Project } from '../../../shared/model'

const props = defineProps<{
  project: Project
  busy: boolean
  run: (action: () => Promise<void>) => Promise<void>
  refresh: () => Promise<void>
}>()
const draft = ref<LinearProjectUpdate>()
const reading = ref(false)
let cancelled = false
function discard(ticket: string) {
  return window.workpack.discardLinearProjectUpdate(ticket).catch(() => {})
}
onBeforeUnmount(() => {
  cancelled = true
  if (draft.value) void discard(draft.value.ticket)
})
const feedback = ref('')
const failure = ref('')
const previewButton = ref<HTMLButtonElement>()
const opened = ref(false)
const source = ref<LinearProjectDetails>()
const error = ref('')
const labels: Record<LinearProjectField, string> = {
  name: '项目名称', owner: '负责人', customer: '客户', plannedStart: '计划开始', targetDate: '目标完成', urgency: '紧急程度'
}

async function preview() {
  if (props.busy || reading.value) return
  failure.value = ''
  feedback.value = ''
  await props.run(async () => {
    cancelled = false
    reading.value = true
    try {
      const result = await window.workpack.previewLinearProjectUpdate(props.project.id)
      if (cancelled) {
        if (result.state === 'ready') await discard(result.ticket)
        failure.value = '已取消 Linear 请求。'
      } else if (result.state === 'ready') draft.value = result
      else {
        const status = { archived: '来源已归档', deleted: '来源已移至回收站', unavailable: '暂时无法访问来源' }
        feedback.value = status[result.state] + '。本地项目和文件已保留。'
      }
    } catch (reason) {
      failure.value = reason instanceof Error ? reason.message : '读取失败，请稍后重试。'
    } finally { reading.value = false }
  })
  if (!draft.value) previewButton.value?.focus({ preventScroll: true })
}

async function cancelReading() {
  cancelled = true
  try { await window.workpack.cancelLinearRead() }
  catch { failure.value = '取消读取失败，请稍后重试。' }
}

async function cancel() {
  if (draft.value) void discard(draft.value.ticket)
  draft.value = undefined
  failure.value = ''
  await nextTick()
  previewButton.value?.focus()
}

async function apply(follow: LinearProjectField[], customerId?: string) {
  if (props.busy || !draft.value) return
  const { ticket, customerUnavailable } = draft.value
  failure.value = ''
  await props.run(async () => {
    try {
      const result = await window.workpack.confirmLinearProjectUpdate({ ticket, follow, customerId })
      draft.value = undefined
      await props.refresh()
      feedback.value = `已同步来源。更新 ${result.updated.length} 项，保留本地 ${result.kept.length} 项。`
      if (customerUnavailable && !customerId) feedback.value += '客户关联暂不可用，保留上次记录。'
    } catch (reason) {
      failure.value = reason instanceof Error ? reason.message : '更新失败，请重新预览。'
    }
  })
  if (!draft.value) previewButton.value?.focus({ preventScroll: true })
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
    <LinearProjectCompare v-if="draft" :draft="draft" :labels="labels" :busy="busy" :run="run" @cancel="cancel" @apply="apply" />
    <div v-else-if="source" class="linear-tools">
      <template v-if="reading">
        <span role="status">正在读取 Linear 项目…</span>
        <button type="button" class="link" @click="cancelReading">取消读取</button>
      </template>
      <button v-else ref="previewButton" type="button" class="button secondary small" :disabled="busy" @click="preview">预览更新</button>
      <span v-if="feedback" role="status">{{ feedback }}</span>
    </div>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <dl v-if="source && !draft">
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
      <dt>最近同步</dt><dd>{{ new Date(source.syncedAt).toLocaleString('zh-CN', { hour12: false }) }}</dd>
      <template v-if="source.localFields.length">
        <dt>本地另填</dt><dd>{{ source.localFields.map(key => labels[key]).join('、') }}</dd>
      </template>
    </dl>
    <p v-else-if="error" role="alert">{{ error }}</p>
  </details>
</template>

<style scoped>
.linear-source { font-size: var(--font-body-sm); color: var(--color-ink-muted); }
.linear-tools { display: flex; gap: var(--spacing-sm); align-items: center; flex-wrap: wrap; margin-top: var(--spacing-xs); }
.linear-source summary { width: fit-content; cursor: pointer; }
.linear-source dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--spacing-xs) var(--spacing-lg); margin: var(--spacing-sm) 0 0; }
.linear-source dd { white-space: pre-wrap; color: var(--color-ink); margin: 0; overflow-wrap: anywhere; user-select: text; }
.linear-source [role="alert"] { color: var(--color-danger); }
</style>
