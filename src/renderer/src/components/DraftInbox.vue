<script setup lang="ts">
import { computed, ref } from 'vue'
import type { EditSession, Project } from '../../../shared/model'
import { draftRows } from '../draft-inbox'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ projects: Project[]; sessions: EditSession[] }>()
const emit = defineEmits<{ locate: [session: EditSession, origin: HTMLElement] }>()
const search = ref('')
const rows = computed(() => draftRows(props.projects, props.sessions, search.value))
function locate(session: EditSession, event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) emit('locate', session, event.currentTarget)
}
function time(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}
</script>

<template>
  <section class="page-section draft-inbox">
    <div class="page-heading"><div class="title-with-count"><h1>草稿箱</h1><span>{{ rows.length }} 份</span></div></div>
    <div class="filter-bar">
      <label class="filter-search"><UiIcon name="search" /><input v-model="search" type="search" aria-label="搜索草稿" placeholder="搜索项目、事项、文件项或稿件"></label>
      <button v-if="search" type="button" class="link" @click="search = ''">清除搜索</button>
    </div>
    <div v-if="!rows.length" class="empty">
      <UiIcon name="edit" class="empty-icon" />
      <h3>{{ search.trim() ? '没有符合条件的草稿' : '暂无草稿' }}</h3>
      <button v-if="search.trim()" class="button secondary" @click="search = ''">清除搜索</button>
    </div>
    <div v-else class="draft-list">
      <article v-for="row in rows" :key="row.session.id" class="draft-row">
        <div class="draft-main">
          <div class="draft-title"><UiIcon name="file" /><strong>{{ row.session.fileName }}</strong><span class="tag" :class="row.badge.tone">{{ row.badge.label }}</span></div>
          <div class="draft-context"><span>项目 {{ row.project.name }}</span><span>事项 {{ row.event.name }}</span><span>文件项 {{ row.item.name }}</span></div>
          <time :datetime="row.session.updatedAt">更新于 {{ time(row.session.updatedAt) }}</time>
        </div>
        <button type="button" class="button secondary small" :aria-label="`定位事项中的草稿：${row.session.fileName}`" @click="locate(row.session, $event)">定位事项<UiIcon name="arrow" /></button>
      </article>
    </div>
  </section>
</template>

<style scoped>
.draft-list { display: grid; gap: 10px; }
.draft-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; border: 1px solid var(--border, #dbe1e8); border-radius: 12px; padding: 16px; background: var(--surface, transparent); }
.draft-main { min-width: 0; }
.draft-title, .draft-context { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; }
.draft-title strong, .draft-context span { overflow-wrap: anywhere; }
.draft-title svg { width: 19px; height: 19px; flex: none; }
.draft-context { margin: 8px 0 4px; font-size: 13px; }
time { font-size: 12px; opacity: .75; }
.draft-row > button { flex: none; }
@media (max-width: 1100px) {
  .draft-row { align-items: flex-start; flex-direction: column; }
}
</style>
