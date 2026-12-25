<script setup lang="ts">
import { computed, ref } from 'vue'
import ColumnOptions from './ColumnOptions.vue'
import ActionMenu from './ActionMenu.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{
  label: string
  value?: string
  placeholder?: string
  options?: readonly { value: string; label: string }[]
  counts?: () => Map<string, number>
  activeLabel?: string
  clearLabel?: string
  direction?: 'ascending' | 'descending'
  sortable?: boolean
  time?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ select: [value: string]; clear: []; sort: [direction: 'ascending' | 'descending' | null] }>()
const root = ref<HTMLElement>()
const directions = ['ascending', 'descending'] as const
const description = computed(() => props.label + (props.activeLabel ? '，当前为' + props.activeLabel
  : props.sortable ? (props.options || props.time ? '筛选和排序' : '排序') : props.options ? '筛选' : ''))
function clear() {
  emit('clear')
  root.value?.querySelector<HTMLButtonElement>('.column-trigger')?.focus()
}
</script>

<template>
  <div ref="root" class="column-controls" :class="{ filtered: activeLabel }">
    <ActionMenu column class="template-column" :label="description" :disabled="disabled">
      <template #trigger>
        <span class="column-name" :title="description">{{ activeLabel || placeholder || label }}</span>
        <UiIcon v-if="direction" class="sort-direction" :class="direction" name="arrow" />
        <UiIcon v-if="!disabled" class="column-caret" name="chevron-down" />
      </template>
      <ColumnOptions v-if="options" :label="label" :options="options" :value="value" :counts="counts"
        @select="activeLabel && $event === value ? clear() : emit('select', $event)" />
      <slot />
      <template v-if="sortable">
        <hr v-if="options || time">
        <button v-for="order in directions" :key="order" :aria-pressed="direction === order" @click="emit('sort', order)">
          <UiIcon class="sort-direction" :class="order" name="arrow" />
          {{ time ? (order === 'ascending' ? '最早优先' : '最新优先') : (order === 'ascending' ? '按名称 A–Z' : '按名称 Z–A') }}
        </button>
        <button v-if="direction" @click="emit('sort', null)"><UiIcon name="refresh" />恢复默认排序</button>
      </template>
    </ActionMenu>
    <button v-if="activeLabel && !disabled" type="button" class="filter-clear" :aria-label="clearLabel || '清除' + label + '筛选'"
      :title="clearLabel || '清除' + label + '筛选'" @click="clear"><UiIcon name="close" /></button>
  </div>
</template>
