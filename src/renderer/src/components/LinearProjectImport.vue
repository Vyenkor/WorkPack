<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { normalizeSearchText } from '../../../shared/search-text'
import { urgencyLabels, urgencyLevels, type Project, type RemovedRecord } from '../../../shared/model'
import { linearDateLabel, linearProjectFields, type LinearCustomer, type LinearProject } from '../../../shared/linear'

const props = defineProps<{
  removed: RemovedRecord[]
  project: LinearProject
  projects: Project[]
  workspaceId: string
  customers: LinearCustomer[]
  customersIncomplete: boolean
  busy: boolean
  openLocal: (id: string) => Promise<void>
  run: (action: () => Promise<void>) => Promise<void>
}>()
const emit = defineEmits<{ cancel: []; dirty: [value: boolean] }>()
const initial = linearProjectFields(props.project, null)
const fields = reactive({ ...initial })
const action = ref<'create' | 'link'>('create')
const localId = ref('')
const customerId = ref('')
const error = ref('')
const mode = ref<HTMLSelectElement>()
const candidates = computed(() => props.projects.filter(project => !project.linear))
const local = computed(() => candidates.value.find(row => row.id === localId.value))
const removedDuplicate = computed(() => action.value === 'create' && props.removed.some(row =>
  normalizeSearchText(row.name) === normalizeSearchText(fields.name.trim())))
const duplicate = computed(() => {
  if (action.value !== 'create') return false
  const name = normalizeSearchText(fields.name.trim())
  return props.projects.some(row => normalizeSearchText(row.name) === name)
})
const missing = computed(() => action.value === 'link' ? !local.value :
  !fields.name.trim() || !fields.owner.trim() || !fields.customer.trim() || duplicate.value || removedDuplicate.value)
const changed = computed(() => Boolean(localId.value || customerId.value || JSON.stringify(fields) !== JSON.stringify(initial)))
watch(changed, value => emit('dirty', value))
onMounted(() => mode.value?.focus())

function selectCustomer() {
  const customer = props.customers.find(row => row.id === customerId.value)
  fields.customer = customer?.name ?? ''
}

async function save() {
  if (missing.value || props.busy) return
  error.value = ''
  const source = {
    workspaceId: props.workspaceId, externalId: props.project.id,
    updatedAt: props.project.updatedAt, customerId: customerId.value || null
  }
  await props.run(async () => {
    try {
      const id = await window.workpack.importLinearProject(action.value === 'link'
        ? { ...source, action: 'link', localId: localId.value }
        : { ...source, action: 'create', values: { ...fields } })
      emit('dirty', false)
      await props.openLocal(id)
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : '项目未导入，请重试。'
    }
  })
}
</script>

<template>
  <form class="news-card linear-import" aria-label="导入 Linear 项目" @submit.prevent="save">
    <fieldset class="form-grid" :disabled="busy">
      <legend>{{ project.name }}</legend>
      <label :class="{ 'full-width': !customers.length }">导入方式
        <select ref="mode" v-model="action">
          <option value="create">新建本地项目</option>
          <option v-if="candidates.length" value="link">关联已有项目</option>
        </select>
      </label>
      <label v-if="customers.length">关联客户（可选）
        <select v-model="customerId" @change="selectCustomer">
          <option value="">不关联来源客户</option>
          <option v-for="item in customers" :key="item.id" :value="item.id">{{ item.name }} · {{ item.id.slice(-8) }}</option>
        </select>
      </label>
      <p v-if="customersIncomplete" class="full-width form-help">部分客户尚未读取。可返回预览继续读取。</p>
      <template v-if="action === 'create'">
        <label class="full-width">项目名称<input v-model="fields.name" required maxlength="100"></label>
        <p v-if="removedDuplicate" class="full-width" role="alert">同名项目在「已移除」中。请先恢复该项目再关联，或更换名称。</p>
        <p v-else-if="duplicate" class="full-width" role="alert">本地已有同名项目，请更改名称或关联已有项目。</p>
        <label>本地客户<input v-model="fields.customer" required maxlength="100"></label>
        <label>负责人<input v-model="fields.owner" required maxlength="100"></label>
        <label>计划开始日期
          <input v-model="fields.plannedStart" type="date" :max="fields.targetDate || undefined">
          <span v-if="project.startDateResolution" class="form-help">来源为{{ linearDateLabel(project.startDate, project.startDateResolution) }}</span>
        </label>
        <label>目标完成日期
          <input v-model="fields.targetDate" type="date" :min="fields.plannedStart || undefined">
          <span v-if="project.targetDateResolution" class="form-help">来源为{{ linearDateLabel(project.targetDate, project.targetDateResolution) }}</span>
        </label>
        <label>紧急程度<select v-model="fields.urgency">
          <option v-for="value in urgencyLevels" :key="value" :value="value">{{ urgencyLabels[value] }}</option>
        </select></label>
      </template>
      <template v-else>
        <label class="full-width">本地项目
          <select v-model="localId" required>
            <option value="" disabled>选择要关联的项目</option>
            <option v-for="item in candidates" :key="item.id" :value="item.id">{{ item.name }} · {{ item.customer }} · {{ item.owner }}</option>
          </select>
        </label>
        <p class="full-width form-help">仅保存来源信息，本地字段、目录和文件保持原样。</p>
        <p v-if="local" class="full-width selected-path">{{ local.folder }}</p>
      </template>
      <p v-if="error" class="full-width" role="alert">{{ error }}</p>
      <div class="full-width linear-actions">
        <button type="button" class="button secondary" @click="emit('cancel')"><span>取消</span></button>
        <button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy || missing"><span :key="String(busy)" class="button-label">{{ busy ? '正在关联…' : action === 'create' ? '创建并关联' : '确认关联' }}</span></button>
      </div>
    </fieldset>
  </form>
</template>

<style scoped>
.linear-import { padding: var(--spacing-sm) var(--spacing-md); }
.linear-import .form-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-sm) var(--spacing-md); }
.linear-actions { display: flex; justify-content: flex-end; gap: var(--spacing-sm); }
.linear-import legend { font-weight: 600; overflow-wrap: anywhere; }
.linear-import p { margin: 0; overflow-wrap: anywhere; }
.linear-import [role="alert"] { color: var(--color-danger); }
</style>
