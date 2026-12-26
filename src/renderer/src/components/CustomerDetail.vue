<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { BusinessEvent, Project, ProjectOutput } from '../../../shared/model'
import { matchesSearchTerms, searchTerms } from '../../../shared/search-text'
import { customerBatch, customerHistory, customerMaterials, customerOutputs, customerTabs, type Customer, type CustomerView } from '../customers'
import { formatTimestamp } from '../date-format'
import { vFadeOnChange } from '../motion'
import { projectFilterOptions } from '../project-filter-options'
import { createProjectSummaryReader } from '../project-list'
import AttachmentHealth from './AttachmentHealth.vue'
import FilterSearch from './FilterSearch.vue'
import MotionNumber from './MotionNumber.vue'
import UiIcon from './UiIcon.vue'
import ViewTabs from './ViewTabs.vue'
import './customers.css'

const props = defineProps<{ customer: Customer; outputs: ProjectOutput[]; busy: boolean }>()
const emit = defineEmits<{
  edit: []; remove: []; create: []
  project: [project: Project]
  locate: [project: Project, event: BusinessEvent, target?: string]
}>()
const state = defineModel<CustomerView>({ required: true })
const list = ref<HTMLElement>()
const query = computed({
  get: () => state.value.search[state.value.tab],
  set: (value: string) => {
    state.value = { ...state.value, search: { ...state.value.search, [state.value.tab]: value } }
  }
})
const tab = computed({
  get: () => state.value.tab,
  set: value => { state.value = { ...state.value, tab: value } }
})
const placeholders = { projects: '搜索项目、负责人或联系方式', materials: '搜索文件、项目或事项', history: '搜索历史记录' }
const emptyLabels = { projects: '暂无项目', materials: '暂无资料', history: '暂无历史记录' }
const headings = {
  projects: ['项目', '负责人', '联系方式', '事项', '待办进度'],
  materials: ['文件', '项目', '事项', '版本'],
  history: ['动态', '项目', '时间']
}
const summary = createProjectSummaryReader()
const terms = computed(() => searchTerms(query.value))
const longNote = computed(() => props.customer.note.length > 100 || props.customer.note.split('\n').length > 3)
const labels = computed(() => new Map(projectFilterOptions(props.customer.projects).map(({ id, label }) => [id, label])))
const projects = computed(() => [...props.customer.projects].sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt)))
const outputs = computed(() => customerOutputs(props.customer, props.outputs))
const materials = computed(() => customerMaterials(props.customer, outputs.value))
const history = computed(() => customerHistory(props.customer, outputs.value))
const matches = computed(() => {
  const match = (fields: (string | undefined)[]) => matchesSearchTerms(fields, terms.value)
  if (tab.value === 'projects') return projects.value.filter(p => match([labels.value.get(p.id), p.owner, p.contact, p.archivedAt ? '已归档' : '']))
  if (tab.value === 'materials') return materials.value.filter(row =>
    match([row.name, row.fileName, row.item.name, labels.value.get(row.project.id), row.event.name, row.warning, row.project.archivedAt ? '已归档' : '']))
  return history.value.filter(row => match([row.title, labels.value.get(row.project.id), row.event?.name, row.project.archivedAt ? '已归档' : '']))
})
const displayed = computed(() => matches.value.slice(0, state.value.limit))
watch([tab, query], () => { state.value = { ...state.value, limit: customerBatch } })
async function more() {
  const index = state.value.limit
  state.value = { ...state.value, limit: index + customerBatch }
  await nextTick()
  list.value?.querySelectorAll<HTMLButtonElement>('.customer-row')[index]?.focus()
}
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
    <div class="library-toolbar">
      <FilterSearch v-model="query" class="filter-bar" :label="placeholders[tab]" :placeholder="placeholders[tab]" />
      <ViewTabs v-model="tab" label="客户资料视图" panel="customer-results" :tabs="customerTabs" />
    </div>
    <div id="customer-results" ref="list" v-fade-on-change="tab" role="tabpanel" :aria-labelledby="'customer-results-' + tab">
      <div v-if="displayed.length" class="customer-sheet" :class="'customer-' + tab">
        <div class="customer-columns"><span v-for="label in headings[tab]" :key="label">{{ label }}</span><span /></div>
        <template v-for="row in displayed" :key="'item' in row ? row.target : row.id">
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
      </div>
      <div v-else class="empty">
        <UiIcon class="empty-icon" :name="terms.length ? 'search' : tab === 'projects' ? 'cube' : tab === 'materials' ? 'file' : 'clock'" />
        <h3>{{ terms.length ? '没有符合条件的记录' : emptyLabels[tab] }}</h3>
      </div>
      <div v-if="matches.length" class="list-footer">
        共 {{ matches.length }} {{ tab === 'projects' ? '个项目' : tab === 'materials' ? '项资料' : '条记录' }}
        <button v-if="matches.length > state.limit" type="button" class="link" @click="more">显示更多</button>
      </div>
    </div>
  </section>
</template>
