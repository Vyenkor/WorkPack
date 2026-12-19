<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  chosenProjectFields, linearDateLabel, linearProjectFields, projectFields, suggestedProjectFields,
  type LinearProjectField, type LinearProjectFields, type LinearProjectUpdate
} from '../../../shared/linear'
import { urgencyLabels } from '../../../shared/model'

const props = defineProps<{
  draft: LinearProjectUpdate
  labels: Record<LinearProjectField, string>
  busy: boolean
}>()
const emit = defineEmits<{ cancel: []; apply: [fields: LinearProjectField[]] }>()
const follow = ref(suggestedProjectFields(props.draft))
const form = ref<HTMLFormElement>()
const incoming = computed(() => linearProjectFields(props.draft.next.project, props.draft.next.customer))
const values = computed(() => chosenProjectFields(props.draft, follow.value))
const dateConflict = computed(() => values.value.plannedStart && values.value.targetDate &&
  values.value.plannedStart > values.value.targetDate)
function fieldLabel(fields: LinearProjectFields, key: LinearProjectField) {
  if (key === 'urgency') return urgencyLabels[fields.urgency]
  if (key === 'plannedStart' || key === 'targetDate') return linearDateLabel(fields[key], null)
  return fields[key] || '未设置'
}
function range(key: LinearProjectField) {
  const remote = props.draft.next.project
  if (key === 'plannedStart' && remote.startDateResolution) return linearDateLabel(remote.startDate, remote.startDateResolution)
  if (key === 'targetDate' && remote.targetDateResolution) return linearDateLabel(remote.targetDate, remote.targetDateResolution)
  return ''
}
onMounted(() => form.value?.focus())
</script>

<template>
  <form ref="form" class="linear-compare" tabindex="-1" aria-label="确认 Linear 项目更新"
    @submit.prevent="!busy && !dateConflict && emit('apply', [...follow])">
    <p>勾选的字段跟随 Linear，其余字段保留本地值。项目目录保持原样。</p>
    <table>
      <thead><tr><th>字段</th><th>当前值</th><th>Linear</th><th>跟随 Linear</th></tr></thead>
      <tbody>
        <tr v-for="key in projectFields" :key="key">
          <th scope="row">{{ labels[key] }}</th>
          <td>{{ fieldLabel(draft.previous.local, key) }}</td>
          <td>
            <span v-if="range(key)">{{ range(key) }}<small>跟随后本地日期留空</small></span>
            <span v-else-if="incoming[key] || !draft.blocked[key]">{{ fieldLabel(incoming, key) }}</span>
            <small v-if="draft.blocked[key]">{{ draft.blocked[key] }}</small>
          </td>
          <td><input v-model="follow" type="checkbox" :value="key" :disabled="busy || Boolean(draft.blocked[key])"
            :aria-label="labels[key] + '跟随 Linear'"></td>
        </tr>
      </tbody>
    </table>
    <p>来源状态 · {{ draft.next.project.status.name }}</p>
    <details v-if="draft.next.project.description !== draft.previous.project.description">
      <summary>来源说明有更新</summary>
      <p class="description">{{ draft.next.project.description || '说明已清空' }}</p>
    </details>
    <p v-if="dateConflict" role="alert">目标完成日期不能早于计划开始日期。请核对两个日期的选择。</p>
    <div class="inline-actions">
      <button type="submit" class="button primary" :disabled="busy || Boolean(dateConflict)">确认更新</button>
      <button type="button" class="button secondary" :disabled="busy" @click="emit('cancel')">取消</button>
    </div>
  </form>
</template>

<style scoped>
.linear-compare { display: grid; gap: var(--spacing-sm); outline: none; margin-top: var(--spacing-xs); }
.linear-compare table { border-collapse: collapse; width: 100%; table-layout: fixed; color: var(--color-ink); }
.linear-compare th, .linear-compare td { padding: var(--spacing-xs); text-align: left; overflow-wrap: anywhere; border-bottom: 1px solid var(--color-hairline); }
.linear-compare th { font-weight: 500; }
.linear-compare th:first-child { width: 100px; }
.linear-compare th:last-child, .linear-compare td:last-child { width: 112px; text-align: center; }
.linear-compare thead, .linear-compare small { color: var(--color-ink-muted); }
.linear-compare small { display: block; font-size: var(--font-caption); }
.linear-compare summary { cursor: pointer; }
.linear-compare p { margin: 0; }
.linear-compare .description { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.linear-compare [role="alert"] { color: var(--color-danger); }
</style>
