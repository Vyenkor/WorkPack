<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { maxColumnWidth, type ColumnWidths } from '../column-widths'

const props = defineProps<{ layout: ColumnWidths; label: string; index: number }>()
const grip = ref<HTMLElement>()
const width = ref(0)
let observer: ResizeObserver
const drag = shallowRef<{ id: number; x: number; start: number[] }>()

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
  if (drag.value || !event.isPrimary || event.button !== 0) return
  const handle = grip.value!
  handle.focus({ preventScroll: true })
  handle.setPointerCapture(event.pointerId)
  drag.value = { id: event.pointerId, x: event.clientX, start: measure() }
  // The release may reach another element before the grip gets pointer capture.
  window.addEventListener('pointermove', move, true)
  window.addEventListener('pointerup', finish, true)
  window.addEventListener('pointercancel', cancelPointer, true)
  window.addEventListener('blur', cancel)
}
function move(event: PointerEvent) {
  if (drag.value?.id !== event.pointerId) return
  // If capture moved elsewhere and release happened outside the window, discard the preview on return.
  if (!(event.buttons & 1)) return cancel()
  const delta = Math.round(event.clientX - drag.value.x)
  props.layout.preview(delta ? resized(drag.value.start, delta) : undefined)
}
function finish(event: PointerEvent) {
  if (drag.value?.id !== event.pointerId) return
  const delta = Math.round(event.clientX - drag.value.x)
  if (delta) props.layout.save(resized(drag.value.start, delta))
  cancel()
}
function cancelPointer(event: PointerEvent) {
  if (drag.value?.id === event.pointerId) cancel()
}
function lostCapture(event: PointerEvent) {
  // A parent can claim capture mid-drag. The window still receives moves and release.
  if (!(event.buttons & 1)) cancelPointer(event)
}
function cancel() {
  if (!drag.value) return
  const id = drag.value.id
  drag.value = undefined
  props.layout.preview()
  window.removeEventListener('pointermove', move, true)
  window.removeEventListener('pointerup', finish, true)
  window.removeEventListener('pointercancel', cancelPointer, true)
  window.removeEventListener('blur', cancel)
  if (grip.value?.hasPointerCapture(id)) grip.value.releasePointerCapture(id)
}
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && drag.value) cancel()
  else if (!drag.value && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    const step = event.shiftKey ? 32 : 8
    props.layout.save(resized(measure(), event.key === 'ArrowRight' ? step : -step))
    void nextTick(() => grip.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  } else return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <span ref="grip" class="column-grip" :data-dragging="drag ? '' : undefined" role="separator" tabindex="0" aria-orientation="vertical"
    :aria-label="label + '列宽'" :aria-valuenow="width" :aria-valuemin="layout.minimums[index]" :aria-valuemax="maxColumnWidth"
    :aria-valuetext="width + ' 像素'" aria-description="拖动或按左右方向键调整列宽，按住 Shift 加大调整幅度"
    @pointerdown.prevent="begin" @lostpointercapture="lostCapture"
    @blur="cancel" @click.stop @keydown="keydown" />
</template>
