<script setup lang="ts">
import { computed } from 'vue'
import type { BusinessEvent } from '../../../shared/model'
import type { CalendarEventDateField, CalendarKindFilter } from '../calendar'
import EventDates from './EventDates.vue'
import ActionMenu from './ActionMenu.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{
  event: BusinessEvent
  today: string
  kind: CalendarKindFilter
  busy: boolean
}>()
const emit = defineEmits<{ reschedule: [field: CalendarEventDateField] }>()
const canChoose = computed(() => props.kind === 'all' && props.event.date && props.event.deadline)
const field = computed(() => props.kind === 'deadline' || !props.event.date ? 'deadline' : 'date')
</script>

<template>
  <div class="calendar-schedule-row">
    <EventDates :event="event" :today="today" />
    <div class="calendar-date-actions">
      <ActionMenu v-if="canChoose" :label="'改期：' + event.name" :disabled="busy">
        <template #trigger><UiIcon name="edit" /><span>改期</span></template>
        <button type="button" @click="emit('reschedule', 'date')"><span>调整事项日期</span></button>
        <button type="button" @click="emit('reschedule', 'deadline')"><span>调整资料截止日期</span></button>
      </ActionMenu>
      <button v-else type="button" class="reschedule" :disabled="busy"
        :aria-label="(field === 'deadline' ? '调整资料截止日期：' : '调整事项日期：') + event.name"
        @click="emit('reschedule', field)"><UiIcon name="edit" /><span>改期</span></button>
    </div>
  </div>
</template>

<style scoped>
.calendar-schedule-row { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--spacing-xxs); }
.schedule-dates, .reschedule, .calendar-date-actions :deep(.action-menu > button) {
  min-height: 28px; padding: var(--spacing-xxs) 0; font-size: var(--font-caption); line-height: 20px;
}
.schedule-dates { color: var(--color-ink-muted); }
.schedule-dates :deep(time) { font-size: var(--font-body-sm); font-weight: 500; color: var(--color-ink); }
.schedule-dates :deep(time.due) { color: var(--color-status-pending); }
.reschedule:hover, .calendar-date-actions :deep(.action-menu > button:hover) { background: var(--color-surface-hover); }
.calendar-date-actions { flex: none; }
.reschedule, .calendar-date-actions :deep(.action-menu > button) {
  display: inline-flex; align-items: center; gap: var(--spacing-xxs); border: 0; border-radius: var(--radius-sm); color: var(--color-primary); white-space: nowrap;
}
.calendar-date-actions svg { width: 14px; height: 14px; }
</style>
