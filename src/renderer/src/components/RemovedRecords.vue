<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { matchesSearchTerms, searchTerms } from '../../../shared/search-text'
import { removalLabels, removalContextText, type RemovedRecord } from '../../../shared/model'
import { formatOutputUpdatedAt } from '../output-library'
import { vFadeOnChange } from '../motion'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ entries: RemovedRecord[]; busy: boolean; restoringId: string }>()
const emit = defineEmits<{ restore: [record: RemovedRecord] }>()
const query = ref('')
const kind = ref('')
const trail = ref<{ id: string; scrollTop: number; query: string; kind: string; parentId: string }[]>([])
const heading = ref<HTMLElement | null>(null)
const focused = computed(() => props.entries.find(record => record.id === trail.value.at(-1)?.parentId))
const child = computed(() => props.entries.find(record => record.id === trail.value.at(-1)?.id))
const byTarget = computed(() => new Map(props.entries.map(record => [record.kind + ':' + record.targetId, record])))
function parents(record: RemovedRecord) {
  const result: RemovedRecord[] = []
  if (record.kind !== 'project') {
    const project = byTarget.value.get('project:' + record.projectId)
    if (project) result.push(project)
  }
  if ((record.kind === 'item' || record.kind === 'output') && record.eventId) {
    const event = byTarget.value.get('event:' + record.eventId)
    if (event) result.push(event)
  }
  if (record.kind === 'output' && record.itemId) {
    const item = byTarget.value.get('item:' + record.itemId)
    if (item) result.push(item)
  }
  return result
}
const visible = computed(() => {
  if (focused.value) return [focused.value]
  const terms = searchTerms(query.value)
  return props.entries.filter(record => (!kind.value || record.kind === kind.value) &&
    matchesSearchTerms([record.name, record.projectName, record.eventName, record.customer, record.itemName, record.fileName], terms))
})
function viewport() { return document.querySelector<HTMLElement>('main.view') }
async function locate(record: RemovedRecord, parent: RemovedRecord) {
  trail.value.push({ id: record.id, parentId: parent.id, query: query.value, kind: kind.value, scrollTop: viewport()?.scrollTop ?? 0 })
  await nextTick()
  const main = viewport()
  if (main) main.scrollTop = 0
  heading.value?.focus({ preventScroll: true })
}
async function back() {
  const previous = trail.value.pop()
  if (!previous) return
  query.value = previous.query
  kind.value = previous.kind
  await nextTick()
  const main = viewport()
  if (main) main.scrollTop = previous.scrollTop
  const row = document.querySelector<HTMLElement>(`[data-removed-id="${CSS.escape(previous.id)}"]`)
  const link = row?.querySelector<HTMLElement>(`[data-parent-id="${CSS.escape(previous.parentId)}"]`)
  const target = link ?? row ?? heading.value
  target?.focus({ preventScroll: true })
}
// Restoring a located parent returns to the record that led to it.
watch(() => focused.value, record => {
  if (!record && trail.value.length) void back()
}, { flush: 'post' })
</script>

<template>
  <section class="page-section removed-records">
    <div class="page-heading"><div class="title-with-count"><h1 ref="heading" tabindex="-1">{{ focused ? '所属' + removalLabels[focused.kind] : '已移除' }}</h1><span v-if="!focused">{{ visible.length }} 项</span></div></div>
    <button v-if="focused" type="button" class="button secondary small removed-back" @click="back"><UiIcon name="back" /><span>{{ trail.length > 1 ? '返回上一级' : '返回已移除列表' }}</span></button>
    <div v-else class="filter-bar">
      <label class="filter-search"><UiIcon name="search" /><input v-model="query" type="search" aria-label="搜索已移除记录" placeholder="搜索项目、事项、文件项或产出"></label>
      <select v-model="kind" aria-label="记录类型">
        <option value="">全部类型</option>
        <option v-for="(label, type) in removalLabels" :key="type" :value="type">{{ label }}</option>
      </select>
      <button v-if="query || kind" type="button" class="link" @click="query = ''; kind = ''">清除筛选</button>
    </div>
    <div v-if="!visible.length" class="empty">
      <UiIcon name="restore" class="empty-icon" />
      <h3>{{ entries.length ? '没有符合条件的记录' : '暂无已移除记录' }}</h3>
    </div>
    <ul v-else v-fade-on-change="kind" class="removed-list">
      <li v-for="record in visible" :key="record.id" :data-flip-key="record.id" :data-removed-id="record.id" tabindex="-1">
        <div>
          <span class="tag neutral">{{ removalLabels[record.kind] }}</span>
          <strong>{{ record.name }}</strong>
          <p>{{ removalContextText(record) }}</p>
          <p v-if="child" class="removed-child">来自{{ removalLabels[child.kind] }}「{{ child.name }}」</p>
          <time :datetime="record.removedAt">移除于 {{ formatOutputUpdatedAt(record.removedAt) }}</time>
        </div>
        <div v-if="record.blockedBy" class="removed-actions">
          <span class="blocked">请先恢复所属{{ removalLabels[record.blockedBy] }}</span>
          <button v-for="parent in parents(record)" :key="parent.id" type="button" class="button secondary small"
            :data-parent-id="parent.id" @click="locate(record, parent)"><span>查看所属{{ removalLabels[parent.kind] }}</span></button>
        </div>
        <button v-else type="button" :class="{ 'is-busy': restoringId === record.id }" class="button secondary small" :disabled="busy"
          :aria-label="`恢复${removalLabels[record.kind]}「${record.name}」`" @click="emit('restore', record)"><span :key="String(restoringId === record.id)" class="button-label">{{ restoringId === record.id ? '正在恢复…' : '恢复' }}</span></button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.removed-list { padding: 0; margin: 0; list-style: none; font-size: var(--font-body-sm); }
.removed-list li { display: flex; justify-content: space-between; align-items: center; gap: var(--spacing-md); padding: var(--spacing-sm); border-radius: var(--radius-md); }
.removed-list li:hover { background: var(--color-surface-hover); }
.removed-list li > div { min-width: 0; overflow-wrap: anywhere; }
.removed-list strong { font-weight: 500; margin-left: var(--spacing-xs); }
.removed-list p { color: var(--color-ink-secondary); margin-top: var(--spacing-xxs); }
.removed-child { font-size: var(--font-caption); color: var(--color-ink-muted); }
.removed-list time { display: block; margin-top: var(--spacing-xxs); color: var(--color-ink-muted); font-size: var(--font-caption); font-variant-numeric: tabular-nums; }
.removed-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: var(--spacing-xs); }
.blocked { color: var(--color-ink-secondary); }
.removed-back { margin-bottom: var(--spacing-md); }
@media (max-width: 1100px) {
  .removed-list li { flex-wrap: wrap; }
  .removed-actions { justify-content: flex-start; }
}
</style>
