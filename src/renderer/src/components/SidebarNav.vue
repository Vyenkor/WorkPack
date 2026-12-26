<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { defaultOrder, movePage, readOrder, sidebarLabels, type SidebarPage } from '../sidebar-order'
import { flipRows, pointerMotion, reducedMotion } from '../motion'
import ActionMenu from './ActionMenu.vue'
import MotionNumber from './MotionNumber.vue'
import NavIcon from './NavIcon.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{
  workspace: string
  current: SidebarPage
  counts: { pending: number; drafts: number }
  sweepClock: boolean
  inactive: boolean
}>()
const emit = defineEmits<{ navigate: [page: SidebarPage]; drafts: [] }>()
const nav = ref<HTMLElement | null>(null)
const menu = shallowRef<{ row: HTMLElement; index: number } | null>(null)
// App remounts this component when the workspace changes, including after initial load.
const key = 'workpack.sidebar.v1:' + props.workspace.toLowerCase()
function load() {
  try { return readOrder(localStorage.getItem(key)) } catch { return defaultOrder }
}
const order = shallowRef(load())
const custom = computed(() => order.value.some((page, index) => page !== defaultOrder[index]))
const notice = ref('')
const undoOrder = shallowRef<SidebarPage[] | null>(null)
const feedback = ref<HTMLElement | null>(null)
let timeout: number | undefined
function pause() { window.clearTimeout(timeout) }
function resume() {
  pause()
  if (!notice.value || (undoOrder.value && feedback.value?.matches(':hover, :focus-within'))) return
  timeout = window.setTimeout(() => { undoOrder.value = null; notice.value = '' }, 5000)
}
function apply(next: SidebarPage[], message: string, focus: SidebarPage, undo = false) {
  if (!props.workspace || next === order.value) return
  try {
    if (next.every((page, i) => page === defaultOrder[i])) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(next))
  } catch {
    notice.value = '侧栏顺序保存失败'
    undoOrder.value = null
    resume()
    return
  }
  undoOrder.value = undo ? null : order.value
  notice.value = message
  void flipRows(pointerMotion() ? nav.value : null, () => {
    order.value = next
  }, '--motion-duration-fast-2')
  void nextTick(() => {
    nav.value?.querySelector<HTMLElement>('[data-flip-key="' + focus + '"] .nav-page')?.focus({ preventScroll: true })
    resume()
  })
}
function move(from: number, to: number) {
  const page = order.value[from]
  apply(movePage(order.value, from, to), sidebarLabels[page] + '移至第 ' + (to + 1) + ' 位', page)
}
function reset() { apply(defaultOrder, '已恢复默认顺序', props.current) }
function undo(focus: SidebarPage) {
  if (undoOrder.value) apply(undoOrder.value, '已撤销排序', focus, true)
}
function keys(event: KeyboardEvent, index: number) {
  if (event.altKey && !event.ctrlKey && !event.metaKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault()
    move(index, index + (event.key === 'ArrowUp' ? -1 : 1))
  } else if (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'z' && undoOrder.value) {
    event.preventDefault()
    undo(order.value[index])
  } else if (event.shiftKey && event.key === 'F10') {
    event.preventDefault()
    openMenu(event, index)
  }
}
function openMenu(event: Event, index: number) {
  if (!press && props.workspace) menu.value = { row: event.currentTarget as HTMLElement, index }
}

// Capture on the pressed button so an ordinary click still activates that button.
type Press = { row: HTMLElement; id: number; from: number; y: number; pitch: number; bounds: DOMRect }
let press: Press | null = null
let suppressClick = false
let grip = false
const drag = shallowRef<{ from: number; to: number; offset: number; pitch: number } | null>(null)
function down(event: PointerEvent, from: number) {
  if (!event.isPrimary || event.button !== 0 || press) return
  suppressClick = false
  grip = Boolean((event.target as Element).closest('.nav-grip'))
  if (!props.workspace) return
  const row = event.currentTarget as HTMLElement
  const list = nav.value!
  const pitch = (list.children[1] as HTMLElement).offsetTop - (list.children[0] as HTMLElement).offsetTop
  press = { row, id: event.pointerId, from, y: event.clientY, pitch, bounds: list.closest('aside')!.getBoundingClientRect() }
  row.setPointerCapture(event.pointerId)
  window.addEventListener('keydown', duringPress, true)
  window.addEventListener('blur', cancel)
  window.addEventListener('resize', cancel)
}
function inside(event: PointerEvent, bounds: DOMRect) {
  return event.clientX >= bounds.left && event.clientX < bounds.right && event.clientY >= bounds.top && event.clientY < bounds.bottom
}
function over(event: PointerEvent) {
  if (!press || event.pointerId !== press.id) return
  const { from, pitch, y } = press
  const delta = event.clientY - y
  if (!drag.value && Math.abs(delta) < 5) return
  suppressClick = true
  const offset = Math.max(-from * pitch, Math.min((order.value.length - 1 - from) * pitch, delta))
  drag.value = { from, pitch, offset, to: inside(event, press.bounds) ? from + Math.round(offset / pitch) : from }
}
function offsetFor(index: number) {
  if (!drag.value) return
  const { from, to, pitch, offset } = drag.value
  if (index === from) return offset
  if (index > from && index <= to) return -pitch
  if (index < from && index >= to) return pitch
}
function release() {
  const active = press
  if (!active) return
  press = null
  drag.value = null
  window.removeEventListener('keydown', duringPress, true)
  window.removeEventListener('blur', cancel)
  window.removeEventListener('resize', cancel)
  if (active.row.hasPointerCapture(active.id)) active.row.releasePointerCapture(active.id)
}
function cancel() {
  if (!press) return
  suppressClick = true
  release()
}
function duringPress(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    cancel()
  } else if (drag.value) {
    event.preventDefault()
    event.stopPropagation()
  }
}
function up(event: PointerEvent) {
  if (!press || event.pointerId !== press.id) return
  over(event)
  if (!inside(event, press.bounds)) { cancel(); return }
  if (drag.value) move(drag.value.from, drag.value.to)
  else if (!inside(event, press.row.getBoundingClientRect())) suppressClick = true
  release()
}
function click(event: MouseEvent, index: number) {
  if (event.detail && suppressClick) return
  if (event.detail && grip) openMenu(event, index)
  else emit('navigate', order.value[index])
}
watch(() => props.inactive, inactive => {
  if (inactive) { cancel(); menu.value = null }
})
onBeforeUnmount(() => { pause(); cancel() })
</script>

<template>
  <nav ref="nav" class="nav" aria-label="主导航" :class="{ sorting: drag, sliding: drag && !reducedMotion && pointerMotion() }"
    @pointermove="over" @pointerup="up" @pointercancel="cancel" @lostpointercapture="cancel">
    <div v-for="(page, index) in order" :key="page" class="nav-row" :data-flip-key="page"
      :class="{ held: drag?.from === index }"
      :style="{ transform: drag ? 'translateY(' + (offsetFor(index) ?? 0) + 'px)' : undefined }">
      <button type="button" class="nav-page" :aria-label="sidebarLabels[page]"
        :aria-current="current === page ? 'page' : undefined" :aria-expanded="menu?.index === index || undefined"
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Shift+F10"
        :class="{ 'sweep-clock': page === 'pending' && sweepClock }"
        @pointerdown="down($event, index)" @click="click($event, index)" @contextmenu.prevent="openMenu($event, index)" @keydown="keys($event, index)">
        <NavIcon class="nav-icon" :name="page === 'templates' ? 'library' : page" />{{ sidebarLabels[page] }}
        <span class="nav-grip" aria-hidden="true" title="拖动排序，点击查看更多操作"></span>
        <span v-if="page === 'pending' && counts.pending" class="nav-count"><MotionNumber :value="counts.pending" mode="roll" /></span>
      </button>
      <button v-if="page === 'templates' && counts.drafts" type="button" class="nav-count draft-shortcut"
        :aria-label="'草稿箱，' + counts.drafts + ' 份草稿'" title="打开草稿箱" data-tip="打开草稿箱" @click="emit('drafts')">
        <MotionNumber :value="counts.drafts" mode="roll" />
      </button>
    </div>
    <span v-if="drag && drag.to !== drag.from" aria-hidden="true" class="nav-slot" :class="{ down: drag.to > drag.from }"
      :style="{ transform: 'translateY(' + drag.to * drag.pitch + 'px)' }"></span>
  </nav>
  <ActionMenu :anchor="menu?.row ?? null" label="侧栏排序" @close="menu = null">
    <template v-if="menu">
      <button type="button" :disabled="menu.index === 0" @click="move(menu.index, menu.index - 1)"><UiIcon name="arrow" class="up" />上移<kbd aria-hidden="true">Alt ↑</kbd></button>
      <button type="button" :disabled="menu.index === order.length - 1" @click="move(menu.index, menu.index + 1)"><UiIcon name="arrow" class="down" />下移<kbd aria-hidden="true">Alt ↓</kbd></button>
      <hr>
      <button type="button" :disabled="!custom" @click="reset"><UiIcon name="refresh" />恢复默认顺序</button>
    </template>
  </ActionMenu>
  <div ref="feedback" class="nav-feedback" :class="{ notifying: notice }" @mouseenter="pause" @mouseleave="resume" @focusin="pause" @focusout="resume">
    <span aria-live="polite" aria-atomic="true">{{ notice }}</span>
    <button v-if="undoOrder" type="button" @click="undo(current)">撤销</button>
    <button v-else-if="custom && !notice" type="button" @click="reset"><UiIcon name="refresh" />恢复默认顺序</button>
  </div>
</template>

<style scoped>
.nav { position: relative; user-select: none; }
.nav-row { display: flex; align-items: center; border-radius: var(--radius-md); min-width: 0; }
.nav-row:has([aria-current="page"] + .draft-shortcut) { background: var(--color-nav-selected); }
.nav-page { flex: 1; min-width: 0; touch-action: none; }
.nav .draft-shortcut {
  min-width: 28px;
  min-height: 28px;
  justify-content: flex-end;
  padding-inline: var(--spacing-xs);
  color: var(--color-primary);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.nav .draft-shortcut:is(:hover, :focus-visible) { background: var(--color-primary-soft); }
.nav-grip { display: grid; place-items: center; cursor: grab; margin-left: auto; width: 24px; height: 24px; opacity: 0; color: var(--color-ink-muted); border-radius: var(--radius-sm); transition: opacity var(--motion-duration-fast-2); }
.nav-grip::before { content: ''; width: 10px; height: 15px; background: radial-gradient(circle, currentColor 1.2px, transparent 1.4px) 0 0 / 5px 5px; }
.nav-grip:hover { background: var(--color-nav-selected); }
.nav-grip + .nav-count { margin-left: 0; }
.nav-page:is(:hover, :focus-visible, [aria-expanded]) .nav-grip, .held .nav-grip { opacity: 1; }
.nav.sliding .nav-row:not(.held) { transition: transform var(--motion-duration-moderate-1) var(--motion-ease-standard); }
.nav.sorting .nav-row:not(.held), .nav.sorting .draft-shortcut { pointer-events: none; }
.nav.sorting .nav-row.held { position: relative; z-index: 2; cursor: grabbing; background: var(--color-surface-raised); box-shadow: var(--workspace-card-shadow-hover); transition: none; }
.nav .held .nav-page { cursor: grabbing; background: transparent; }
.held .nav-grip { cursor: grabbing; }
.nav-slot { position: absolute; inset: var(--spacing-sm) 0 auto; height: var(--control-height); background: var(--color-primary-soft); outline: 1px dashed var(--color-focus-ring); outline-offset: -1px; border-radius: var(--radius-md); pointer-events: none; }
.nav-slot::before { content: ''; position: absolute; inset: -2px 0 auto; height: 2px; background: var(--color-primary); }
.nav-slot.down::before { inset: auto 0 -2px; }
.up { rotate: -90deg; }
svg.down { rotate: 90deg; }
kbd { margin-left: auto; color: var(--color-ink-muted); font: inherit; font-size: var(--font-caption); }
.nav-feedback { display: flex; align-items: center; justify-content: center; min-height: 36px; margin-top: var(--spacing-sm); padding-inline: var(--spacing-xs); color: var(--color-ink-muted); font-size: var(--font-caption); }
.nav-feedback button { display: flex; align-items: center; gap: var(--spacing-xxs); padding: var(--spacing-xxs); border-radius: var(--radius-sm); }
.nav-feedback button:hover { background: var(--color-surface-hover); }
.nav-feedback.notifying { justify-content: space-between; color: var(--color-surface-raised); background: var(--color-ink); box-shadow: var(--workspace-card-shadow); border-radius: var(--radius-md); }
.notifying button { color: var(--color-primary-soft); font-weight: 600; }
.notifying button:hover { background: var(--color-ink-secondary); }
</style>
