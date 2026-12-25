<script setup lang="ts">
import type { LibraryCategory } from '../../../shared/model'
import type { TemplateHealthFilter } from '../template-health'
import { healthFilters, type templateLibrary, type TemplateSort } from '../template-library'
import ActionMenu from './ActionMenu.vue'
import ColumnGrip from './ColumnGrip.vue'
import type { ColumnWidths } from '../column-widths'
import UiIcon from './UiIcon.vue'

const props = defineProps<{
  layout: ColumnWidths
  library: ReturnType<typeof templateLibrary>
  selected?: LibraryCategory
}>()
const category = defineModel<string | null>('category', { required: true })
const health = defineModel<TemplateHealthFilter>('health', { required: true })
const order = defineModel<TemplateSort | null>('order', { required: true })
defineEmits<{ rename: [category: LibraryCategory]; remove: [category: LibraryCategory] }>()
const columns = { name: '模板名称', category: '分类', assets: '模板文件', health: '状态', actions: '操作' }
const directions = ['ascending', 'descending'] as const
function sortBy(column: TemplateSort['column'], direction: TemplateSort['direction']) {
  order.value = column === 'category' && direction === 'ascending' ? null : { column, direction }
}
function title(column: TemplateSort['column']) {
  if (column === 'category' && category.value !== null) return props.selected?.name ?? '未分类'
  if (column === 'health' && health.value !== 'all') return healthFilters[health.value]
  return columns[column]
}
function label(column: TemplateSort['column']) {
  if (column === 'category' && category.value !== null) return '分类，当前为' + title(column)
  if (column === 'health' && health.value !== 'all') return '状态，当前为' + title(column)
  return columns[column] + (column === 'name' ? '排序' : '筛选和排序')
}
function filtered(key: keyof typeof columns) {
  return key === 'category' ? category.value !== null : key === 'health' && health.value !== 'all'
}
function clearColumn(key: keyof typeof columns, event: MouseEvent) {
  const trigger = (event.currentTarget as HTMLElement).parentElement?.querySelector<HTMLButtonElement>('.column-trigger')
  if (key === 'category') category.value = null
  if (key === 'health') health.value = 'all'
  trigger?.focus()
}
</script>

<template>
  <thead><tr>
    <th v-for="(heading, key, index) in columns" :key="key" scope="col"
      :style="layout.columnStyle(index)"
      :aria-sort="library.sort?.column === key ? library.sort.direction : undefined">
        <template v-if="key === 'assets' || key === 'actions'">{{ heading }}</template>
        <div v-else class="column-controls" :class="{ filtered: filtered(key) }">
          <ActionMenu column class="template-column" :label="label(key)">
            <template #trigger>
              <span class="column-name" :title="label(key)">{{ title(key) }}</span>
              <UiIcon v-if="library.sort?.column === key" class="sort-direction" :class="library.sort.direction" name="arrow" />
              <UiIcon class="column-caret" name="chevron-down" />
            </template>
            <div v-if="key === 'category'" class="column-options" role="group" aria-label="文件分类">
              <button v-for="option in library.categoryOptions" :key="option.id ?? 'all'" :aria-pressed="category === option.id"
                :aria-label="option.name + ' ' + option.count" @click="category = option.id">
                <UiIcon name="check" /><span class="column-name" :title="option.name">{{ option.name }}</span><small>{{ option.count }}</small>
              </button>
            </div>
            <div v-if="key === 'health'" class="column-options" role="group" aria-label="模板文件状态">
              <button v-for="(text, value) in healthFilters" :key="value" :aria-pressed="health === value" @click="health = value">
                <UiIcon name="check" /><span>{{ text }}</span><small>{{ library.healthCounts[value] }}</small>
              </button>
            </div>
            <template v-if="key !== 'category' || category === null">
              <hr v-if="key !== 'name'">
              <button v-for="direction in directions" :key="direction" :aria-pressed="library.sort?.column === key && library.sort.direction === direction"
                @click="sortBy(key, direction)">
                <UiIcon class="sort-direction" :class="direction" name="arrow" />
                <span>{{ key === 'health' ? (direction === 'ascending' ? '失效优先' : '可用优先') : (direction === 'ascending' ? '按名称 A–Z' : '按名称 Z–A') }}</span>
              </button>
              <button v-if="order?.column === key" @click="order = null"><UiIcon name="refresh" />恢复默认排序</button>
            </template>
            <template v-if="key === 'category' && selected">
              <hr>
              <button @click="$emit('rename', selected)"><UiIcon name="edit" /><span class="column-name" :title="selected.name">重命名「{{ selected.name }}」</span></button>
              <button class="danger" @click="$emit('remove', selected)"><UiIcon name="trash" />删除分类</button>
            </template>
          </ActionMenu>
          <button v-if="filtered(key)"
            type="button" class="filter-clear" :aria-label="'清除' + heading + '筛选'" :title="'清除' + heading + '筛选'"
            @click="clearColumn(key, $event)"><UiIcon name="close" /></button>
        </div>
        <ColumnGrip :layout="layout" :index="index" :label="heading" />
    </th>
  </tr></thead>
</template>
