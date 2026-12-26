<script setup lang="ts">
import { isImeKey } from '../keyboard'
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import UiIcon from './UiIcon.vue'
import { inertOnLeave, motionEnabled } from '../motion'
const props = withDefaults(defineProps<{ label?: string; disabled?: boolean; openRequest?: object; anchor?: HTMLElement | null; column?: boolean; alignEnd?: boolean }>(), { label: '更多操作' })
const emit = defineEmits<{ close: [] }>()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const position = ref({ top: '0px', left: '0px' })
const opensUp = ref(false)
function close(restore = false) {
  if (!open.value) return
  open.value = false
  emit('close')
  if (restore) (props.anchor ?? trigger.value)?.focus({ preventScroll: true })
}
function toggle() { if (open.value) close(); else void show() }
watch(() => props.anchor, anchor => {
  if (anchor) void show()
  else close()
})
watch(() => props.openRequest, request => {
  if (!request) { close(); return }
  trigger.value?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  void show()
})
async function show() {
  open.value = true
  await nextTick()
  reposition()
  if (!open.value || !panel.value) return
  const selected = props.column ? panel.value.querySelector<HTMLButtonElement>('button[aria-pressed="true"]:not(:disabled)') : null
  const first = selected ?? panel.value.querySelector<HTMLButtonElement>('button:not(:disabled)')
  first?.focus({ preventScroll: true })
  if (props.column) first?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
}
function keys(event: KeyboardEvent) {
  if (isImeKey(event)) return
  if (!open.value && props.column && event.key === 'ArrowDown') { event.preventDefault(); void show(); return }
  if (!open.value) return
  if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); close(true); return }
  if (event.target instanceof HTMLInputElement && (event.target.type !== 'search' || event.key !== 'ArrowDown')) return
  const buttons = Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
  if (!buttons.length || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  event.preventDefault(); event.stopPropagation()
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
  buttons[next]?.focus()
}
function outside(event: Event) { if (!root.value?.contains(event.target as Node)) close() }
// focusout runs before the next control receives focus. activeElement may still
// be body here; relatedTarget identifies the actual destination reliably.
function focusOut(event: FocusEvent) {
  if (!root.value?.contains(event.relatedTarget as Node | null)) close()
}
function select(event: MouseEvent) {
  if (!(event.target as Element).closest('button') || (event.target as Element).closest('button')?.hasAttribute('disabled')) return
  close(true)
}
function reposition(event?: Event) {
  const anchor = props.anchor ?? trigger.value
  if (!open.value || !panel.value || !anchor) return
  if (event?.type === 'scroll' && panel.value.contains(event.target as Node)) return
  const box = anchor.getBoundingClientRect()
  const titlebarHeight = Number.parseFloat(getComputedStyle(anchor).getPropertyValue('--topbar-height')) || 0
  if (box.bottom <= titlebarHeight || box.top >= innerHeight) { close(panel.value.contains(document.activeElement)); return }
  const height = panel.value.offsetHeight
  const width = panel.value.offsetWidth
  const below = box.bottom + height + 14 <= innerHeight
  const top = below ? box.bottom + 6 : box.top - height - 6
  opensUp.value = !below
  position.value = {
    top: `${Math.max(titlebarHeight + 4, top)}px`,
    left: `${Math.max(8, Math.min(props.column && !props.alignEnd ? box.left : box.right - width, innerWidth - width - 8))}px`
  }
}
function listen(active: boolean) {
  const method = active ? 'addEventListener' : 'removeEventListener'
  document[method]('pointerdown', outside)
  window[method]('resize', reposition)
  document[method]('scroll', reposition, true)
}
// Lists can hold hundreds of closed menus; only the open one listens globally.
watch(open, listen)
// Editor detection can add actions after the menu has already opened.
watch(panel, (element, _, onCleanup) => {
  if (!element) return
  const observer = new ResizeObserver(() => reposition())
  observer.observe(element)
  onCleanup(() => observer.disconnect())
})
onBeforeUnmount(() => { if (open.value) listen(false) })
</script>
<template>
  <div ref="root" class="action-menu" @keydown="keys" @focusout="focusOut" @click.stop>
    <button v-if="anchor === undefined" ref="trigger" type="button" :class="column ? 'column-trigger' : $slots.trigger ? 'button secondary small' : 'icon-button menu-trigger'" :aria-label="label" :aria-expanded="open" :disabled="disabled" @click="toggle"><slot name="trigger"><UiIcon name="more" /></slot></button>
    <Transition name="wp-popover" :css="motionEnabled" @before-leave="inertOnLeave"><div v-if="open" ref="panel" class="action-menu-panel" :class="{ 'opens-up': opensUp }" :style="position" role="group" :aria-label="label" @click="select"><slot /></div></Transition>
  </div>
</template>
