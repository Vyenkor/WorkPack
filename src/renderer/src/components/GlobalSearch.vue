<script setup lang="ts">
import { isImeKey } from '../keyboard'
import { inertOnLeave, motionEnabled } from '../motion'
import { computed, nextTick, ref, watch } from 'vue'
import { createGlobalSearchIndex, type GlobalSearchResult } from '../../../shared/global-search'
import type { Project, ProjectOutput } from '../../../shared/model'
import { searchTerms } from '../../../shared/search-text'
import SearchHighlight from './SearchHighlight.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ projects: Project[]; outputs: ProjectOutput[]; disabled?: boolean }>()
const emit = defineEmits<{ select: [result: GlobalSearchResult]; empty: []; missing: [] }>()
const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)
const query = ref('')
const open = ref(false)
const active = ref(0)
const composing = ref(false)
const batchSize = 40
const start = ref(0)
const end = ref(batchSize)
const searchIndex = computed(() => createGlobalSearchIndex(props.projects, props.outputs))
const results = computed(() => query.value.trim() ? searchIndex.value(query.value) : [])
const terms = computed(() => searchTerms(query.value))
const rows = computed(() => results.value.slice(start.value, end.value).map((result, offset) => ({
  result, index: start.value + offset
})))
const visible = computed(() => !props.disabled && open.value && Boolean(query.value.trim()))
const kindLabels = { project: '项目', event: '事项', item: '文件项', attachment: '附件', task: '待办', output: '产出版本' } as const

function focus() {
  input.value?.focus()
  input.value?.select()
  open.value = true
}
defineExpose({ focus })
function close() { open.value = false }
function outside(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) close()
}
function focusOut(event: FocusEvent) {
  if (!root.value?.contains(event.relatedTarget as Node | null)) close()
}
function choose(result: GlobalSearchResult) {
  close()
  emit('select', result)
}
function expandList() {
  const el = list.value
  if (!el) return
  if (start.value > 0 && el.scrollTop < 100) {
    const height = el.scrollHeight
    start.value = Math.max(0, start.value - batchSize)
    nextTick(() => { el.scrollTop += el.scrollHeight - height })
  } else if (end.value < results.value.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 100) {
    end.value += batchSize
  }
}
function move(index: number) {
  if (!results.value.length) return
  active.value = (index + results.value.length) % results.value.length
  if (active.value < start.value || active.value >= end.value) {
    start.value = Math.max(0, active.value - batchSize + 1)
    end.value = active.value + batchSize
  }
  nextTick(() => list.value?.querySelector<HTMLElement>(`#global-search-option-${active.value}`)?.scrollIntoView({ block: 'nearest', behavior: 'instant' }))
}
function keydown(event: KeyboardEvent) {
  if (composing.value || isImeKey(event)) return
  if (event.key === 'Escape' && visible.value) { event.preventDefault(); event.stopPropagation(); close(); return }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!query.value.trim()) return
    event.preventDefault()
    if (!open.value) { open.value = true; move(event.key === 'ArrowDown' ? 0 : results.value.length - 1) }
    else move(active.value + (event.key === 'ArrowDown' ? 1 : -1))
    return
  }
  if (event.key !== 'Enter') return
  event.preventDefault()
  if (!query.value.trim()) { close(); input.value?.blur(); emit('empty'); return }
  const result = results.value[visible.value ? active.value : 0]
  if (result) choose(result)
  else { close(); emit('missing') }
}
watch(query, () => { if (document.activeElement === input.value) open.value = true })
watch([query, open, () => visible.value ? results.value : undefined], ([text, shown, current], [priorText, wasOpen, previous]) => {
  if (!shown) return
  // A background file check can replace the outputs while the user is choosing
  // among identically named documents. Track the chosen record across status changes.
  if (wasOpen && text === priorText && previous && current) {
    const key = previous[active.value]?.key
    if (key && current[active.value]?.key === key) return
    const index = current.findIndex(result => result.key === key)
    if (index >= 0) { move(index); return }
  }
  active.value = 0
  start.value = 0
  end.value = batchSize
  if (list.value) list.value.scrollTop = 0
}, { flush: 'sync' })
watch(() => props.disabled, disabled => { if (disabled) close() })
watch(visible, (shown, _, onCleanup) => {
  if (!shown) return
  document.addEventListener('pointerdown', outside)
  onCleanup(() => document.removeEventListener('pointerdown', outside))
})
</script>

<template>
  <div ref="root" class="global-search-control" @focusout="focusOut">
    <label class="global-search">
      <UiIcon name="search" class="search-icon" />
      <input ref="input" v-model="query" type="search" role="combobox" :disabled="disabled" placeholder="搜索项目或任意内容" aria-label="搜索项目或任意内容"
        aria-autocomplete="list" aria-haspopup="listbox" :aria-controls="visible ? 'global-search-results' : undefined" :aria-expanded="visible"
        :aria-activedescendant="visible && results.length ? `global-search-option-${active}` : undefined"
        @click="open = true" @keydown="keydown" @compositionstart="composing = true"
        @compositionend="composing = false; open = true">
      <kbd>Ctrl K</kbd>
    </label>
    <Transition name="wp-popover" :css="motionEnabled" @before-leave="inertOnLeave">
      <div v-if="visible" class="search-results">
        <div class="search-results-heading" aria-live="polite">{{ results.length ? `找到 ${results.length} 条结果` : '没有匹配结果' }}</div>
        <div id="global-search-results" ref="list" role="listbox" aria-label="搜索结果" class="search-results-list" @scroll="expandList">
          <div v-for="{ result, index } in rows" :id="`global-search-option-${index}`" :key="result.key"
            role="option" :aria-posinset="index + 1" :aria-setsize="results.length" :aria-selected="index === active" class="search-result"
            @pointermove="($event.movementX || $event.movementY) && (active = index)" @mousedown.prevent @click="choose(result)">
            <div class="search-result-title"><span class="search-result-kind">{{ kindLabels[result.kind] }}</span><span v-if="result.project.archivedAt" class="tag neutral">已归档</span><strong><SearchHighlight :text="result.title" :terms="terms" /></strong></div>
            <div v-if="result.context" class="search-result-context"><SearchHighlight :text="result.context" :terms="terms" /></div>
            <div v-if="result.matchedText !== result.title" class="search-result-match">匹配{{ result.matchedField }} · <SearchHighlight :text="result.matchedText" :terms="terms" /></div>
          </div>
        </div>
        <p v-if="!results.length" class="search-results-empty">试试项目、事项、文件、待办或经办人。</p>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.global-search-control { position: relative; -webkit-app-region: no-drag; app-region: no-drag; }
.search-results { position: absolute; top: calc(100% + var(--spacing-xs)); right: 0; z-index: 45; width: min(460px, calc(100vw - 40px)); background: var(--color-surface); border: 1px solid var(--color-hairline-strong); border-radius: var(--radius-xl); box-shadow: var(--floating-shadow); overflow: hidden; }
.search-results-heading { padding: var(--spacing-xs) var(--spacing-sm); color: var(--color-ink-muted); font-size: var(--font-caption); }
.search-results-list { max-height: min(420px, calc(100vh - 130px)); overflow-y: auto; overflow-anchor: none; overscroll-behavior: contain; }
.search-result { padding: var(--spacing-xs) var(--spacing-sm); cursor: pointer; border-top: 1px solid var(--color-hairline); overflow-wrap: anywhere; }
.search-result[aria-selected="true"] { background: var(--color-primary-soft); }
.search-result-title { display: flex; gap: var(--spacing-xs); align-items: baseline; }
.search-result-title strong { font-weight: 500; }
.search-result-kind, .search-result-context, .search-result-match, .search-results-empty { font-size: var(--font-caption); color: var(--color-ink-muted); }
.search-result-kind { flex: none; }
.search-result-context, .search-result-match { margin-top: var(--spacing-xxs); }
.search-results-empty { margin: 0; padding: 0 var(--spacing-sm) var(--spacing-sm); }
</style>
