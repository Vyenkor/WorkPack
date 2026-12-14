<script setup lang="ts">
import { ref, watch } from 'vue'
import { motionEnabled } from '../motion'

const props = defineProps<{ done: boolean }>()
const drawing = ref(false)
watch(() => props.done, (done, wasDone) => { drawing.value = done && !wasDone && motionEnabled.value })
</script>

<template>
  <svg v-if="done" class="done-check" :class="{ 'is-drawing': drawing }" viewBox="0 0 12 12" aria-hidden="true"><path pathLength="1" d="M2.5 6.3 5 8.8 9.5 3.6" /></svg>
</template>
