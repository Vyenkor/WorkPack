<script setup lang="ts">
import { formatTimestamp } from '../date-format'
import { ref, watch } from 'vue'
import type { RetainedCopy } from '../../../shared/model'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ projectId: string; busy: boolean; run: (action: () => Promise<void>) => Promise<void> }>()
const emit = defineEmits<{ close: [] }>()
const copies = ref<RetainedCopy[] | null>(null)
const error = ref('')
const loading = ref(false)

function details(copy: RetainedCopy) {
  const subfolder = copy.relative.split('/').slice(1, -1).join(' › ')
  const size = copy.bytes < 1024 ? `${copy.bytes} 字节`
    : copy.bytes < 1024 * 1024 ? `${(copy.bytes / 1024).toFixed(1)} KB` : `${(copy.bytes / 1024 / 1024).toFixed(1)} MB`
  return [formatTimestamp(copy.modifiedAt), size, subfolder].filter(Boolean).join(' · ')
}

async function refresh() {
  if (loading.value || props.busy) return
  error.value = ''
  loading.value = true
  try {
    await props.run(async () => { copies.value = await window.workpack.listRetainedCopies(props.projectId) })
  } catch (reason) { error.value = reason instanceof Error ? reason.message : '读取保留稿件失败。' }
  finally { loading.value = false }
}

async function openFolder(relative: string) {
  if (props.busy) return
  error.value = ''
  try { await props.run(() => window.workpack.openRetainedCopyFolder({ projectId: props.projectId, relative })) }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '打开文件夹失败。' }
}

watch(() => props.busy, busy => {
  if (!busy && copies.value === null && !error.value) void refresh()
}, { immediate: true })
</script>

<template>
  <div class="modal-heading">
    <h2 id="modal-title">保留稿件</h2>
    <button class="modal-close" aria-label="关闭弹窗" @click="emit('close')"><UiIcon name="close" /></button>
  </div>
  <p v-if="error" role="alert" class="file-warning">{{ error }}</p>
  <p v-if="!copies?.length && (loading || (copies === null && !error))" role="status" class="inline-loading">正在读取稿件…</p>
  <ul v-else-if="copies?.length" class="retained-copy-list">
    <li v-for="copy in copies" :key="copy.relative">
      <UiIcon name="file" />
      <div><strong>{{ copy.name }}</strong><small>{{ details(copy) }}</small></div>
      <button type="button" class="button secondary small" :disabled="busy" @click="openFolder(copy.relative)"><span>打开所在文件夹</span></button>
    </li>
  </ul>
  <div v-else-if="copies && !error" class="empty"><UiIcon name="file" class="empty-icon" /><h3>暂无保留稿件</h3></div>
  <div class="retained-copy-actions">
    <button type="button" class="button secondary" :disabled="busy || loading" :aria-busy="loading" @click="refresh"><span>刷新</span></button>
    <button type="button" class="button secondary" @click="emit('close')"><span>关闭</span></button>
  </div>
</template>
