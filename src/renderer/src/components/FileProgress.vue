<script setup lang="ts">
import { computed } from 'vue'
import { gaps, progress, type Item } from '../../../shared/model'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ item: Item }>()
const remaining = computed(() => gaps(props.item))
const count = computed(() => progress([props.item]))
const missing = computed(() => props.item.attachments.some(file => !file.exists))
const done = computed(() => count.value.total > 0 && !remaining.value.length)
const percent = computed(() => done.value ? 100 : Math.min(count.value.percent, 99))
const caption = computed(() => missing.value ? '附件失效' : !count.value.total ? '暂无待办'
  : done.value ? '待办已完成' : percent.value + '%')
const description = computed(() => [
  count.value.total ? `已完成 ${count.value.done} 项，共 ${count.value.total} 项` : '暂无待办',
  ...remaining.value
].join('，'))
</script>

<template>
  <span class="file-progress" :class="{ missing, done, muted: !count.done }" role="img" :aria-label="caption + '，' + description" :title="description">
    <UiIcon v-if="missing" name="warning" />
    <svg v-else-if="count.total" viewBox="0 0 24 24" fill="none" stroke-width="2.6" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="var(--color-surface-hover)" />
      <circle class="arc" cx="12" cy="12" r="10" pathLength="100" stroke-dasharray="100"
        :stroke-linecap="percent ? 'round' : 'butt'" :stroke-dashoffset="100 - percent" transform="rotate(-90 12 12)" />
      <path v-if="done" d="m7.5 12 3 3 6-6" stroke="currentColor" pathLength="1" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    {{ caption }}
  </span>
</template>

<style scoped>
.file-progress { display: inline-flex; align-items: center; gap: var(--spacing-xs); white-space: nowrap; font-size: var(--font-body-sm); font-variant-numeric: tabular-nums; font-weight: 500; }
.file-progress svg { width: 20px; height: 20px; flex: none; }
.arc { stroke: var(--color-primary); }
.file-progress.done { color: var(--color-progress-complete); }
.done .arc { stroke: currentColor; }
.file-progress.missing { color: var(--color-status-pending); }
</style>
