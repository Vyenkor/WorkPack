<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { WorkspaceBackupProgress, WorkspaceBackupResult } from '../../../shared/model'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ busy: boolean; copied: string; run: (action: () => Promise<void>) => Promise<void> }>()
const emit = defineEmits<{ copy: [path: string]; switched: [message: string] }>()
const progress = ref<WorkspaceBackupProgress>()
const last = ref<WorkspaceBackupResult>()
const error = ref('')
const cancelling = ref(false)
const cancelled = ref(false)
const previous = ref<string | null>(null)
const restoring = ref(false)
const phases = computed(() => restoring.value
  ? { collect: '读取备份清单', copy: '校验并复制文件', history: '恢复版本历史', check: '核对恢复副本' }
  : { collect: '核对文件位置', copy: '复制文件', history: '备份版本库', check: '校验备份' })
const operation = computed(() => restoring.value ? '恢复' : '备份')
onMounted(async () => {
  try { previous.value = await window.workpack.previousWorkspace() }
  catch { error.value = '未能读取上一个工作空间的位置。' }
})
const message = computed(() => {
  if (cancelling.value) return '正在取消，等待当前文件处理完成'
  const current = progress.value
  if (!current) return cancelled.value ? `已取消${operation.value}` : ''
  return current.total && current.done < current.total ? `${phases.value[current.phase]} · 第 ${current.done + 1} 项，共 ${current.total} 项` : phases.value[current.phase]
})

async function transfer(restore: boolean) {
  if (props.busy) return
  restoring.value = restore
  error.value = ''
  cancelled.value = false
  await props.run(async () => {
    const unsubscribe = window.workpack.onWorkspaceBackupProgress(value => { progress.value = value })
    try {
      if (restore) {
        if (await window.workpack.restoreWorkspaceBackup()) emit('switched', '已恢复并切换到工作空间副本')
      } else {
        const result = await window.workpack.createWorkspaceBackup()
        if (result) last.value = result
      }
    } catch (reason) {
      if (cancelling.value && reason instanceof Error && reason.message === `已取消${operation.value}。`) cancelled.value = true
      else error.value = reason instanceof Error ? reason.message : '操作失败，请检查存放位置。'
    } finally {
      progress.value = undefined
      cancelling.value = false
      unsubscribe()
    }
  })
}

async function switchBack() {
  if (props.busy || !previous.value) return
  error.value = ''
  await props.run(async () => {
    try {
      if (await window.workpack.switchPreviousWorkspace()) emit('switched', '已切换到上一个工作空间')
    } catch (reason) { error.value = reason instanceof Error ? reason.message : '切换工作空间失败。' }
  })
}

async function cancel() {
  cancelling.value = true
  try { await window.workpack.cancelWorkspaceBackup() }
  catch { cancelling.value = false; error.value = '取消失败，请重试。' }
}
</script>

<template>
  <section class="news-card backup-panel" aria-label="工作空间备份">
    <div class="backup-actions">
      <h3>工作空间备份</h3>
      <button v-if="progress" type="button" class="button secondary" :disabled="cancelling" @click="cancel"><span>取消{{ operation }}</span></button>
      <div v-else class="backup-actions">
        <button type="button" class="button secondary" :disabled="busy" @click="transfer(true)"><span>从备份恢复</span></button>
        <button type="button" class="button secondary" :disabled="busy" @click="transfer(false)"><span>创建备份</span></button>
      </div>
    </div>
    <p>保存数据库、模板、已登记的项目文件、草稿和版本历史，含已移除记录。其他文件请另行备份。备份未加密，请选择可信位置。</p>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="error" class="backup-error" role="alert">{{ error }}</p>
    <div v-if="last && !progress && !error && !cancelled" class="backup-result">
      <strong role="status">已备份 {{ last.projects }} 个项目，共 {{ last.files }} 个文件</strong>
      <div class="path-field">
        <span :title="last.folder">{{ last.folder }}</span>
        <button type="button" class="icon-button" :disabled="busy" aria-label="复制备份路径" @click="$emit('copy', last.folder)">
          <UiIcon :key="String(copied === last.folder)" class="icon-swap" :name="copied === last.folder ? 'check' : 'copy'" />
        </button>
      </div>
    </div>
    <div v-if="previous && !progress" class="backup-previous">
      <div><h3>上一个工作空间</h3><p>{{ previous }}</p></div>
      <button type="button" class="button secondary" :disabled="busy" @click="switchBack"><span>切换回去</span></button>
    </div>
  </section>
</template>

<style scoped>
.backup-panel, .backup-result { display: grid; gap: var(--spacing-xs); min-width: 0; }
.backup-panel { padding: var(--spacing-sm) var(--spacing-md); }
.backup-actions { display: flex; justify-content: space-between; align-items: center; gap: var(--spacing-sm); }
.backup-actions h3, .backup-result strong { font: 600 var(--font-body-sm)/1.4 var(--font-family); color: var(--color-ink); margin: 0; }
.backup-panel p { color: var(--color-ink-muted); font-size: var(--font-body-sm); line-height: 1.5; margin: 0; }
.backup-previous { display: flex; align-items: center; justify-content: space-between; gap: var(--spacing-md); padding-top: var(--spacing-sm); }
.backup-previous p { overflow-wrap: anywhere; }
.backup-previous button { flex-shrink: 0; }
.backup-panel .backup-error { color: var(--color-danger); overflow-wrap: anywhere; white-space: pre-line; }
.backup-result .path-field { width: 100%; }
</style>
