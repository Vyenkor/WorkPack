<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { maxColumnWidth, type ColumnWidths } from '../column-widths'

const props = defineProps<{ layout: ColumnWidths; label: string; index: number }>()
const grip = ref<HTMLElement>()
const width = ref(0)
let observer: ResizeObserver
let drag: { id: number; x: number; start: number[]; previous: number[] } | undefined

onMounted(() => {
  const cell = grip.value!.parentElement!
  observer = new ResizeObserver(() => { width.value = cell.offsetWidth })
  observer.observe(cell)
})
onBeforeUnmount(() => { observer.disconnect(); cancel() })

function measure() {
  if (props.layout.widths.length) return props.layout.widths
  const row = grip.value!.parentElement!.parentElement!
  return Array.from(row.children, cell => cell.getBoundingClientRect().width)
}
function resized(start: number[], delta: number) {
  const next = start.slice()
  const i = props.index
  next[i] = Math.max(props.layout.minimums[i], Math.min(maxColumnWidth, start[i] + delta))
  return next
}
function begin(event: PointerEvent) {
  if (drag || !event.isPrimary || event.button !== 0) return
  const handle = grip.value!
  handle.focus({ preventScroll: true })
  handle.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, x: event.clientX, start: measure(), previous: props.layout.widths }
  window.addEventListener('blur', cancel)
}
function move(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  const delta = Math.round(event.clientX - drag.x)
  props.layout.widths = delta ? resized(drag.start, delta) : drag.previous
}
function finish(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  move(event)
  if (props.layout.widths !== drag.previous) props.layout.save(props.layout.widths)
  release()
}
function release() {
  const id = drag?.id
  drag = undefined
  window.removeEventListener('blur', cancel)
  if (id !== undefined && grip.value?.hasPointerCapture(id)) grip.value.releasePointerCapture(id)
}
function cancel() {
  if (!drag) return
  props.layout.widths = drag.previous
  release()
}
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && drag) cancel()
  else if (!drag && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    const step = event.shiftKey ? 32 : 8
    props.layout.save(resized(measure(), event.key === 'ArrowRight' ? step : -step))
    void nextTick(() => grip.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  } else return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <span ref="grip" class="column-grip" role="separator" tabindex="0" aria-orientation="vertical"
    :aria-label="label + '列宽'" :aria-valuenow="width" :aria-valuemin="layout.minimums[index]" :aria-valuemax="maxColumnWidth"
    :aria-valuetext="width + ' 像素'" aria-description="拖动或按左右方向键调整列宽，按住 Shift 加大调整幅度"
    @pointerdown.prevent="begin" @pointermove="move" @pointerup="finish"
    @pointercancel="cancel" @lostpointercapture="cancel" @click.stop @keydown="keydown" />
</template>
