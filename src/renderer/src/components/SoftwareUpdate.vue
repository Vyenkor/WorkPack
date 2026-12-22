<script setup lang="ts">
import { computed } from 'vue'

import type { UpdateState, UpdatePreferences } from '../../../shared/software-update'

import UiIcon from './UiIcon.vue'

const props = defineProps<{ state: UpdateState; compact?: boolean; busy: boolean }>()
const emit = defineEmits<{ check: []; download: []; install: []; preferences: [value: UpdatePreferences] }>()

const preferenceItems: { key: keyof UpdatePreferences; label: string }[] = [
  { key: 'checkOnStartup', label: '启动时自动检查更新' },
  { key: 'autoDownload', label: '发现新版本后自动下载' },
  { key: 'installOnQuit', label: '退出时自动安装已下载的更新' },
  { key: 'allowPrerelease', label: '接收预发布版本' },
]

const phaseTag = computed(() => {
  switch (props.state.phase) {
    case 'checking': return { text: '检查中', tone: 'neutral' }
    case 'current': return { text: '已是最新', tone: 'green' }
    case 'available': return { text: props.state.nextVersion ? `v${props.state.nextVersion}` : '新版本', tone: 'accent' }
    case 'downloading': return { text: '下载中', tone: 'orange' }
    case 'ready': return { text: '已就绪', tone: 'green' }
    case 'installing': return { text: '安装中', tone: 'neutral' }
    case 'error': return { text: '失败', tone: 'danger' }
    case 'disabled': return { text: '已禁用', tone: 'neutral' }
    default: return null
  }
})

const visibleTag = computed(() => {
  const tag = phaseTag.value
  if (!tag) return null
  if (props.compact && ['available', 'downloading', 'ready'].includes(props.state.phase)) return null
  return tag
})

const statusText = computed(() => {
  if (props.state.message) return props.state.message
  const next = props.state.nextVersion ? `v${props.state.nextVersion}` : ''
  switch (props.state.phase) {
    case 'checking': return '正在检查更新…'
    case 'current': return '当前已是最新版本。'
    case 'available': return `发现新版本 ${next}。`
    case 'downloading': return `正在下载 ${next}…`
    case 'ready': return `${next || '更新'} 已下载。请选择「重启并更新」安装。`
    case 'installing': return '正在安装更新…'
    case 'error': return '更新失败，请稍后重试。'
    case 'disabled': return '当前环境不支持自动更新。'
    default: return ''
  }
})

const progressPercent = computed(() => Math.min(100, Math.max(0, Math.round(props.state.progress ?? 0))))

const showNotes = computed(() => Boolean(props.state.notes) && ['available', 'downloading', 'ready'].includes(props.state.phase))

const notesLong = computed(() => {
  const notes = props.state.notes ?? ''
  return notes.length > 120 || notes.split('\n').length > 3
})

const prereleaseLocked = computed(() => ['checking', 'downloading'].includes(props.state.phase))

const checkDisabled = computed(() => props.busy || ['checking', 'downloading', 'ready', 'installing', 'disabled'].includes(props.state.phase))

function preferenceDisabled(key: keyof UpdatePreferences) {
  return props.busy || props.state.phase === 'disabled' || (key === 'allowPrerelease' && prereleaseLocked.value)
}

function togglePreference(key: keyof UpdatePreferences, event: Event) {
  const input = event.target as HTMLInputElement
  const checked = input.checked
  input.checked = props.state.preferences[key]
  emit('preferences', { ...props.state.preferences, [key]: checked })
}
</script>

<template>
  <section class="update-panel" tabindex="-1" :class="{ compact }" :aria-label="compact ? '软件更新状态' : '软件更新'">
    <div v-if="!compact" class="news-section-head"><h3>软件更新</h3></div>
    <div class="news-card update-card">
      <div class="update-head">
        <div class="update-id">
          <template v-if="!compact">
            <strong>当前版本</strong>
            <span class="version-value">v{{ state.version }}</span>
          </template>
          <span v-if="visibleTag" class="tag" :class="visibleTag.tone">{{ visibleTag.text }}</span>
        </div>
        <div class="update-actions">
          <button v-if="!compact && state.phase !== 'error'" type="button" class="button secondary" :class="{ 'is-busy': state.phase === 'checking' }" :disabled="checkDisabled" @click="$emit('check')">
            <span :key="state.phase" class="button-label">{{ state.phase === 'checking' ? '检查中…' : '检查更新' }}</span>
          </button>
          <button v-if="state.phase === 'available'" type="button" class="button primary" :class="[compact && 'small']" :disabled="busy" @click="$emit('download')">
            <span>下载更新</span>
          </button>
          <button v-if="state.phase === 'error'" type="button" class="button secondary" :class="[compact && 'small']" :disabled="busy" @click="$emit('check')">
            <span>重试</span>
          </button>
          <button v-if="state.phase === 'ready' || state.phase === 'installing'" type="button" class="button primary" :class="[{ 'is-busy': state.phase === 'installing' }, compact && 'small']" :disabled="busy || state.phase === 'installing'" @click="$emit('install')">
            <span :key="state.phase" class="button-label">{{ state.phase === 'installing' ? '安装中…' : '重启并更新' }}</span>
          </button>
        </div>
      </div>
      <p v-if="statusText" class="update-status" :role="state.phase === 'error' ? 'alert' : 'status'">{{ statusText }}</p>
      <div v-if="state.phase === 'downloading'" class="update-progress">
        <span class="progress-track" role="progressbar" aria-label="下载进度" :aria-valuenow="progressPercent" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: `${progressPercent}%` }"></i></span>
        <strong>{{ progressPercent }}%</strong>
      </div>
      <details v-if="showNotes && notesLong" class="update-notes">
        <summary><span>更新说明</span><UiIcon name="chevron-down" class="notes-chevron" /></summary>
        <p>{{ state.notes }}</p>
      </details>
      <p v-else-if="showNotes" class="update-notes-text">{{ state.notes }}</p>
      <fieldset v-if="!compact" class="update-prefs">
        <legend>更新偏好</legend>
        <label v-for="item in preferenceItems" :key="item.key" class="pref-row">
          <input
            type="checkbox"
            :checked="state.preferences[item.key]"
            :disabled="preferenceDisabled(item.key)"
            :title="item.key === 'allowPrerelease' && prereleaseLocked ? '检查或下载期间暂不可切换预发布通道' : undefined"
            @change="togglePreference(item.key, $event)"
          >
          <span>{{ item.label }}</span>
        </label>
      </fieldset>
    </div>
  </section>
</template>

<style scoped>
.update-panel { display: grid; gap: var(--spacing-xs); min-width: 0; max-width: 100%; }
.update-card { display: grid; gap: var(--spacing-sm); min-width: 0; max-width: 100%; padding: var(--spacing-sm) var(--spacing-md); }
.update-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--spacing-xs) var(--spacing-sm); min-width: 0; }
.update-id { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-xs); min-width: 0; }
.update-id strong { font: 600 var(--font-body-sm)/1.4 var(--font-family); color: var(--color-ink); }
.version-value { font-size: var(--font-body-sm); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.tag.accent { color: var(--color-primary); background: var(--color-primary-soft); }
.update-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-xs); flex-shrink: 0; }
.update-status { font-size: var(--font-body-sm); color: var(--color-ink-secondary); overflow-wrap: anywhere; }
.update-status[role="alert"] { color: var(--color-danger); }
.update-progress { display: flex; align-items: center; gap: var(--spacing-sm); min-width: 0; }
.update-progress .progress-track { flex: 1; min-width: 40px; }
.update-progress strong { font-size: var(--font-body-sm); font-variant-numeric: tabular-nums; min-width: 38px; text-align: right; }
.update-notes, .update-notes-text { min-width: 0; font-size: var(--font-body-sm); color: var(--color-ink-secondary); overflow-wrap: anywhere; }
.update-notes summary { display: flex; align-items: center; gap: var(--spacing-xxs); width: fit-content; min-height: 28px; border-radius: var(--radius-sm); color: var(--color-primary); font-size: var(--font-body-sm); cursor: pointer; list-style: none; }
.update-notes summary::-webkit-details-marker { display: none; }
.update-notes summary:hover { text-decoration: underline; }
.notes-chevron { width: 14px; height: 14px; transition: transform var(--motion-duration-moderate-1) var(--motion-ease-standard); }
.update-notes[open] .notes-chevron { transform: rotate(180deg); }
.update-notes p { margin-top: var(--spacing-xs); white-space: pre-wrap; overflow-wrap: anywhere; }
.update-notes-text { white-space: pre-wrap; }
.update-prefs { display: grid; gap: var(--spacing-xs); min-width: 0; margin: 0; padding: var(--spacing-sm) 0 0; border: 0; border-top: 1px solid var(--color-hairline); }
.update-prefs legend { padding: 0; font: 600 var(--font-body-sm)/1.4 var(--font-family); color: var(--color-ink); }
.pref-row { display: flex; align-items: center; gap: var(--spacing-sm); min-height: 28px; font-size: var(--font-body-sm); cursor: pointer; }
.pref-row span { overflow-wrap: anywhere; }
.pref-row input { flex-shrink: 0; cursor: pointer; }
.pref-row input:disabled { cursor: not-allowed; }
.compact .update-card { gap: var(--spacing-xs); padding: var(--spacing-sm) var(--spacing-md); }
.compact .update-head { justify-content: flex-start; }
.compact .update-actions { margin-left: auto; }
</style>
