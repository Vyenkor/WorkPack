<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { Item } from '../../../shared/model'
import { calendarTaskRows, type CalendarTaskBatch } from '../calendar'

const props = defineProps<{ item: Item; query: string; batch?: CalendarTaskBatch; busy: boolean }>()
const emit = defineEmits<{
  change: [id: string, event: Event]
  expand: [batch: CalendarTaskBatch]
}>()
const list = ref<HTMLElement>()
const batchSize = 12
const limit = computed(() => props.batch?.limit ?? batchSize)
const hasFile = computed(() => props.item.attachments.some(file => file.exists))
const ordered = computed(() => {
  const tasks = calendarTaskRows(props.item, props.query)
  const recent = props.batch?.recent
  if (!recent) return tasks
  // A new task at the end of a long checklist should be visible beside the add button.
  const index = tasks.findIndex(task => task.id === recent)
  if (index < 1) return tasks
  const result = tasks.slice()
  result.splice(index, 1)
  result.splice(tasks[0].position === 0 ? 1 : 0, 0, tasks[index])
  return result
})
const visible = computed(() => ordered.value.slice(0, limit.value))
const remaining = computed(() => ordered.value.length - visible.value.length)
watch(() => props.item.tasks.length, (count, previous) => {
  if (count > previous && count > limit.value) {
    emit('expand', { limit: limit.value, recent: props.item.tasks.at(-1)?.id })
  }
})

async function more() {
  const first = limit.value
  emit('expand', { ...props.batch, limit: first + batchSize })
  await nextTick()
  list.value?.querySelectorAll<HTMLInputElement>('input')[first]?.focus()
}
</script>

<template>
  <div ref="list" class="calendar-checklist">
    <label v-for="task in visible" :key="task.id" class="document-task calendar-task-control" :data-flip-key="task.id"
      :title="task.position === 0 && !hasFile ? '请先添加文件' : undefined">
      <input type="checkbox" :aria-label="`${item.name} · ${task.name}`" :checked="task.done && (task.position !== 0 || hasFile)"
        :disabled="busy || (task.position === 0 && !hasFile)"
        :aria-description="task.position === 0 && !hasFile ? '请先添加文件' : undefined"
        @change="emit('change', task.id, $event)">
      <span>{{ task.name }}</span>
    </label>
    <button v-if="remaining" type="button" class="link" :disabled="busy" @click="more">显示更多待办（剩余 {{ remaining }} 项）</button>
  </div>
</template>

<style scoped>
.calendar-checklist { display: grid; min-width: 0; gap: var(--spacing-xxs); }
.calendar-task-control { min-width: 0; padding-inline: var(--spacing-xxs); border-radius: var(--radius-md); cursor: pointer; }
.calendar-task-control:has(input:disabled) { cursor: not-allowed; }
.calendar-task-control:hover:has(input:enabled) { background: var(--color-surface-hover); }
.calendar-task-control:has(input:checked) span { color: var(--color-ink-muted); }
.calendar-task-control input:focus-visible { outline-offset: 2px; }
.calendar-task-control span, .link { min-width: 0; overflow-wrap: anywhere; }
</style>
