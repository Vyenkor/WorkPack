<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  chosenProjectFields, linearDateLabel, linearProjectFields, projectFields, suggestedProjectFields,
  type LinearCustomer, type LinearProjectField, type LinearProjectFields, type LinearProjectUpdate
} from '../../../shared/linear'
import { urgencyLabels } from '../../../shared/model'

const props = defineProps<{
  draft: LinearProjectUpdate
  labels: Record<LinearProjectField, string>
  busy: boolean
  run: (action: () => Promise<void>) => Promise<void>
}>()
const emit = defineEmits<{ cancel: []; apply: [fields: LinearProjectField[], customerId?: string] }>()
const follow = ref(suggestedProjectFields(props.draft))
const form = ref<HTMLFormElement>()
const choices = ref<LinearCustomer[]>([])
const customerId = ref('')
const initialFollow = new Set(follow.value)
const dirtyFields = computed(() => {
  const fields = projectFields.filter(key => follow.value.includes(key) !== initialFollow.has(key))
  if (customerId.value && !fields.includes('customer')) fields.push('customer')
  return fields
})
const dirty = computed(() => dirtyFields.value.length > 0)
const dirtyFieldLabels = computed(() => dirtyFields.value.map(key => props.labels[key]))
defineExpose({ dirty, dirtyFieldLabels })
const selectedCustomer = computed(() => choices.value.find(row => row.id === customerId.value))
const current = computed(() => {
  const customer = selectedCustomer.value
  if (!customer) return props.draft
  const blocked = { ...props.draft.blocked }
  if (customer.name.length > 100) blocked.customer = '客户名称超过 100 个字符'
  else delete blocked.customer
  return { ...props.draft, next: { ...props.draft.next, customer }, blocked, customerUnavailable: false }
})
const incoming = computed(() => linearProjectFields(current.value.next.project, current.value.next.customer))
const values = computed(() => chosenProjectFields(current.value, follow.value))
const customersRead = ref(false)
const reading = ref(false)
const failed = ref('')
const after = ref<string | null>(null)
const select = ref<HTMLSelectElement>()
const firstPage = ref<HTMLButtonElement>()
const cursors = new Set<string>()
async function loadCustomers() {
  if (props.busy || reading.value) return
  reading.value = true
  failed.value = ''
  await props.run(async () => {
    try {
      const page = await window.workpack.linearUpdateCustomers({ ticket: props.draft.ticket, after: after.value })
      if (page.next && cursors.has(page.next)) throw new Error('客户列表发生变化，请重新预览。')
      if (page.next) cursors.add(page.next)
      const byId = new Map(choices.value.map(row => [row.id, row]))
      for (const row of page.items) byId.set(row.id, row)
      choices.value = [...byId.values()]
      after.value = page.next
      customersRead.value = true
    } catch (error) {
      failed.value = error instanceof Error ? error.message : '客户读取失败，请重试。'
    } finally { reading.value = false }
  })
  if (failed.value) firstPage.value?.focus()
  else select.value?.focus()
}
function pickCustomer() {
  const checked = follow.value.filter(field => field !== 'customer') as LinearProjectField[]
  if (selectedCustomer.value ? !current.value.blocked.customer : suggestedProjectFields(props.draft).includes('customer')) {
    checked.push('customer')
  }
  follow.value = checked
}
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
    @submit.prevent="!busy && !dateConflict && emit('apply', [...follow], selectedCustomer?.id)">
    <p>勾选的字段跟随 Linear，其余字段保留本地值。项目目录保持原样。</p>
    <table>
      <thead><tr><th>字段</th><th>当前值</th><th>Linear</th><th>跟随 Linear</th></tr></thead>
      <tbody>
        <tr v-for="key in projectFields" :key="key">
          <th scope="row">{{ labels[key] }}</th>
          <td>{{ fieldLabel(draft.previous.local, key) }}</td>
          <td>
            <span v-if="range(key)">{{ range(key) }}<small>跟随后本地日期留空</small></span>
            <span v-else-if="(key !== 'customer' || !selectedCustomer) && (incoming[key] || !current.blocked[key])">{{ fieldLabel(incoming, key) }}</span>
            <small v-if="current.blocked[key]">{{ current.blocked[key] }}</small>
            <template v-if="key === 'customer'">
              <select v-if="choices.length" ref="select" v-model="customerId" aria-label="选择关联客户" :disabled="busy" @change="pickCustomer">
                <option value="">保持原关联</option>
                <option v-for="row in choices" :key="row.id" :value="row.id">{{ row.name }} · {{ row.id.slice(-8) }}</option>
              </select>
              <small v-if="selectedCustomer">确认后关联此客户</small>
              <span v-if="reading" role="status" class="inline-loading">正在读取客户…</span>
              <button v-else-if="!customersRead || after" ref="firstPage" type="button" class="link" :disabled="busy" @click="loadCustomers">
                {{ failed ? '重试读取客户' : after ? '加载更多客户' : '选择关联客户' }}
              </button>
              <small v-else-if="!choices.length">没有可选的关联客户</small>
              <small v-if="failed" role="alert">{{ failed }}</small>
            </template>
          </td>
          <td><input v-model="follow" type="checkbox" :value="key" :disabled="busy || Boolean(current.blocked[key])"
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
    <div class="inline-actions compare-actions">
      <button type="button" class="button secondary" :disabled="busy" @click="emit('cancel')"><span>取消</span></button>
      <button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy || Boolean(dateConflict)"><span :key="String(busy)" class="button-label">{{ busy ? '正在更新…' : '确认更新' }}</span></button>
    </div>
  </form>
</template>

<style scoped src="./linear-compare.css"></style>
