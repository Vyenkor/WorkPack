import { readonly, ref } from 'vue'

const enabled = ref(true)

function sync() { enabled.value = document.documentElement.dataset.motion !== 'off' }

// The preload may mark the root only after the app has mounted, so watch the attribute instead of reading it once.
export function watchMotionPreference() {
  sync()
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
}

export const motionEnabled = readonly(enabled)

export function inertOnLeave(element: Element) { (element as HTMLElement).inert = true }
