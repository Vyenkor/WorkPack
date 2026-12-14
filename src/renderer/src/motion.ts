import { nextTick, readonly, ref, type ObjectDirective } from 'vue'

const enabled = ref(true)
const systemReduction = matchMedia('(prefers-reduced-motion: reduce)')
const reduced = ref(false)
export const reducedMotion = readonly(reduced)

export type MotionPreference = 'system' | 'reduce' | 'off'
const preferenceKey = 'workpack.motion'
const preference = ref<MotionPreference>(storedPreference())

function storedPreference(): MotionPreference {
  const value = localStorage.getItem(preferenceKey)
  return value === 'reduce' || value === 'off' ? value : 'system'
}

function applyPreference() {
  const root = document.documentElement
  if (root.dataset.motionLock !== undefined) return
  if (preference.value === 'system') delete root.dataset.motion
  else root.dataset.motion = preference.value
}

function sync() {
  const mode = document.documentElement.dataset.motion
  enabled.value = mode !== 'off'
  reduced.value = mode === 'reduce' || (!mode && systemReduction.matches)
}

// The preload may mark the root only after the app has mounted, so watch the attribute instead of reading it once.
export function watchMotionPreference() {
  applyPreference()
  sync()
  systemReduction.addEventListener('change', sync)
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
}

export const motionEnabled = readonly(enabled)
export const motionPreference = readonly(preference)

export function setMotionPreference(value: MotionPreference) {
  preference.value = value
  localStorage.setItem(preferenceKey, value)
  applyPreference()
}

/** A short sideways push that says "not now", e.g. closing a dialog while it is still saving. */
export function nudge(element: Element | null | undefined) {
  const shift = token('--motion-shift-sm')
  if (!enabled.value || !element || !shift) return
  element.animate({ transform: ['none', `translateX(${shift}px)`, `translateX(${-shift / 2}px)`, 'none'] }, { duration: token('--motion-duration-moderate-1'), easing: easeStandard, composite: 'add' })
}

export function inertOnLeave(element: Element) { (element as HTMLElement).inert = true }

let lastInput: 'pointer' | 'keyboard' = 'pointer'
const modifierKeys = new Set(['Shift', 'Control', 'Alt', 'Meta'])

export function trackInputModality() {
  const set = (value: 'pointer' | 'keyboard') => {
    lastInput = value
    document.documentElement.dataset.motionInput = value
  }
  set('pointer')
  // Listen on the root element so page-level shortcuts still see the modality first, without a document or window listener.
  const root = document.documentElement
  root.addEventListener('pointerdown', () => set('pointer'), true)
  root.addEventListener('keydown', event => { if (!modifierKeys.has(event.key)) set('keyboard') }, true)
}

/** Keyboard-driven changes switch instantly so repeated shortcuts never queue animations. */
export function pointerMotion() { return enabled.value && lastInput === 'pointer' }

const indicatorObservers = new WeakMap<HTMLElement, ResizeObserver>()

function placeIndicator(group: HTMLElement) {
  const active = group.querySelector<HTMLElement>(':scope > .active')
  group.style.setProperty('--indicator-x', `${active?.offsetLeft ?? 0}px`)
  group.style.setProperty('--indicator-scale', String(active?.offsetWidth ?? 0))
}

/** Draws one shared selection mark under a group's `.active` child so it can slide between options. */
export const vSlideIndicator: ObjectDirective<HTMLElement> = {
  mounted(group) {
    placeIndicator(group)
    group.dataset.indicator = ''
    requestAnimationFrame(() => { group.dataset.indicator = 'ready' })
    const observer = new ResizeObserver(() => placeIndicator(group))
    observer.observe(group)
    indicatorObservers.set(group, observer)
  },
  updated(group) { placeIndicator(group) },
  unmounted(group) { indicatorObservers.get(group)?.disconnect() }
}

export function token(name: string) { return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0 }
const easeEnter = 'cubic-bezier(0.23, 1, 0.32, 1)'
const easeStandard = 'cubic-bezier(0.2, 0, 0, 1)'

/** Fades the element in again whenever the bound key changes, e.g. a list after its tab or filter changed. */
export const vFadeOnChange: ObjectDirective<HTMLElement, unknown> = {
  updated(element, { value, oldValue }) {
    if (!pointerMotion() || Object.is(value, oldValue)) return
    element.animate({ opacity: [0, 1] }, { duration: token('--motion-duration-fast-2'), easing: easeEnter })
  }
}

/** Records where keyed rows sit, then after `update` slides each row from its old place to its new one. */
export async function flipRows<T>(container: HTMLElement | null, update: () => T | Promise<T>) {
  const rows = () => Array.from(container?.querySelectorAll<HTMLElement>('[data-flip-key]') ?? [])
  const before = new Map(enabled.value && !reduced.value ? rows().map(row => [row.dataset.flipKey, row.getBoundingClientRect()] as const) : [])
  const result = await update()
  await nextTick()
  if (!before.size || !enabled.value || reduced.value || !container?.isConnected) return result
  const duration = token('--motion-duration-flip')
  for (const row of rows()) {
    const previous = before.get(row.dataset.flipKey)
    if (!previous) { row.animate({ opacity: [0, 1] }, { duration, easing: easeEnter }); continue }
    const next = row.getBoundingClientRect()
    const dx = previous.left - next.left
    const dy = previous.top - next.top
    if (Math.hypot(dx, dy) > 0.5) row.animate({ transform: [`translate(${dx}px, ${dy}px)`, 'none'] }, { duration, easing: easeStandard })
  }
  return result
}

function scrollableAncestors(element: HTMLElement) {
  const ancestors: HTMLElement[] = []
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    if (/(auto|scroll|overlay)/.test(`${style.overflowX} ${style.overflowY}`)) ancestors.push(parent)
  }
  return ancestors
}

/** True when `scrollIntoView` on `row` would leave `keep` inside every scroller it shares with the row. */
function scrollKeepsVisible(row: HTMLElement, keep: HTMLElement) {
  if (keep === row || row.contains(keep)) return true
  for (const scroller of scrollableAncestors(row)) {
    if (!scroller.contains(keep)) continue
    const view = scroller.getBoundingClientRect()
    const rowBox = row.getBoundingClientRect()
    const keepBox = keep.getBoundingClientRect()
    const delta = rowBox.top < view.top ? rowBox.top - view.top : rowBox.bottom > view.bottom ? rowBox.bottom - view.bottom : 0
    if (keepBox.top - delta < view.top - 1 || keepBox.bottom - delta > view.bottom + 1) return false
  }
  return true
}

/** After `update`, scrolls to keyed rows that did not exist before and tints them `primary-soft` for 1.2s. */
export async function highlightAddedRows<T>(container: HTMLElement | null, update: () => Promise<T>, keep?: HTMLElement | null) {
  if (!container || !enabled.value) return update()
  // An item may appear in the drawer and in the pending list behind it.
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('[data-flip-key]'))
  const before = new Set(rows().map(row => row.dataset.flipKey))
  const result = await update()
  await nextTick()
  if (!container.isConnected) return result
  const added = rows().filter(row => !before.has(row.dataset.flipKey))
  if (!enabled.value || !added.length) return result
  // While the dialog is still open, focus is on Save. The button that opened it is what comes back next.
  const anchor = keep?.isConnected ? keep : document.activeElement
  if (!(anchor instanceof HTMLElement) || scrollKeepsVisible(added[0], anchor)) {
    added[0].scrollIntoView({ block: 'nearest', behavior: pointerMotion() && !reduced.value ? 'smooth' : 'auto' })
  }
  const tint = getComputedStyle(document.documentElement).getPropertyValue('--color-primary-soft')
  for (const row of added) {
    row.animate([
      { opacity: 0, backgroundColor: tint },
      { opacity: 1, backgroundColor: tint, offset: 0.15 },
      { backgroundColor: tint, offset: 0.5 },
      {}
    ], { duration: token('--motion-highlight'), easing: 'ease-out' })
  }
  return result
}

export type ViewMotion = 'fade' | 'sidebar'

/** Resolves once the new DOM is committed. The returned transition finishes after the snapshots crossfade. */
export async function withViewTransition(kind: ViewMotion, update: () => unknown): Promise<ViewTransition | null> {
  if (!pointerMotion() || !document.startViewTransition || reduced.value) { await update(); return null }
  const transition = document.startViewTransition({
    update: async () => { await update(); await nextTick() },
    types: [`wp-${kind}`]
  })
  await transition.updateCallbackDone
  return transition
}
