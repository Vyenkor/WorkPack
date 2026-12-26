<script setup lang="ts">
import { computed } from 'vue'
import type { BusinessEvent, Project, ProjectOutput } from '../../../shared/model'
import { customerHistoryTable, customerMaterialTable, customerProjectTable, type CustomerTable } from '../customer-filters'
import { customerHistory, customerMaterials, customerOutputs, customerTabs, type Customer, type CustomerMaterial, type CustomerView } from '../customers'
import { formatTimestamp } from '../date-format'
import type { Activity } from '../project-activity'
import { projectFilterOptions } from '../project-filter-options'
import { createProjectSummaryReader } from '../project-list'
import AttachmentHealth from './AttachmentHealth.vue'
import CustomerSheet from './CustomerSheet.vue'
import MotionNumber from './MotionNumber.vue'
import UiIcon from './UiIcon.vue'
import ViewTabs from './ViewTabs.vue'

const props = defineProps<{ customer: Customer; outputs: ProjectOutput[]; busy: boolean }>()
const emit = defineEmits<{
  edit: []; remove: []; create: []
  project: [project: Project]
  locate: [project: Project, event: BusinessEvent, target?: string]
}>()
const state = defineModel<CustomerView>({ required: true })
const tab = computed({
  get: () => state.value.tab,
  set: value => { state.value = { ...state.value, tab: value } }
})
const placeholders = { projects: '搜索项目、负责人或联系方式', materials: '搜索文件、项目或事项', history: '搜索历史记录' }
const emptyLabels = { projects: '暂无项目', materials: '暂无资料', history: '暂无历史记录' }
const units = { projects: '个项目', materials: '项资料', history: '条记录' }
const summary = createProjectSummaryReader()
const longNote = computed(() => props.customer.note.length > 100 || props.customer.note.split('\n').length > 3)
const labels = computed(() => new Map(projectFilterOptions(props.customer.projects).map(({ id, label }) => [id, label])))
const outputs = computed(() => customerOutputs(props.customer, props.outputs))
const projects = computed(() => customerProjectTable(props.customer.projects, labels.value, summary))
const materials = computed(() => customerMaterialTable(customerMaterials(props.customer, outputs.value), labels.value))
const history = computed(() => customerHistoryTable(customerHistory(props.customer, outputs.value), labels.value))
const table = computed<CustomerTable<Project | CustomerMaterial | Activity>>(() =>
  ({ projects, materials, history })[tab.value].value)
</script>

<template>
  <section class="page-section customer-detail">
    <div class="detail-heading">
      <div class="page-heading detail-title-row">
        <h1 tabindex="-1">{{ customer.name }}</h1>
        <div class="heading-actions">
          <button v-if="!customer.projects.length" type="button" class="icon-button danger" :disabled="busy"
            title="删除客户" data-tip="删除客户" aria-label="删除客户" @click="emit('remove')"><UiIcon name="trash" /></button>
          <button type="button" class="icon-button" :disabled="busy" title="编辑客户" data-tip="编辑客户" aria-label="编辑客户"
            @click="emit('edit')"><UiIcon name="edit" /></button>
          <button type="button" class="button primary" :disabled="busy" @click="emit('create')"><UiIcon name="plus" /><span>新建项目</span></button>
        </div>
      </div>
      <div v-if="customer.contact" class="customer-cell customer-contact">
        <UiIcon name="person" /><span class="column-name" :title="customer.contact">{{ customer.contact }}</span>
      </div>
      <details v-if="longNote" class="customer-notes">
        <summary>客户备注</summary>
        <p class="project-note">{{ customer.note }}</p>
      </details>
      <p v-else-if="customer.note" class="project-note">{{ customer.note }}</p>
    </div>
    <CustomerSheet v-model="state[tab]" :table="table" :tab="tab" :label="placeholders[tab]" :empty="emptyLabels[tab]" :unit="units[tab]">
      <template #tabs><ViewTabs v-model="tab" label="客户资料视图" panel="customer-results" :tabs="customerTabs" /></template>
      <template #default="{ row }">
        <button v-if="'events' in row" type="button" class="customer-row" :data-customer-row="'project:' + row.id" @click="emit('project', row)">
          <span class="customer-cell"><UiIcon name="cube" class="project-mark" /><strong>{{ labels.get(row.id) }}</strong>
            <span v-if="row.archivedAt" class="tag neutral">已归档</span>
          </span>
          <span>{{ row.owner || '—' }}</span>
          <span class="column-name" :title="row.contact">{{ row.contact || '—' }}</span>
          <span>{{ row.events.length }}</span>
          <span v-if="summary(row).total" class="project-progress">
            <span class="progress-track"><i :style="{ width: summary(row).percent + '%' }"></i></span>
            <strong><MotionNumber :value="summary(row).percent" />%</strong>
            <AttachmentHealth :count="summary(row).missingAttachments" />
          </span>
          <span v-else>—</span>
          <UiIcon name="forward" />
        </button>
        <button v-else-if="'item' in row" type="button" class="customer-row" :data-customer-row="row.target"
          @click="emit('locate', row.project, row.event, row.target)">
          <span class="customer-cell">
            <UiIcon :name="row.warning ? 'warning' : 'file'" :class="row.warning ? 'customer-warning' : 'project-mark'" />
            <span class="customer-file"><strong>{{ row.name }}</strong>
              <small v-if="row.fileName && row.fileName !== row.name">{{ row.fileName }}</small>
              <small v-if="row.warning" class="customer-warning">{{ row.warning }}</small>
            </span>
          </span>
          <span class="customer-cell">
            <span v-if="row.project.archivedAt" class="customer-archive" title="已归档" data-tip="已归档" role="img" aria-label="已归档"><UiIcon name="archive" /></span>
            {{ labels.get(row.project.id) }}
          </span><span>{{ row.event.name }}</span>
          <span class="customer-versions">
            <template v-if="row.version">V{{ row.version }}<span v-if="row.final" class="tag green">最终版{{ row.version === row.final ? '' : ' V' + row.final }}</span></template>
            <span v-else>—</span>
          </span>
          <UiIcon name="forward" />
        </button>
        <button v-else type="button" class="customer-row" :data-customer-row="'history:' + row.id"
          @click="row.event ? emit('locate', row.project, row.event, row.target) : emit('project', row.project)">
          <span class="customer-cell"><UiIcon :name="row.icon" class="project-mark" />
            <span class="customer-file"><strong>{{ row.title }}</strong>
              <small v-if="row.event && row.icon !== 'event'">{{ row.event.name }}</small>
            </span>
          </span>
          <span class="customer-cell">
            <span v-if="row.project.archivedAt" class="customer-archive" title="已归档" data-tip="已归档" role="img" aria-label="已归档"><UiIcon name="archive" /></span>
            {{ labels.get(row.project.id) }}
          </span>
          <time :datetime="new Date(row.at).toISOString()">{{ formatTimestamp(row.at) }}</time>
          <UiIcon name="forward" />
        </button>
      </template>
    </CustomerSheet>
  </section>
</template>
