<script setup lang="ts">
import { formatTimestamp } from '../date-format'
import { computed, useTemplateRef } from 'vue'
import { useLinearSource, type SourceTools } from '../linear-source'
import LinearImportHistory from './LinearImportHistory.vue'
import LinearProjectCompare from './LinearProjectCompare.vue'
import { linearDateLabel, type LinearProjectDetails, type LinearProjectField, type LinearProjectUpdate } from '../../../shared/linear'
import { urgencyLabels, type Project } from '../../../shared/model'

const props = defineProps<SourceTools & { project: Project }>()
const { draft, opened, source, reading, previewButton, error, feedback, failure, preview, cancelReading, cancel, apply } =
  useLinearSource<LinearProjectDetails, LinearProjectUpdate>(props, {
    kind: '项目', record: () => props.project,
    load: id => window.workpack.linearProjectSource(id),
    read: id => window.workpack.previewLinearProjectUpdate(id),
    discard: ticket => window.workpack.discardLinearProjectUpdate(ticket)
  })

const labels: Record<LinearProjectField, string> = {
  name: '项目名称', owner: '负责人', customer: '客户', plannedStart: '计划开始', targetDate: '目标完成', urgency: '紧急程度'
}

function confirm(follow: LinearProjectField[], customerId?: string) {
  return apply(async ({ ticket, customerUnavailable }) => {
    const result = await window.workpack.confirmLinearProjectUpdate({ ticket, follow, customerId })
    let text = `已同步来源。更新 ${result.updated.length} 项，保留本地 ${result.kept.length} 项。`
    if (customerUnavailable && !customerId) text += '客户关联暂不可用，保留上次记录。'
    return text
  })
}
const comparison = useTemplateRef<InstanceType<typeof LinearProjectCompare>>('comparison')
defineExpose({
  dirty: computed(() => comparison.value?.dirty ?? false),
  dirtyFields: computed(() => comparison.value?.dirtyFieldLabels ?? [])
})
</script>

<template>
  <details class="source-panel linear-source" @toggle="opened = ($event.target as HTMLDetailsElement).open">
    <summary>Linear 来源</summary>
    <LinearProjectCompare ref="comparison" v-if="draft" :draft="draft" :labels="labels" :busy="busy" :run="run" @cancel="cancel" @apply="confirm" />
    <div v-else-if="source" class="linear-tools">
      <template v-if="reading">
        <span role="status" class="inline-loading">正在读取 Linear 项目…</span>
        <button type="button" class="link" @click="cancelReading">取消读取</button>
      </template>
      <button v-else ref="previewButton" type="button" class="button secondary small" :disabled="busy" @click="preview"><span>预览更新</span></button>
      <span v-if="feedback" role="status">{{ feedback }}</span>
    </div>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <dl v-if="source && !draft">
      <dt>工作空间</dt><dd>{{ source.workspace }}</dd>
      <dt>项目</dt><dd>{{ source.project.name }}</dd>
      <dt>来源状态</dt><dd>{{ source.project.status.name }}</dd>
      <dt>负责人</dt><dd>{{ source.project.lead?.displayName || '未设置' }}</dd>
      <dt>客户</dt><dd>{{ source.customer?.name || '未关联' }}</dd>
      <dt>紧急程度</dt><dd>{{ urgencyLabels[source.project.urgency] }}</dd>
      <dt>计划开始</dt><dd>{{ linearDateLabel(source.project.startDate, source.project.startDateResolution) }}</dd>
      <dt>目标完成</dt><dd>{{ linearDateLabel(source.project.targetDate, source.project.targetDateResolution) }}</dd>
      <dt>来源说明</dt><dd>{{ source.project.description || '暂无说明' }}</dd>
      <dt>项目链接</dt><dd>{{ source.project.url }}</dd>
      <dt>最近同步</dt><dd>{{ formatTimestamp(source.syncedAt) }}</dd>
      <template v-if="source.localFields.length">
        <dt>本地另填</dt><dd>{{ source.localFields.map(key => labels[key]).join('、') }}</dd>
      </template>
    </dl>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <LinearImportHistory v-if="opened && source && !draft" :project="project" />
  </details>
</template>

<style scoped src="./linear-source.css"></style>
