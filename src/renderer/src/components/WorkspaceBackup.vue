<script setup lang="ts">
import { computed, ref } from 'vue'
import type { WorkspaceBackupProgress, WorkspaceBackupResult } from '../../../shared/model'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ busy: boolean; copied: string; run: (action: () => Promise<void>) => Promise<void> }>()
defineEmits<{ copy: [path: string] }>()
const progress = ref<WorkspaceBackupProgress>()
const last = ref<WorkspaceBackupResult>()
const error = ref('')
const cancelling = ref(false)
const cancelled = ref(false)
const phases = { collect: '核对文件位置', copy: '复制文件', history: '备份版本库', check: '校验备份' } as const
const message = computed(() => {
  if (cancelling.value) return '正在取消，等待当前文件处理完成'
  const current = progress.value
  if (!current) return cancelled.value ? '已取消备份' : ''
  return current.total && current.done < current.total ? `${phases[current.phase]} · 第 ${current.done + 1} 项，共 ${current.total} 项` : phases[current.phase]
})

async function create() {
  if (props.busy) return
  error.value = ''
  cancelled.value = false
  await props.run(async () => {
    const unsubscribe = window.workpack.onWorkspaceBackupProgress(value => { progress.value = value })
    try {
      const result = await window.workpack.createWorkspaceBackup()
      if (result) last.value = result
    } catch (reason) {
      if (cancelling.value && reason instanceof Error && reason.message === '已取消备份。') cancelled.value = true
      else error.value = reason instanceof Error ? reason.message : '未能完成备份，请检查存放位置。'
    } finally {
      progress.value = undefined
      cancelling.value = false
      unsubscribe()
    }
  })
}

async function cancel() {
  cancelling.value = true
  try { await window.workpack.cancelWorkspaceBackup() }
  catch { cancelling.value = false; error.value = '取消备份失败，请重试。' }
}
</script>

<template>
  <section class="news-card backup-panel" aria-label="工作空间备份">
    <div class="backup-actions">
      <h3>工作空间备份</h3>
      <button v-if="progress" type="button" class="button secondary" :disabled="cancelling" @click="cancel">取消备份</button>
      <button v-else type="button" class="button secondary" :disabled="busy" @click="create">创建备份</button>
    </div>
    <p>保存数据库、模板、已登记的项目文件、草稿和版本历史，含已移除记录。其他文件请另行备份。备份未加密，请选择可信位置。</p>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="error" class="backup-error" role="alert">{{ error }}</p>
    <div v-if="last && !progress && !error && !cancelled" class="backup-result">
      <strong role="status">已备份 {{ last.projects }} 个项目，共 {{ last.files }} 个文件</strong>
      <div class="path-field">
        <span :title="last.folder">{{ last.folder }}</span>
        <button type="button" class="icon-button" :disabled="busy" aria-label="复制备份路径" @click="$emit('copy', last.folder)">
          <UiIcon class="icon-swap" :name="copied === last.folder ? 'check' : 'copy'" />
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.backup-panel, .backup-result { display: grid; gap: var(--spacing-xs); min-width: 0; }
.backup-panel { padding: 14px 16px; }
.backup-actions { display: flex; justify-content: space-between; align-items: center; gap: var(--spacing-sm); }
.backup-actions h3, .backup-result strong { font: 600 var(--font-body-sm)/1.4 var(--font-family); color: var(--color-ink); margin: 0; }
.backup-panel p { color: var(--color-ink-muted); font-size: var(--font-body-sm); line-height: 1.5; margin: 0; }
.backup-panel .backup-error { color: var(--color-danger); overflow-wrap: anywhere; white-space: pre-line; }
.backup-result .path-field { width: 100%; }
</style>
