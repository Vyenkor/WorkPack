<script setup lang="ts">
import { formatTimestamp } from '../date-format'
import { computed, useTemplateRef } from 'vue'
import { useLinearSource, type SourceTools } from '../linear-source'
import LinearIssueCompare from './LinearIssueCompare.vue'
import { linearDateLabel } from '../../../shared/linear'
import { linearIssueFieldLabels as labels, type LinearIssueDetails, type LinearIssueField, type LinearIssueUpdate } from '../../../shared/linear-issues'
import { urgencyLabels, type BusinessEvent } from '../../../shared/model'

const props = defineProps<SourceTools & { event: BusinessEvent }>()
const { draft, opened, source, reading, previewButton, error, feedback, failure, preview, cancelReading, cancel, apply } =
  useLinearSource<LinearIssueDetails, LinearIssueUpdate>(props, {
    kind: '事项', record: () => props.event,
    load: id => window.workpack.linearIssueSource(id),
    read: id => window.workpack.previewLinearIssueUpdate(id),
    discard: ticket => window.workpack.discardLinearIssueUpdate(ticket)
  })

function confirm(follow: LinearIssueField[]) {
  return apply(async ({ ticket }) => {
    const result = await window.workpack.confirmLinearIssueUpdate({ ticket, follow })
    return `已同步来源。更新 ${result.updated.length} 项，保留本地 ${result.kept.length} 项。`
  })
}
const comparison = useTemplateRef<InstanceType<typeof LinearIssueCompare>>('comparison')
defineExpose({
  dirty: computed(() => comparison.value?.dirty ?? false),
  dirtyFields: computed(() => comparison.value?.dirtyFieldLabels ?? [])
})
</script>

<template>
  <details class="source-panel issue-source" @toggle="opened = ($event.target as HTMLDetailsElement).open">
    <summary>Linear 来源 · {{ event.linear?.identifier }}</summary>
    <LinearIssueCompare ref="comparison" v-if="draft" :draft="draft" :labels="labels" :busy="busy" @cancel="cancel" @apply="confirm" />
    <div v-else-if="source" class="linear-tools">
      <template v-if="reading">
        <span role="status" class="inline-loading">正在读取 Linear 事项…</span>
        <button type="button" class="link" @click="cancelReading">取消读取</button>
      </template>
      <button v-else ref="previewButton" type="button" class="button secondary small" :disabled="busy" @click="preview"><span>预览更新</span></button>
      <span v-if="feedback" role="status">{{ feedback }}</span>
    </div>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <dl v-if="source && !draft">
      <dt>工作空间</dt><dd>{{ source.workspace }}</dd>
      <dt>事项名称</dt><dd>{{ source.issue.title }}</dd>
      <dt>来源状态</dt><dd>{{ source.issue.state.name }}</dd>
      <dt>经办人</dt><dd>{{ source.issue.assignee?.displayName || '未设置' }}</dd>
      <dt>资料截止日期</dt><dd>{{ linearDateLabel(source.issue.dueDate, null) }}</dd>
      <dt>紧急程度</dt><dd>{{ urgencyLabels[source.issue.urgency] }}</dd>
      <dt>来源说明</dt><dd>{{ source.issue.description || '暂无说明' }}</dd>
      <dt>事项链接</dt><dd>{{ source.issue.url }}</dd>
      <dt>最近同步</dt><dd>{{ formatTimestamp(source.syncedAt) }}</dd>
      <template v-if="source.localFields.length">
        <dt>本地另填</dt><dd>{{ source.localFields.map(key => labels[key]).join('、') }}</dd>
      </template>
    </dl>
    <p v-else-if="error" role="alert">{{ error }}</p>
  </details>
</template>

<style scoped src="./linear-source.css"></style>
