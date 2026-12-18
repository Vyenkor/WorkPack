<script setup lang="ts">
import { computed, watch } from 'vue'
import { formatOutputVersion, type Project } from '../../../shared/model'
import ActionMenu from './ActionMenu.vue'
import UiIcon from './UiIcon.vue'
import {
  defaultOutputLibraryFilters,
  filterOutputLibrary,
  outputEventOptions,
  outputLibraryActionState,
  type OutputLibraryFilters,
  type OutputLibraryRow
} from '../output-library'

const props = defineProps<{ rows: readonly OutputLibraryRow[]; projects: readonly Project[]; busy?: boolean }>()
const emit = defineEmits<{ open: [id: string]; editNewVersion: [row: OutputLibraryRow]; locate: [row: OutputLibraryRow]; delete: [row: OutputLibraryRow] }>()
const filters = defineModel<OutputLibraryFilters>({ required: true })
const customers = computed(() => [...new Set(props.projects.map(project => project.customer.trim()).filter(Boolean))])
const events = computed(() => outputEventOptions(props.projects, filters.value))
const visibleRows = computed(() => filterOutputLibrary(props.rows, filters.value))
const filtersActive = computed(() => Object.values(filters.value).some(Boolean))

watch([() => props.projects, filters], ([projects, current]) => {
  const projectId = projects.some(project => project.id === current.projectId) ? current.projectId : ''
  const customer = customers.value.includes(current.customer) ? current.customer : ''
  const options = outputEventOptions(projects, { projectId, customer })
  const eventId = options.some(event => event.id === current.eventId) ? current.eventId : ''
  if (projectId !== current.projectId || customer !== current.customer || eventId !== current.eventId) {
    filters.value = { projectId, customer, eventId }
  }
}, { immediate: true })

function filterControl(key: keyof OutputLibraryFilters) {
  return computed({
    get: () => filters.value[key],
    set: value => { filters.value = { ...filters.value, [key]: value } }
  })
}

const selectedProject = filterControl('projectId')
const selectedCustomer = filterControl('customer')
const selectedEvent = filterControl('eventId')

function clearFilters() {
  filters.value = defaultOutputLibraryFilters()
}
</script>

<template>
  <div class="filter-bar output-library-filters" role="group" aria-label="产出筛选">
    <select v-model="selectedProject" aria-label="项目">
      <option value="">全部项目</option>
      <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.name }}</option>
    </select>
    <select v-model="selectedCustomer" aria-label="客户">
      <option value="">全部客户</option>
      <option v-for="customer in customers" :key="customer" :value="customer">{{ customer }}</option>
    </select>
    <select v-model="selectedEvent" aria-label="事项">
      <option value="">全部事项</option>
      <option v-for="event in events" :key="event.id" :value="event.id">{{ event.name }}</option>
    </select>
    <button v-if="filtersActive" type="button" class="link" @click="clearFilters">清除筛选</button>
  </div>

  <div v-if="visibleRows.length" class="table-wrap">
    <table class="library-table output-library-table" aria-label="产出文件列表">
      <thead><tr><th scope="col">产出名称</th><th scope="col">项目</th><th scope="col">客户</th><th scope="col">事项</th><th scope="col">当前版本</th><th scope="col">操作</th></tr></thead>
      <tbody>
        <tr v-for="row in visibleRows" :key="row.id">
          <td><div class="library-name"><span class="file-tile"><UiIcon name="file" /></span><button type="button" class="title-button" title="打开只读副本" :disabled="busy || !outputLibraryActionState(row).canOpen" @click="emit('open', row.id)">{{ row.name }}</button></div><span v-if="outputLibraryActionState(row).warning" class="file-warning">{{ outputLibraryActionState(row).warning }}</span></td>
          <td><span class="project-title"><UiIcon name="cube" class="project-mark" />{{ row.projectName }}</span></td>
          <td>{{ row.customer || '—' }}</td>
          <td>{{ row.eventName }}</td>
          <td><span class="tag" :class="outputLibraryActionState(row).canEdit ? 'green' : 'orange'">{{ formatOutputVersion(row.currentVersion, row.currentVersionLabel) }}</span></td>
          <td>
            <div class="inline-actions">
              <button type="button" class="button secondary small" title="打开只读副本" :disabled="busy || !outputLibraryActionState(row).canOpen" @click="emit('open', row.id)">只读打开</button>
              <ActionMenu :label="`${row.name}操作`" :disabled="busy">
                <button :disabled="busy || !outputLibraryActionState(row).canEdit" :title="outputLibraryActionState(row).warning || '基于当前版本编辑新版本'" @click="emit('editNewVersion', row)"><UiIcon name="edit" />编辑新版本</button>
                <button @click="emit('locate', row)"><UiIcon name="event" />查看事项</button>
                <template v-if="row.canDelete">
                  <hr>
                  <button class="danger" @click="emit('delete', row)">删除附件</button>
                </template>
              </ActionMenu>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <div v-else class="empty">
    <UiIcon name="library" class="empty-icon" />
    <h3>{{ rows.length ? '没有符合条件的产出文件' : '暂无产出文件' }}</h3>
  </div>
</template>
