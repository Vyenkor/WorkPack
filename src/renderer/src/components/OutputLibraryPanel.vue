<script setup lang="ts">
import { computed, watch } from 'vue'
import type { Project } from '../../../shared/model'
import UiIcon from './UiIcon.vue'
import {
  defaultOutputLibraryFilters,
  filterOutputLibrary,
  outputEventOptions,
  type OutputLibraryFilters,
  type OutputLibraryRow
} from '../output-library'

const props = defineProps<{ rows: readonly OutputLibraryRow[]; projects: readonly Project[] }>()
const filters = defineModel<OutputLibraryFilters>({ required: true })
const customers = computed(() => [...new Set(props.projects.map(project => project.customer.trim()).filter(Boolean))])
const events = computed(() => outputEventOptions(props.projects, filters.value))
const visibleRows = computed(() => filterOutputLibrary(props.rows, filters.value))
const filtersActive = computed(() => Object.values(filters.value).some(Boolean))

watch(events, options => {
  const { eventId } = filters.value
  if (eventId && !options.some(event => event.id === eventId)) filters.value = { ...filters.value, eventId: '' }
}, { immediate: true })

function updateFilter(key: keyof OutputLibraryFilters, event: Event) {
  const value = (event.currentTarget as HTMLSelectElement).value
  filters.value = { ...filters.value, [key]: value }
}

function clearFilters() {
  filters.value = defaultOutputLibraryFilters()
}
</script>

<template>
  <div class="filter-bar output-library-filters" role="group" aria-label="产出筛选">
    <select :value="filters.projectId" aria-label="项目" @change="updateFilter('projectId', $event)">
      <option value="">全部项目</option>
      <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.name }}</option>
    </select>
    <select :value="filters.customer" aria-label="客户" @change="updateFilter('customer', $event)">
      <option value="">全部客户</option>
      <option v-for="customer in customers" :key="customer" :value="customer">{{ customer }}</option>
    </select>
    <select :value="filters.eventId" aria-label="事项" @change="updateFilter('eventId', $event)">
      <option value="">全部事项</option>
      <option v-for="event in events" :key="event.id" :value="event.id">{{ event.name }}</option>
    </select>
    <button v-if="filtersActive" type="button" class="link" @click="clearFilters">清除筛选</button>
  </div>

  <div v-if="visibleRows.length" class="table-wrap">
    <table class="library-table output-library-table" aria-label="产出文件列表">
      <thead><tr><th scope="col">产出名称</th><th scope="col">项目</th><th scope="col">客户</th><th scope="col">事项</th><th scope="col">当前版本</th></tr></thead>
      <tbody>
        <tr v-for="row in visibleRows" :key="row.id">
          <td><div class="library-name"><span class="file-tile"><UiIcon name="file" /></span><strong>{{ row.name }}</strong></div></td>
          <td>{{ row.projectName }}</td>
          <td>{{ row.customer || '—' }}</td>
          <td>{{ row.eventName }}</td>
          <td>V{{ row.currentVersion }}</td>
        </tr>
      </tbody>
    </table>
  </div>
  <div v-else class="empty">
    <UiIcon name="library" class="empty-icon" />
    <h3>{{ rows.length ? '没有符合条件的产出文件' : '暂无产出文件' }}</h3>
  </div>
</template>
