<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { motionEnabled, reducedMotion, token } from '../motion'

const props = withDefaults(defineProps<{ value: number; mode?: 'count' | 'roll' }>(), { mode: 'count' })
const shown = ref(props.value)
const rolled = ref(false)
let frame = 0

watch([() => props.value, motionEnabled, reducedMotion], ([to, enabled, reduced], [previous]) => {
  cancelAnimationFrame(frame)
  rolled.value = enabled && !reduced && to !== previous && props.mode === 'roll'
  if (to === previous || !enabled || reduced || props.mode === 'roll') { shown.value = to; return }
  const from = shown.value, start = performance.now(), duration = token('--motion-duration-data')
  const tick = (now: number) => {
    const progress = duration ? Math.min(1, Math.max(0, now - start) / duration) : 1
    shown.value = Math.round(from + (to - from) * (1 - (1 - progress) ** 3))
    if (progress < 1) frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
})
onBeforeUnmount(() => cancelAnimationFrame(frame))
</script>

<template>
  <span :key="mode === 'roll' ? shown : undefined" class="motion-number" :class="{ 'is-rolled': rolled }">{{ shown }}</span>
</template>
