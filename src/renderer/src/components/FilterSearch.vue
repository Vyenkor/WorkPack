<script setup lang="ts">
import { computed, ref } from 'vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ label: string; placeholder: string; otherFilters?: number }>()
const emit = defineEmits<{ reset: [] }>()
const keyword = defineModel<string>({ required: true })
const multiple = computed(() => (props.otherFilters ?? 0) + Number(!!keyword.value.trim()) >= 2)
const input = ref<HTMLInputElement>()
function focus() { input.value?.focus() }
function clear() {
  keyword.value = ''
  focus()
}
defineExpose({ focus })
</script>

<template>
  <div class="filter-controls">
    <div class="filter-search" @click.self="focus">
      <UiIcon name="search" />
      <input ref="input" v-model="keyword" type="search" :aria-label="label" :placeholder="placeholder">
      <button type="button" class="filter-clear" title="清除搜索" aria-label="清除搜索"
        :disabled="!keyword" :aria-hidden="!keyword" @click="clear"><UiIcon name="close" /></button>
    </div>
    <slot />
    <div v-if="otherFilters !== undefined || $slots.actions" class="filter-actions">
      <slot name="actions" />
      <button v-if="otherFilters !== undefined" type="button" class="filter-reset"
        :disabled="!multiple" :aria-hidden="!multiple" @click="emit('reset'); focus()">
        <UiIcon name="filter-clear" /><span>清除筛选</span>
      </button>
    </div>
  </div>
</template>
