<script setup lang="ts">
import { computed } from 'vue'
import { eventOverdue, type BusinessEvent } from '../../../shared/model'
import { formatDate } from '../date-format'

const props = defineProps<{ event: BusinessEvent; today: string }>()
const sameDay = computed(() => props.event.date === props.event.deadline)
const overdue = computed(() => eventOverdue(props.event, props.today))
</script>

<template>
  <span v-if="event.date || event.deadline" class="schedule-dates">
    <span v-if="event.date && !sameDay">{{ event.deadline ? '事项' : '事项日期' }} <time :datetime="event.date">{{ formatDate(event.date, today) }}</time></span>
    <span v-if="event.deadline" :class="{ overdue }">{{ sameDay ? '事项及截止' : event.date ? '截止' : '资料截止' }} <time class="due" :datetime="event.deadline">{{ formatDate(event.deadline, today) }}</time><template v-if="overdue"> · 已逾期</template></span>
  </span>
</template>

<style scoped>
.schedule-dates { display: inline-flex; flex-wrap: wrap; column-gap: var(--spacing-xs); min-width: 0; }
.schedule-dates > span { white-space: nowrap; }
</style>
