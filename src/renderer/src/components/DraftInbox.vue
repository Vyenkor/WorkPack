<script setup lang="ts">
import { projectFilterOptions } from '../project-filter-options'
import { computed, nextTick, ref, watch } from 'vue'
import { isSupportedDocumentName, type EditSession, type Project } from '../../../shared/model'
import { canSaveDraftDirectly, draftRows, hasCompetingDraft } from '../draft-inbox'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ projects: Project[]; sessions: EditSession[]; busy: boolean; save: (id: string) => Promise<boolean> }>()
const emit = defineEmits<{
  locate: [session: EditSession, origin: HTMLElement]
  action: [action: 'reopen' | 'folder' | 'refresh', sessionId: string, origin: HTMLElement]
}>()
const search = ref('')
const projectId = ref('')
const inbox = ref<HTMLElement | null>(null)
const saving = ref(false)
const projectOptions = computed(() => projectFilterOptions(props.projects))
watch(() => props.projects, projects => {
  if (projectId.value && !projects.some(project => project.id === projectId.value)) projectId.value = ''
}, { immediate: true })
const rows = computed(() => draftRows(props.projects, props.sessions, search.value, projectId.value))
async function saveDraft(id: string, event: MouseEvent) {
  if (props.busy || saving.value) return
  const index = rows.value.findIndex(row => row.session.id === id)
  const neighbors = [...rows.value.slice(index + 1), ...rows.value.slice(0, index).reverse()].map(row => row.session.id)
  const origin = event.currentTarget as HTMLElement
  saving.value = true
  let saved = false
  try { saved = await props.save(id) } finally { saving.value = false }
  await nextTick()
  if (!inbox.value?.isConnected || (document.activeElement !== document.body && document.activeElement !== origin)) return
  if (!saved && origin.isConnected) { origin.focus({ preventScroll: true }); return }
  const next = neighbors.find(key => rows.value.some(row => row.session.id === key))
  const target = next ? inbox.value.querySelector<HTMLElement>(`[data-draft-id="${CSS.escape(next)}"] [data-draft-focus]`) : null
  ;(target ?? inbox.value.querySelector<HTMLElement>('[aria-label="搜索草稿"]'))?.focus()
}
function locate(session: EditSession, event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) emit('locate', session, event.currentTarget)
}
function action(kind: 'reopen' | 'folder' | 'refresh', sessionId: string, event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) emit('action', kind, sessionId, event.currentTarget)
}
function time(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}
</script>

<template>
  <section ref="inbox" class="page-section draft-inbox">
    <div class="page-heading"><div class="title-with-count"><h1>草稿箱</h1><span>{{ rows.length }} 份</span></div></div>
    <div class="filter-bar">
      <label class="filter-search"><UiIcon name="search" /><input v-model="search" type="search" aria-label="搜索草稿" placeholder="搜索项目、事项、文件项或稿件"></label>
      <select v-model="projectId" aria-label="草稿项目"><option value="">全部项目</option><option v-for="project in projectOptions" :key="project.id" :value="project.id">{{ project.label }}</option></select>
      <button v-if="search" type="button" class="link" @click="search = ''">清除搜索</button>
    </div>
    <div v-if="!rows.length" class="empty">
      <UiIcon name="edit" class="empty-icon" />
      <h3>{{ search.trim() || projectId ? '没有符合条件的草稿' : '暂无草稿' }}</h3>
    </div>
    <div v-else class="draft-list">
      <article v-for="row in rows" :key="row.session.id" class="draft-row" :data-draft-id="row.session.id"
        :aria-label="`${row.project.name} · ${row.event.name} · ${row.item.name} · ${row.session.fileName}`">
        <div class="draft-main">
          <div class="draft-title"><UiIcon name="file" /><strong>{{ row.session.fileName }}</strong><span class="tag" :class="row.badge.tone"><i v-if="row.badge.live" class="editing-dot" aria-hidden="true"></i>{{ row.badge.label }}</span></div>
          <span v-if="hasCompetingDraft(row.session, sessions)" class="tag orange">同一目标有多份草稿</span>
          <div class="draft-context"><span>{{ row.project.name }}</span><span>{{ row.event.name }}</span><span>{{ row.item.name }}</span></div>
          <time :datetime="row.session.updatedAt">更新于 {{ time(row.session.updatedAt) }}</time>
        </div>
        <div class="draft-actions">
          <button v-if="canSaveDraftDirectly(row.session, sessions)" type="button" class="button primary small" data-draft-focus
            :disabled="busy || saving" @click="saveDraft(row.session.id, $event)">保存到项目</button>
          <button type="button" class="button secondary small"
            :disabled="busy || !row.session.fileExists || !isSupportedDocumentName(row.session.fileName)"
            @click="action('reopen', row.session.id, $event)">继续编辑</button>
          <button type="button" class="button secondary small" :disabled="busy"
            @click="action('folder', row.session.id, $event)">打开草稿文件夹</button>
          <button type="button" class="button secondary small" :disabled="busy"
            @click="action('refresh', row.session.id, $event)">刷新状态</button>
          <button type="button" class="button secondary small" data-draft-focus :disabled="busy" :aria-label="`定位事项中的草稿：${row.session.fileName}`" @click="locate(row.session, $event)">定位事项</button>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.filter-bar select { height: var(--control-height); width: clamp(116px, 16vw, 220px); max-width: 100%; text-overflow: ellipsis; }
.draft-list { display: grid; }
.draft-row { display: flex; align-items: center; justify-content: space-between; gap: var(--spacing-md); padding: var(--spacing-sm) 0; border-bottom: 1px solid var(--color-hairline); }
.draft-main { min-width: 0; flex: 1; }
.draft-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--spacing-xs); }
.draft-title, .draft-context { display: flex; align-items: center; flex-wrap: wrap; gap: var(--spacing-xs); font-size: var(--font-body-sm); }
.draft-title strong, .draft-context span { overflow-wrap: anywhere; }
.draft-title strong { font-weight: 500; }
.draft-title svg { width: 16px; height: 16px; flex: none; }
.draft-context { margin: var(--spacing-xs) 0 var(--spacing-xxs); color: var(--color-ink-secondary); }
.draft-context span + span::before { content: '·'; margin-right: var(--spacing-xs); color: var(--color-ink-muted); }
time { font-size: var(--font-caption); color: var(--color-ink-muted); font-variant-numeric: tabular-nums; }
@media (max-width: 1100px) {
  .draft-row { align-items: flex-start; flex-direction: column; gap: var(--spacing-xs); }
  .draft-actions { justify-content: flex-start; }
}
</style>
