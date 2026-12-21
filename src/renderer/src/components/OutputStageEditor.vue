<script setup lang="ts">
import OutputStageOptions from './OutputStageOptions.vue'
import { outputStageText, type OutputStage, type OutputStageChange } from '../../../shared/model'
import { formatOutputUpdatedAt } from '../output-library'
import UiIcon from './UiIcon.vue'

defineProps<{ name: string; version: number; changes: OutputStageChange[]; busy: boolean; dirty: boolean }>()
const emit = defineEmits<{ save: []; close: [] }>()
const stages = defineModel<OutputStage[]>({ required: true })
</script>

<template>
  <div class="modal-heading">
    <h2 id="modal-title">版本阶段</h2>
    <button type="button" class="modal-close" aria-label="关闭弹窗" @click="emit('close')"><UiIcon name="close" /></button>
  </div>
  <form class="form-grid" @submit.prevent="emit('save')">
    <p class="stage-file full-width"><strong>V{{ version }}</strong> {{ name }}</p>
    <OutputStageOptions v-model="stages" :busy="busy" legend="勾选已完成的阶段，留空表示待处理" />
    <details v-if="changes.length" class="stage-history full-width">
      <summary>修改记录（{{ changes.length }}）</summary>
      <ol>
        <li v-for="change in changes" :key="change.revision">
          <time :datetime="change.changedAt">{{ formatOutputUpdatedAt(change.changedAt) }}</time>
          <span>{{ outputStageText(change.stages) }}</span>
        </li>
      </ol>
    </details>
    <div class="modal-actions">
      <button type="button" class="button secondary" :disabled="busy" @click="emit('close')"><span>取消</span></button>
      <button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy || !dirty"><span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : '保存' }}</span></button>
    </div>
  </form>
</template>

<style scoped>
.stage-file { overflow-wrap: anywhere; }
.stage-file strong { margin-right: var(--spacing-xs); }
.stage-history summary { cursor: pointer; font-size: var(--font-body-sm); }
.stage-history ol { list-style: none; max-height: 160px; overflow-y: auto; padding: 0; margin: var(--spacing-xs) 0 0; }
.stage-history li { display: flex; gap: var(--spacing-md); padding: var(--spacing-xs) 0; border-top: 1px solid var(--color-hairline); font-size: var(--font-body-sm); }
.stage-history time { font-variant-numeric: tabular-nums; color: var(--color-ink-muted); white-space: nowrap; }
</style>
