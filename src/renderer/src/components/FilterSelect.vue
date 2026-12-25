<script setup lang="ts" generic="T extends string">
import { ref } from 'vue'
import UiIcon from './UiIcon.vue'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ label: string; reset: T; disabled?: boolean }>()
const value = defineModel<T>({ required: true })
const select = ref<HTMLSelectElement>()
function clear() {
  value.value = props.reset
  select.value?.focus()
}
</script>

<template>
  <span class="filter-select">
    <select ref="select" v-model="value" v-bind="$attrs" :aria-label="label" :disabled="disabled"><slot /></select>
    <button type="button" class="filter-clear" :title="'清除' + label + '筛选'"
      :disabled="disabled || value === reset" @click="clear"><UiIcon name="close" /><span class="visually-hidden">清除{{ label }}筛选</span></button>
  </span>
</template>
