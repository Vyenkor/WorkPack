<script setup lang="ts">
import UiIcon from './UiIcon.vue'
import { formatTimestamp } from '../date-format'
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { issueImportReasons, linearIssueFieldLabels, type LinearImportBatch } from '../../../shared/linear-issues'
import type { Project } from '../../../shared/model'

const props = defineProps<{ project: Project }>()
const opened = ref(false)
const loading = ref(false)
const failed = ref(false)
const batches = ref<LinearImportBatch[]>([])
const before = ref<number | null>(null)
const panel = ref<HTMLElement>()
let request = 0
onBeforeUnmount(() => { request++ })

watch([opened, () => props.project], ([open]) => {
  request++
  before.value = null
  batches.value = []
  if (open) void load()
})

async function load() {
  const id = ++request
  loading.value = true
  failed.value = false
  const append = before.value !== null
  try {
    const page = await window.workpack.linearImportHistory({ projectId: props.project.id, before: before.value })
    if (id !== request) return
    batches.value.push(...page.batches)
    before.value = page.next
    if (append && page.batches.length) {
      await nextTick()
      if (id === request) panel.value?.querySelector<HTMLElement>(`[data-batch="${page.batches[0].sequence}"]`)?.focus()
    }
  } catch {
    if (id === request) failed.value = true
  } finally {
    if (id === request) loading.value = false
  }
}

function counts(batch: LinearImportBatch) {
  const total = { created: 0, skipped: 0, failed: 0 }
  for (const row of batch.records) total[row.status]++
  return `新增 ${total.created} 项，跳过 ${total.skipped} 项，失败 ${total.failed} 项`
}
</script>

<template>
  <div class="import-history">
    <button type="button" class="link" :aria-expanded="opened" @click="opened = !opened"><UiIcon name="chevron-down" :class="{ folded: !opened }" />事项导入记录</button>
    <div v-if="opened" ref="panel" role="region" aria-label="事项导入记录">
      <details v-for="batch in batches" :key="batch.sequence">
        <summary :data-batch="batch.sequence">
          <time :datetime="batch.finishedAt">{{ formatTimestamp(batch.finishedAt) }}</time>
          <span class="action">{{ batch.action === 'retry' ? '重试失败项' : '确认导入' }}</span>
          {{ counts(batch) }}
        </summary>
        <ul>
          <li v-for="row in batch.records" :key="row.externalId">
            <span>{{ row.identifier }} · {{ row.title }}</span>
            <span v-if="row.status === 'created'">已新增<template v-if="row.localFields.length"> · 本地另填{{ row.localFields.map(key => linearIssueFieldLabels[key]).join('、') }}</template></span>
            <span v-else-if="row.status === 'skipped'">已跳过 · {{ issueImportReasons[row.reason] }}</span>
            <span v-else class="failure">失败 · {{ issueImportReasons.failed }}</span>
          </li>
        </ul>
      </details>
      <div v-if="loading" role="status" class="inline-loading">正在读取导入记录…</div>
      <div v-else-if="failed" role="alert">无法读取导入记录。<button type="button" class="link" @click="load">重试</button></div>
      <div v-else-if="!batches.length" class="empty compact" role="status"><UiIcon name="event" class="empty-icon" /><h3>暂无事项导入记录</h3></div>
      <button v-else-if="before" type="button" class="link" @click="load">加载更早记录</button>
    </div>
  </div>
</template>

<style scoped>
.folded { transform: rotate(-90deg); }
.import-history { margin-top: var(--spacing-sm); overflow-wrap: anywhere; }
summary { width: fit-content; max-width: 100%; padding: var(--spacing-xs) 0; cursor: pointer; }
time, .action { margin-right: var(--spacing-sm); color: var(--color-ink); }
ul { list-style: none; padding: 0; margin: 0 0 var(--spacing-sm); }
li { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-md); padding: var(--spacing-xs) 0; user-select: text; }
li span:first-child { color: var(--color-ink); }
.failure, [role="alert"] { color: var(--color-danger); }
</style>
