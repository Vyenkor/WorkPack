<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { searchTerms } from '../../../shared/search-text'
import VersionDetails from './VersionDetails.vue'
import VersionTechnicalInfo from './VersionTechnicalInfo.vue'
import { sortedProjectOptions } from '../project-filter-options'
import { motionEnabled, inertOnLeave, flipRows, vFadeOnChange, vSlideIndicator } from '../motion'
import { outputStages, outputStageLabels, outputStageText, type LibraryContentScope, type Project } from '../../../shared/model'
import ActionMenu from './ActionMenu.vue'
import ColumnGrip from './ColumnGrip.vue'
import { useColumnWidths } from '../column-widths'
import FilterSearch from './FilterSearch.vue'
import FilterSelect from './FilterSelect.vue'
import UiIcon from './UiIcon.vue'
import {
  defaultOutputLibraryFilters,
  displayOutputGroups,
  filterOutputLibrary,
  formatOutputUpdatedAt,
  outputDateRangeError,
  outputDeleteLabel,
  outputDisplayBatch,
  groupOutputLibrary,
  type OutputGroupBy,
  outputEventOptions,
  outputLibraryActionState,
  outputSearchMatch,
  type OutputLibraryFilters,
  type OutputListFocus,
  type OutputLibraryRow
} from '../output-library'

const props = defineProps<{ workspace: string; rows: readonly OutputLibraryRow[]; projects: readonly Project[]; busy?: boolean }>()
const headings = ['产出名称', '项目', '客户', '事项', '当前版本', '当前阶段', '更新时间', '操作']
const columns = useColumnWidths('outputs', () => props.workspace)
const emit = defineEmits<{
  open: [id: string]
  openVersion: [id: string]
  editNewVersion: [row: OutputLibraryRow]
  locate: [row: OutputLibraryRow]
  delete: [row: OutputLibraryRow]
  removeOutput: [outputId: string]
  renameOutput: [row: OutputLibraryRow]
  batchExport: [rows: OutputLibraryRow[]]
  exportCurrent: [versionId: string]
  editStages: [versionId: string]
  exportFinal: [outputId: string, versionId: string]
  focusTarget: [target: OutputListFocus]
}>()
const groupBy = defineModel<OutputGroupBy>('groupBy', { required: true })
const displayLimit = defineModel<number>('displayLimit', { required: true })
const selectedIds = defineModel<Set<string>>('selectedIds', { required: true })
const groupOptions: { value: OutputGroupBy; label: string }[] = [{ value: 'none', label: '不分组' }, { value: 'project', label: '项目' }, { value: 'customer', label: '客户' }, { value: 'event', label: '事项' }]
const filters = defineModel<OutputLibraryFilters>({ required: true })
const projectOptions = computed(() => sortedProjectOptions(props.projects))
const customers = computed(() => [...new Set(props.projects.map(project => project.customer.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN')))
const events = computed(() => outputEventOptions(props.projects, filters.value))
const filterKey = computed(() => {
  const { keyword, ...criteria } = filters.value
  return JSON.stringify(criteria)
})
const visibleRows = computed(() => filterOutputLibrary(props.rows, filters.value))
const groups = computed(() => groupOutputLibrary(visibleRows.value, groupBy.value))
const displayedGroups = computed(() => displayOutputGroups(groups.value, displayLimit.value))
const displayedCount = computed(() => Math.min(displayLimit.value, visibleRows.value.length))
const expandedId = ref('')
// A digest result replaces the rows. Keep the same scope when only file status changed.
const contentScope = computed<LibraryContentScope>(previous => {
  const outputIds = displayedGroups.value.flatMap(group => group.rows.map(row => row.id))
  const historyId = outputIds.includes(expandedId.value) ? expandedId.value : null
  if (previous && previous.historyId === historyId && previous.outputIds.length === outputIds.length &&
      outputIds.every((id, index) => id === previous.outputIds[index])) return previous
  return { outputIds, historyId }
})
const matchingVersions = computed(() => {
  const terms = searchTerms(filters.value.keyword ?? '')
  const row = expandedId.value && visibleRows.value.find(item => item.id === expandedId.value)
  return new Set(row && terms.length ? outputSearchMatch(row, terms).files.map(file => file.version) : [])
})
const selectedRows = computed(() => visibleRows.value.filter(row => selectedIds.value.has(row.id)))
const allSelected = computed(() => visibleRows.value.length > 0 && selectedRows.value.length === visibleRows.value.length)
watch(visibleRows, rows => {
  const visible = new Set(rows.map(row => row.id))
  if (!visible.has(expandedId.value)) expandedId.value = ''
  selectedIds.value = new Set([...selectedIds.value].filter(id => visible.has(id)))
}, { immediate: true })
function selectRow(id: string, checked: boolean) {
  const next = new Set(selectedIds.value)
  if (checked) next.add(id)
  else next.delete(id)
  selectedIds.value = next
}
function selectAll(checked: boolean) {
  selectedIds.value = new Set(checked ? visibleRows.value.map(row => row.id) : [])
}
const otherFilters = computed(() => {
  const { keyword, ...criteria } = filters.value
  return Object.values(criteria).filter(Boolean).length
})

watch([() => props.projects, filters], ([projects, current]) => {
  const projectId = projects.some(project => project.id === current.projectId) ? current.projectId : ''
  const customer = customers.value.includes(current.customer) ? current.customer : ''
  const options = outputEventOptions(projects, { projectId, customer })
  const eventId = options.some(event => event.id === current.eventId) ? current.eventId : ''
  if (projectId !== current.projectId || customer !== current.customer || eventId !== current.eventId) {
    filters.value = { ...current, projectId, customer, eventId }
  }
}, { immediate: true })

function filterControl(key: keyof OutputLibraryFilters) {
  return computed({
    get: () => filters.value[key] ?? '',
    set: value => { filters.value = { ...filters.value, [key]: value } }
  })
}

const fromInput = ref<HTMLInputElement>()
const toInput = ref<HTMLInputElement>()
const updatedFrom = filterControl('updatedFrom')
const updatedTo = filterControl('updatedTo')
const finalStatus = filterControl('finalStatus')
const selectedStage = filterControl('stage')
const stageLabel = computed(() => {
  const stage = filters.value.stage
  return stage === 'pending' ? '待处理' : stage && outputStageLabels[stage]
})

function currentVersionText(row: OutputLibraryRow) {
  const name = row.currentVersionLabel?.trim()
  const version = 'V' + row.currentVersion
  if (name) return name + ' · ' + version
  return row.final && row.final.version !== row.currentVersion ? '当前 ' + version : version
}
const dateError = computed(() => outputDateRangeError(filters.value))
const dateFilterActive = computed(() => Boolean(updatedFrom.value || updatedTo.value))
const formattedTimes = computed(() => new Map(displayedGroups.value.flatMap(group => group.rows.map(row => [row.id, formatOutputUpdatedAt(row.updatedAt)] as const))))
const advancedFilters = ref<HTMLDetailsElement | null>(null)
watch([dateError, advancedFilters], ([error, details]) => {
  if (error && details) details.open = true
}, { immediate: true, flush: 'post' })
function keepDateErrorVisible(event: Event) {
  const details = event.currentTarget as HTMLDetailsElement
  if (dateError.value && !details.open) details.open = true
}
const keyword = filterControl('keyword')
const selectedProject = filterControl('projectId')
const selectedCustomer = filterControl('customer')
const selectedEvent = filterControl('eventId')

const outputTable = ref<HTMLElement | null>(null)
const moreButton = ref<HTMLButtonElement | null>(null)
function rememberRowFocus(event: FocusEvent, rowId: string) {
  const row = event.currentTarget as HTMLElement
  const controls = Array.from(row.querySelectorAll('input, button:not(:disabled)'))
  const control = controls.indexOf(event.target as Element)
  if (control >= 0) emit('focusTarget', { rowId, control })
}
function restoreFocus(target: OutputListFocus | null) {
  if (!target) return
  if ('more' in target) { moreButton.value?.focus({ preventScroll: true }); return }
  const row = outputTable.value?.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(target.rowId)}"]`)
  const controls = row?.querySelectorAll<HTMLElement>('input, button:not(:disabled)')
  const control = controls?.[target.control] ?? controls?.[0]
  control?.focus({ preventScroll: true })
}
defineExpose({ restoreFocus, contentScope, outputTable })
async function showMore(event: MouseEvent) {
  const first = displayedCount.value
  const button = event.currentTarget as HTMLButtonElement
  displayLimit.value += outputDisplayBatch
  await nextTick()
  if (event.detail === 0 || !button.isConnected) {
    outputTable.value?.querySelectorAll<HTMLInputElement>('.output-row-check')[first]?.focus()
  }
}
function setGroupBy(value: OutputGroupBy) {
  if (value !== groupBy.value) void flipRows(outputTable.value, () => { groupBy.value = value })
}

function clearFilters() {
  filters.value = defaultOutputLibraryFilters()
}
</script>

<template>
  <FilterSearch class="filter-bar output-library-filters" role="group" aria-label="产出筛选" v-model="keyword" label="搜索产出文件" placeholder="搜索文件名、项目、客户或事项" :other-filters="otherFilters" @reset="clearFilters">
    <FilterSelect v-model="selectedProject" label="项目" reset="">
      <option value="">全部项目</option>
      <option v-for="project in projectOptions" :key="project.id" :value="project.id">{{ project.label }}</option>
    </FilterSelect>
    <FilterSelect v-model="selectedCustomer" label="客户" reset="">
      <option value="">全部客户</option>
      <option v-for="customer in customers" :key="customer" :value="customer">{{ customer }}</option>
    </FilterSelect>
    <FilterSelect v-model="selectedEvent" label="事项" reset="">
      <option value="">全部事项</option>
      <option v-for="event in events" :key="event.id" :value="event.id">{{ event.name }}</option>
    </FilterSelect>
  </FilterSearch>

  <details ref="advancedFilters" class="output-advanced-filters" @toggle="keepDateErrorVisible">
    <summary @click="dateError && advancedFilters?.open && $event.preventDefault()">更多筛选
      <span v-if="dateFilterActive" class="tag neutral">日期筛选</span>
      <span v-if="stageLabel" class="tag neutral">{{ stageLabel }}</span>
      <span v-if="finalStatus" class="tag neutral">{{ finalStatus === 'assigned' ? '已指定最终版' : '未指定最终版' }}</span>
    </summary>
    <div class="output-date-filters">
      <div class="output-date-scope" role="group" aria-label="更新时间">
        <span>更新时间</span>
        <span class="filter-date">
          <input ref="fromInput" v-model="updatedFrom" type="date" aria-label="更新开始日期" :aria-invalid="Boolean(dateError)" :aria-describedby="dateError ? 'output-date-error' : undefined">
          <button type="button" class="filter-clear" title="清除更新开始日期"
            :disabled="!updatedFrom" @click="updatedFrom = ''; fromInput?.focus()"><UiIcon name="close" /><span class="visually-hidden">清除更新开始日期</span></button>
        </span>
        <span aria-hidden="true">至</span>
        <span class="filter-date">
          <input ref="toInput" v-model="updatedTo" type="date" aria-label="更新结束日期" :aria-invalid="Boolean(dateError)" :aria-describedby="dateError ? 'output-date-error' : undefined">
          <button type="button" class="filter-clear" title="清除更新结束日期"
            :disabled="!updatedTo" @click="updatedTo = ''; toInput?.focus()"><UiIcon name="close" /><span class="visually-hidden">清除更新结束日期</span></button>
        </span>
      </div>
      <div class="output-option"><span>最终版</span><FilterSelect v-model="finalStatus" label="最终版" reset="">
        <option value="">全部</option><option value="assigned">已指定最终版</option><option value="unset">未指定最终版</option>
      </FilterSelect></div>
      <div class="output-option"><span>当前阶段</span><FilterSelect v-model="selectedStage" label="当前阶段" reset="">
        <option value="">全部阶段</option>
        <option value="pending">待处理</option>
        <option v-for="stage in outputStages" :key="stage" :value="stage">{{ outputStageLabels[stage] }}</option>
      </FilterSelect></div>
      <p v-if="dateError" id="output-date-error" role="alert" class="file-warning">{{ dateError }}</p>
    </div>
  </details>

  <div class="output-group-tools" role="group" aria-label="产出分组">
    <span>分组</span>
    <div v-slide-indicator class="segmented">
      <button v-for="option in groupOptions" :key="option.value" type="button" :aria-pressed="groupBy === option.value" :class="{ active: groupBy === option.value }" @click="setGroupBy(option.value)">{{ option.label }}</button>
    </div>
  </div>
  <div v-if="visibleRows.length" class="output-selection-tools" role="group" aria-label="产出批量选择">
    <label>
      <input type="checkbox" :checked="allSelected" :indeterminate="selectedRows.length > 0 && !allSelected"
        @change="selectAll(($event.target as HTMLInputElement).checked)">
      全选当前结果{{ visibleRows.length > outputDisplayBatch ? '（共 ' + visibleRows.length + ' 份）' : '' }}
    </label>
    <span aria-live="polite">已选 {{ selectedRows.length }} 份</span>
    <button type="button" class="button secondary small" :disabled="busy || !selectedRows.length" @click="emit('batchExport', selectedRows)"><span>批量导出</span></button>
  </div>
  <div v-if="visibleRows.length" ref="outputTable" v-fade-on-change="filterKey" class="table-wrap">
    <table class="library-table output-library-table" :style="columns.tableStyle" aria-label="产出文件列表">
      <thead><tr>
        <th v-for="(heading, index) in headings" :key="heading" scope="col" :style="columns.columnStyle(index)">
          {{ heading }}<ColumnGrip :layout="columns" :index="index" :label="heading" />
        </th>
      </tr></thead>
      <tbody v-for="group in displayedGroups" :key="group.key">
        <tr v-if="groupBy !== 'none'">
          <th colspan="8" scope="rowgroup">
            <div class="output-library-group"><span>{{ group.label }}</span><span class="pending-group-count">{{ group.total }} 份</span></div>
          </th>
        </tr>
        <template v-for="row in group.rows" :key="row.id">
        <tr :data-flip-key="row.id" @focusin="rememberRowFocus($event, row.id)">
          <td>
            <div class="library-name">
              <input type="checkbox" class="output-row-check" :aria-label="'选择 ' + row.projectName + ' · ' + row.eventName + ' · ' + row.name"
                :checked="selectedIds.has(row.id)" @change="selectRow(row.id, ($event.target as HTMLInputElement).checked)">
              <span class="file-tile"><UiIcon name="file" /></span>
              <div>
                <button type="button" class="title-button" title="打开只读副本" :disabled="busy || !outputLibraryActionState(row).canOpen" @click="emit('open', row.id)">{{ row.name }}</button>
                <div v-if="row.matchedFile" class="output-filename-match">匹配 V{{ row.matchedFile.version }} · {{ row.matchedFile.name }}</div>
                <button v-if="row.history?.length" type="button" class="output-history-toggle"
                  :aria-expanded="expandedId === row.id" :aria-controls="expandedId === row.id ? 'output-history-' + row.id : undefined"
                  :aria-label="`${row.name} 版本历史`"
                  @click="expandedId = expandedId === row.id ? '' : row.id">
                  {{ expandedId === row.id ? '收起历史' : '版本历史' }} · {{ row.history.length }}
                </button>
              </div>
            </div>
            <span v-if="outputLibraryActionState(row).warning" class="file-warning">{{ outputLibraryActionState(row).warning }}</span>
          </td>
          <td><span class="project-title"><UiIcon name="cube" class="project-mark" />{{ row.projectName }}</span></td>
          <td>{{ row.customer || '—' }}</td>
          <td>{{ row.eventName }}</td>
          <td>
            <span class="tag output-current" :class="outputLibraryActionState(row).canEdit ? 'green' : 'orange'">{{ currentVersionText(row) }}</span>
            <span v-if="row.final" class="output-final-label" :class="{ designated: row.final.version === row.currentVersion }">{{ row.final.version === row.currentVersion ? '最终版' : '最终版 V' + row.final.version }}</span>
          </td>
          <td>
            <button v-if="row.currentId && row.stages" type="button" class="version-stages" :disabled="busy"
              :aria-label="`设置 ${row.name} V${row.currentVersion} 阶段，${outputStageText(row.stages)}`"
              @click="emit('editStages', row.currentId)">
              {{ outputStageText(row.stages) }}<UiIcon name="edit" />
            </button>
            <span v-else>—</span>
          </td>
          <td><time v-if="formattedTimes.get(row.id) !== '—'" :datetime="row.updatedAt">{{ formattedTimes.get(row.id) }}</time><span v-else>—</span></td>
          <td>
            <div class="inline-actions">
              <button type="button" class="button secondary small" title="打开只读副本" :disabled="busy || !outputLibraryActionState(row).canOpen" @click="emit('open', row.id)"><span>只读打开</span></button>
              <ActionMenu :label="`${row.name}操作`" :disabled="busy">
                <button @click="emit('renameOutput', row)"><UiIcon name="edit" />修改显示名称</button>
                <button :disabled="busy || !outputLibraryActionState(row).canEdit" :title="outputLibraryActionState(row).warning || '基于当前版本编辑新版本'" @click="emit('editNewVersion', row)"><UiIcon name="edit" />编辑新版本</button>
                <button v-if="row.currentId" :disabled="busy || !row.canExportCurrent" @click="emit('exportCurrent', row.currentId)">导出当前版</button>
                <button v-if="row.final" :disabled="busy || !row.final.canExport" :title="row.final.canExport ? '导出 V' + row.final.version : '请在事项中核对原件或恢复版本库'" @click="emit('exportFinal', row.id, row.final.id)">导出最终版</button>
                <button @click="emit('locate', row)"><UiIcon name="event" />查看事项</button>
                <button @click="emit('removeOutput', row.id)">移除产出</button>
                <hr v-if="row.canDelete">
                <button v-if="row.canDelete" class="danger" @click="emit('delete', row)">{{ outputDeleteLabel(row.visibleVersionCount ?? 1, true) }}</button>
              </ActionMenu>
            </div>
          </td>
        </tr>
        <Transition name="wp-history" :css="motionEnabled" @before-leave="inertOnLeave">
          <tr v-if="expandedId === row.id" :id="'output-history-' + row.id" class="output-library-history-row">
            <td colspan="8">
              <section :aria-label="`${row.name} 的版本历史`" class="output-history">
                <h3>版本历史</h3>
                <ol>
                  <li v-for="version in row.history" :key="version.id" :class="{ 'history-match': matchingVersions.has(version.version) }">
                    <div class="history-info">
                      <div class="history-heading">
                        <strong>V{{ version.version }}</strong>
                        <span v-if="version.label && version.label !== `Version ${version.version}`">{{ version.label }}</span>
                        <span v-if="version.current" class="tag green">当前版</span>
                        <span v-if="version.final" class="tag final-version">最终版</span>
                        <span v-if="matchingVersions.has(version.version)" class="tag green">搜索匹配</span>
                      </div>
                      <div class="history-name">{{ version.name }}</div>
                      <div class="history-meta">
                        <time :datetime="version.createdAt">{{ formatOutputUpdatedAt(version.createdAt) }}</time>
                        <span v-if="version.restoredFrom">从 V{{ version.restoredFrom }} 恢复</span>
                        <span v-if="version.stages">{{ outputStageText(version.stages) }}</span>
                        <span v-if="version.warning" class="history-warning">{{ version.warning }}</span>
                      </div>
                      <VersionDetails v-if="version.details" :details="version.details" />
                      <VersionTechnicalInfo :version="version.technical" />
                    </div>
                    <div class="inline-actions">
                      <button type="button" class="button secondary small" :disabled="busy || !version.canOpen"
                        :aria-label="`只读打开 V${version.version} ${version.name}`" @click="emit('openVersion', version.id)"><span>只读打开</span></button>
                      <button type="button" class="button secondary small" :disabled="busy || !version.canExport"
                        :aria-label="`导出 V${version.version} ${version.name}`" @click="emit('exportCurrent', version.id)"><span>导出</span></button>
                    </div>
                  </li>
                </ol>
              </section>
            </td>
          </tr>
        </Transition>
        </template>
      </tbody>
    </table>
  </div>
  <div v-else class="empty">
    <UiIcon name="library" class="empty-icon" />
    <h3>{{ rows.length ? '没有符合条件的产出文件' : '暂无产出文件' }}</h3>
  </div>
  <div v-if="displayedCount < visibleRows.length" class="output-list-more">
    <button ref="moreButton" type="button" class="button secondary small" @focus="emit('focusTarget', { more: true })" @click="showMore"><span>显示更多（剩余 {{ visibleRows.length - displayedCount }} 份）</span></button>
  </div>
  <div v-if="columns.widths.length && visibleRows.length" class="list-footer">
    <button class="link" @click="columns.save([])"><UiIcon name="refresh" />恢复默认列宽</button>
  </div>
</template>
