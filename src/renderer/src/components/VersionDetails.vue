<script setup lang="ts">
import { computed } from 'vue'
import type { OutputVersionDetails } from '../../../shared/model'

const props = defineProps<{ details: OutputVersionDetails }>()
const longNote = computed(() => props.details.note.length > 100 || props.details.note.split(/\r\n?|\n/).length > 3)
</script>

<template>
  <div class="version-details">
    <div v-if="details.operator">操作人 {{ details.operator }}</div>
    <details v-if="longNote">
      <summary>版本说明</summary>
      <div class="version-note">{{ details.note }}</div>
    </details>
    <div v-else-if="details.note" class="version-note">{{ details.note }}</div>
  </div>
</template>

<style scoped>
.version-details {
  min-width: 0;
  max-width: 100%;
  font-size: var(--font-caption);
  line-height: 1.5;
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
  white-space: normal;
}
.version-note { white-space: pre-wrap; }
summary { cursor: pointer; width: fit-content; }
</style>
