<script setup lang="ts">
import { urgencyText, type Urgency } from '../../../shared/model'

defineProps<{ level?: Urgency }>()
</script>

<template>
  <span v-if="level && level !== 'none'" class="tag project-urgency" :data-level="level"
    :title="'项目紧急程度：' + urgencyText(level)">
    <span class="urgency-prefix">项目紧急程度</span>{{ urgencyText(level) }}
  </span>
</template>

<style scoped>
.project-urgency { flex: none; color: var(--color-status-na); background: var(--color-status-na-soft); font-weight: 500; }
.project-urgency[data-level="high"] { color: var(--color-primary-hover); background: var(--color-primary-soft); }
.project-urgency[data-level="urgent"] { color: var(--color-danger); background: var(--color-danger-soft); }
.urgency-prefix { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
