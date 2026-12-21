<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { versionTechnicalFields, type VersionTechnical } from '../version-technical'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ version: VersionTechnical }>()
const expanded = ref(false)
const fields = computed(() => versionTechnicalFields(props.version))
const feedback = ref('')
const copied = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
function toggle(event: Event) { expanded.value = (event.currentTarget as HTMLDetailsElement).open }
async function copy(value: string, label: string) {
  try {
    await window.workpack.copyPath(value)
    copied.value = label
    feedback.value = `${label}已复制`
  } catch {
    copied.value = ''
    feedback.value = '复制失败，请重试'
  }
  clearTimeout(timer)
  timer = setTimeout(() => { copied.value = ''; feedback.value = '' }, 1500)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <details class="version-technical" @toggle="toggle">
    <summary>技术信息</summary>
    <dl v-if="expanded">
      <div><dt>原文件名</dt><dd>{{ fields.name }}</dd></div>
      <div v-if="fields.storedName"><dt>保存文件名</dt><dd>{{ fields.storedName }}</dd></div>
      <div><dt>Git 提交 ID</dt><dd>
        <template v-if="fields.commit"><code>{{ fields.commit }}</code><button type="button" class="icon-button" aria-label="复制 Git 提交 ID" @click="copy(fields.commit, 'Git 提交 ID')"><UiIcon class="icon-swap" :key="String(copied === 'Git 提交 ID')" :name="copied === 'Git 提交 ID' ? 'check' : 'copy'" /></button></template>
        <span v-else>{{ fields.commitStatus }}</span>
      </dd></div>
      <div><dt>SHA-256</dt><dd>
        <template v-if="fields.digest"><code>{{ fields.digest }}</code><button type="button" class="icon-button" aria-label="复制 SHA-256" @click="copy(fields.digest, 'SHA-256')"><UiIcon class="icon-swap" :key="String(copied === 'SHA-256')" :name="copied === 'SHA-256' ? 'check' : 'copy'" /></button></template>
        <span v-else>{{ fields.digestStatus }}</span>
      </dd></div>
    </dl>
    <p v-if="feedback" role="status">{{ feedback }}</p>
  </details>
</template>

<style scoped>
.version-technical { min-width: 0; max-width: 100%; color: var(--color-ink-muted); font-size: var(--font-caption); }
summary { cursor: pointer; width: fit-content; min-height: 28px; display: list-item; align-content: center; }
dl { display: grid; gap: var(--spacing-xs); margin: var(--spacing-xs) 0; }
dl > div { display: grid; grid-template-columns: minmax(75px, 100px) minmax(0, 1fr); gap: var(--spacing-xs); }
dd { margin: 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: var(--spacing-xs); overflow-wrap: anywhere; }
code { min-width: 0; overflow-wrap: anywhere; word-break: break-all; }
p { margin: 0; }
</style>
