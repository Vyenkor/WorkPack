<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { urgencyLabels, urgencyLevels } from '../../../shared/model'
import type { LinearIssueResult, LinearIssueSelection } from '../../../shared/linear-issues'

const props = defineProps<{
  projectId: string
  previewId: string
  choices: Array<LinearIssueSelection & { identifier: string }>
  busy: boolean
  run: (action: () => Promise<void>) => Promise<void>
  refresh: () => Promise<void>
}>()
const emit = defineEmits<{ back: []; finish: []; saved: [] }>()
const form = ref<HTMLFormElement>()
const summary = ref<HTMLElement>()
const error = ref('')
const results = ref<LinearIssueResult[]>([])
const names = computed(() => new Map(props.choices.map(row => [row.externalId, row.values.name])))
const failures = computed(() => results.value.filter(row => row.status === 'failed'))
const created = computed(() => results.value.filter(row => row.status === 'created').length)
const invalid = computed(() => props.choices.find(({ values }) => !values.name.trim() ||
  values.name.trim().length > 100 || values.owner.trim().length > 100))

async function save() {
  if (props.busy || invalid.value) return
  error.value = ''
  const retry = new Set(failures.value.map(row => row.externalId))
  const rows = results.value.length ? props.choices.filter(row => retry.has(row.externalId)) : props.choices
  if (!rows.length) return
  await props.run(async () => {
    try {
      const updates = await window.workpack.importLinearIssues({
        projectId: props.projectId, previewId: props.previewId, retry: retry.size > 0,
        selections: rows.map(({ externalId, updatedAt, values }) => ({ externalId, updatedAt, values: { ...values } }))
      })
      const byId = new Map(updates.map(row => [row.externalId, row]))
      results.value = results.value.length ? results.value.map(row => byId.get(row.externalId) ?? row) : updates
      if (!failures.value.length) emit('saved')
      await props.refresh()
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '导入失败，请重试。'
    }
  })
  await nextTick()
  summary.value?.focus()
}

onMounted(() => form.value?.querySelector('input')?.focus())
</script>

<template>
  <form v-if="!results.length" ref="form" class="issue-review" @submit.prevent="save">
    <p>请核对 {{ choices.length }} 个事项。资料截止日会显示在日历中，事项日期留空。</p>
    <div class="review-list">
      <fieldset v-for="choice in choices" :key="choice.externalId" :disabled="busy">
        <legend>{{ choice.identifier }}</legend>
        <label>事项名称<input v-model="choice.values.name" type="text" maxlength="100" required></label>
        <label>经办人<input v-model="choice.values.owner" type="text" maxlength="100"></label>
        <label>资料截止日期<input v-model="choice.values.deadline" type="date" min="0001-01-01" max="9999-12-31"></label>
        <label>紧急程度
          <select v-model="choice.values.urgency">
            <option value="inherit">{{ urgencyLabels.inherit }}</option>
            <option v-for="level in urgencyLevels" :key="level" :value="level">{{ urgencyLabels[level] }}</option>
          </select>
        </label>
      </fieldset>
    </div>
    <p v-if="invalid" role="alert">请核对 {{ invalid.identifier }} 的事项名称和经办人，名称必填，每项最多 100 个字符。</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="issue-actions">
      <button type="button" class="button secondary" :disabled="busy" @click="$emit('back')"><span>返回选择</span></button>
      <button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy || !!invalid"><span :key="String(busy)" class="button-label">{{ busy ? '正在导入…' : '确认导入' }}</span></button>
    </div>
  </form>
  <div v-else class="issue-review">
    <p ref="summary" tabindex="-1" role="status">
      新增 {{ created }} 项，跳过 {{ results.length - created - failures.length }} 项，失败 {{ failures.length }} 项
    </p>
    <ul class="review-list">
      <li v-for="result in results" :key="result.externalId">
        <span>{{ result.identifier }}</span><strong>{{ names.get(result.externalId) ?? result.identifier }}</strong>
        <span :class="{ failed: result.status === 'failed' }">{{ result.status === 'created' ? '已导入' : result.message }}</span>
      </li>
    </ul>
    <p v-if="failures.length">点击「完成」将结束导入，失败项的修改不会保留。</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="issue-actions">
      <button v-if="failures.length" type="button" :class="{ 'is-busy': busy }" class="button secondary" :disabled="busy" @click="save"><span :key="String(busy)" class="button-label">{{ busy ? '正在重试…' : '重试失败项' }}</span></button>
      <button type="button" class="button primary" :disabled="busy" @click="$emit('finish')"><span>完成</span></button>
    </div>
  </div>
</template>

<style scoped>
.issue-review { display: grid; gap: var(--spacing-sm); min-width: 0; }
.issue-review p { margin: 0; color: var(--color-ink-muted); }
.review-list { max-height: 48vh; overflow-y: auto; padding: var(--spacing-xs); margin: 0; }
.review-list fieldset { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr) 150px 108px;
  border: 0; margin: 0; padding: var(--spacing-xs) 0 var(--spacing-md); min-width: 0; gap: var(--spacing-sm); }
.review-list legend { font-weight: 500; padding: 0; overflow-wrap: anywhere; }
.review-list label { display: grid; gap: var(--spacing-xs); min-width: 0; color: var(--color-ink-muted); }
.review-list input, .review-list select { min-width: 0; width: 100%; color: var(--color-ink); }
.review-list li { display: grid; grid-template-columns: 96px minmax(0, 1fr) minmax(0, 1fr); align-items: center;
  min-height: 40px; gap: var(--spacing-sm); color: var(--color-ink-muted); overflow-wrap: anywhere;
  border-bottom: 1px solid var(--color-hairline); }
.review-list strong { font-weight: 500; color: var(--color-ink); }
.review-list li span:last-child { text-align: right; }
.issue-review [role="alert"], .review-list .failed { color: var(--color-danger); }
.issue-actions { display: flex; justify-content: flex-end; gap: var(--spacing-sm); }
</style>
