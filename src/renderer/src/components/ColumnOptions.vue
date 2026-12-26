<script setup lang="ts">
import { isImeKey } from '../keyboard'
import { computed, ref } from 'vue'
import { normalizeSearchText } from '../../../shared/search-text'
import UiIcon from './UiIcon.vue'

const props = withDefaults(defineProps<{
  label: string
  options: readonly { value: string; label: string }[]
  value?: string
  counts?: () => Map<string, number>
  searchable?: boolean
}>(), { searchable: true })
const emit = defineEmits<{ select: [value: string] }>()
const search = ref('')
const list = ref<HTMLElement>()
const totals = computed(() => props.counts?.())
const choices = computed(() => {
  const query = normalizeSearchText(search.value).trim().split(/\s+/)
  return props.options.filter(option => query.every(term => normalizeSearchText(option.label).includes(term)))
})
function chooseFirst(event: KeyboardEvent) {
  if (isImeKey(event)) return
  event.preventDefault()
  list.value?.querySelector<HTMLButtonElement>('button')?.click()
}
</script>

<template>
  <input v-if="searchable && options.length > 6" class="column-query" type="search" v-model="search"
    :placeholder="'搜索' + label" :aria-label="'搜索' + label" @keydown.enter="chooseFirst">
  <div ref="list" class="column-options" role="group" :aria-label="label">
    <button v-for="option in choices" :key="option.value" type="button" :aria-pressed="value === option.value" @click="emit('select', option.value)">
      <UiIcon name="check" /><span class="column-name" :title="option.label">{{ option.label }}</span>
      <small v-if="totals" aria-hidden="true">{{ totals.get(option.value) ?? 0 }}</small>
    </button>
    <span class="column-empty" v-if="!choices.length">没有匹配项</span>
  </div>
</template>
