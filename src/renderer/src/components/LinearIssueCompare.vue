<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { linearDateLabel } from '../../../shared/linear'
import {
  issueFields, linearIssueFields, suggestedIssueFields, type LinearIssueField,
  type LinearIssueFields, type LinearIssueUpdate
} from '../../../shared/linear-issues'
import { urgencyLabels } from '../../../shared/model'

const props = defineProps<{
  draft: LinearIssueUpdate
  labels: Record<LinearIssueField, string>
  busy: boolean
}>()
const emit = defineEmits<{ cancel: []; apply: [fields: LinearIssueField[]] }>()
const form = ref<HTMLFormElement>()
const follow = ref(suggestedIssueFields(props.draft))
const initialFollow = new Set(follow.value)
const dirtyFields = computed(() => issueFields.filter(key => follow.value.includes(key) !== initialFollow.has(key)))
const dirty = computed(() => dirtyFields.value.length > 0)
const dirtyFieldLabels = computed(() => dirtyFields.value.map(key => props.labels[key]))
defineExpose({ dirty, dirtyFieldLabels })
const incoming = computed(() => linearIssueFields(props.draft.next))

function format(fields: LinearIssueFields, key: LinearIssueField) {
  if (key === 'urgency') return urgencyLabels[fields.urgency]
  if (key === 'deadline') return linearDateLabel(fields.deadline, null)
  return fields[key] || '未设置'
}
onMounted(() => form.value?.focus())
</script>

<template>
  <form ref="form" class="linear-compare" tabindex="-1" aria-label="确认 Linear 事项更新"
    @submit.prevent="!busy && emit('apply', [...follow])">
    <p>勾选的字段跟随 Linear，其余字段保留本地值。业务日期、文件和待办保持原样。</p>
    <table>
      <thead><tr><th>字段</th><th>当前值</th><th>Linear</th><th>跟随 Linear</th></tr></thead>
      <tbody>
        <tr v-for="key in issueFields" :key="key">
          <th scope="row">{{ labels[key] }}</th>
          <td>{{ format(draft.previous.local, key) }}</td>
          <td>
            <template v-if="key === 'urgency' && draft.next.urgency === 'none'">
              未设置<small>跟随后继承项目</small>
            </template>
            <template v-else>{{ format(incoming, key) }}</template>
            <small v-if="draft.blocked[key]">{{ draft.blocked[key] }}</small>
            <small v-else-if="!incoming[key] && draft.previous.local[key]">跟随后清空</small>
          </td>
          <td><input v-model="follow" type="checkbox" :value="key" :disabled="busy || Boolean(draft.blocked[key])"
            :aria-label="labels[key] + '跟随 Linear'"></td>
        </tr>
      </tbody>
    </table>
    <p>{{ draft.next.identifier }} · 来源状态 · {{ draft.next.state.name }}</p>
    <details v-if="draft.next.description !== draft.previous.issue.description">
      <summary>来源说明有更新</summary>
      <p class="description">{{ draft.next.description || '说明已清空' }}</p>
    </details>
    <div class="inline-actions compare-actions">
      <button type="button" class="button secondary" :disabled="busy" @click="emit('cancel')"><span>取消</span></button>
      <button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy"><span :key="String(busy)" class="button-label">{{ busy ? '正在更新…' : '确认更新' }}</span></button>
    </div>
  </form>
</template>

<style scoped src="./linear-compare.css"></style>
