<script setup lang="ts" generic="T extends string">
import { isImeKey } from '../keyboard'
import { vSlideIndicator } from '../motion'

const props = defineProps<{ label: string; panel: string; tabs: readonly { id: T; label: string }[] }>()
const selected = defineModel<T>({ required: true })

function navigate(event: KeyboardEvent) {
  // Modified arrows belong to page history or the operating system.
  if (isImeKey(event) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const count = props.tabs.length
  const current = props.tabs.findIndex(tab => tab.id === selected.value)
  let index: number
  if (event.key === 'Home') index = 0
  else if (event.key === 'End') index = count - 1
  else if (event.key === 'ArrowLeft') index = (current + count - 1) % count
  else if (event.key === 'ArrowRight') index = (current + 1) % count
  else return
  event.preventDefault()
  selected.value = props.tabs[index].id
  const group = event.currentTarget as HTMLElement
  group.querySelectorAll('button')[index]?.focus()
}
</script>

<template>
  <div v-slide-indicator class="status-tabs view-tabs" role="tablist" :aria-label="label" @keydown="navigate">
    <button v-for="tab in tabs" :id="panel + '-' + tab.id" :key="tab.id" type="button" role="tab"
      :aria-controls="panel" :aria-selected="selected === tab.id" :tabindex="selected === tab.id ? 0 : -1"
      :class="{ active: selected === tab.id }" @click="selected = tab.id">{{ tab.label }}</button>
  </div>
</template>

<style scoped>
.view-tabs { height: var(--control-height); gap: var(--spacing-xs); margin-bottom: 0; border: 0; }
.view-tabs button { border-radius: var(--radius-md); padding-block: 0; white-space: nowrap; }
</style>
