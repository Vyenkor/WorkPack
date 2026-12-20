<script setup lang="ts">
import UiIcon from './UiIcon.vue'
defineProps<{ count: number }>()
</script>

<template>
  <span v-if="count" class="attachment-health"><UiIcon name="warning" />附件失效 {{ count }} 份</span>
</template>
