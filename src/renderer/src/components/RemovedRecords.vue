<script setup lang="ts">
import { computed, ref } from 'vue'
import { removalLabels, type RemovedRecord } from '../../../shared/model'
import { formatOutputUpdatedAt } from '../output-library'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ entries: RemovedRecord[]; busy: boolean }>()
const emit = defineEmits<{ restore: [record: RemovedRecord] }>()
const query = ref('')
const kind = ref('')
const visible = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  return props.entries.filter(record => (!kind.value || record.kind === kind.value) &&
    [record.name, record.projectName, record.eventName, record.customer].some(text => text?.toLowerCase().includes(keyword)))
})

function context(record: RemovedRecord) {
  if (record.kind === 'project') return [record.customer, record.projectFolder].filter(Boolean).join(' · ')
  return [record.projectName, record.kind === 'item' ? record.eventName : '', record.eventDate].filter(Boolean).join(' · ')
}
</script>

<template>
  <section class="page-section removed-records">
    <div class="page-heading"><div class="title-with-count"><h1>已移除</h1><span>{{ visible.length }} 项</span></div></div>
    <div class="filter-bar">
      <label class="filter-search"><UiIcon name="search" /><input v-model="query" type="search" aria-label="搜索已移除记录" placeholder="搜索项目、事项或文件项"></label>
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
    <ul v-else class="removed-list">
      <li v-for="record in visible" :key="record.id">
        <div>
          <span class="tag neutral">{{ removalLabels[record.kind] }}</span>
          <strong>{{ record.name }}</strong>
          <p>{{ context(record) }}</p>
          <time :datetime="record.removedAt">移除于 {{ formatOutputUpdatedAt(record.removedAt) }}</time>
        </div>
        <span v-if="record.blockedBy" class="blocked">请先恢复所属{{ removalLabels[record.blockedBy] }}</span>
        <button v-else type="button" class="button secondary small" :disabled="busy"
          :aria-label="`恢复${removalLabels[record.kind]}「${record.name}」`" @click="emit('restore', record)">恢复</button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.removed-list { padding: 0; margin: 0; list-style: none; font-size: var(--font-body-sm); }
.removed-list li { display: flex; justify-content: space-between; align-items: center; gap: var(--spacing-md); padding: var(--spacing-sm) 0; border-bottom: 1px solid var(--color-hairline); }
.removed-list li > div { min-width: 0; overflow-wrap: anywhere; }
.removed-list strong { font-weight: 500; margin-left: var(--spacing-xs); }
.removed-list p { color: var(--color-ink-secondary); margin-top: var(--spacing-xxs); }
.removed-list time { display: block; margin-top: var(--spacing-xxs); color: var(--color-ink-muted); font-size: var(--font-caption); font-variant-numeric: tabular-nums; }
.blocked { flex: none; color: var(--color-ink-secondary); }
</style>
