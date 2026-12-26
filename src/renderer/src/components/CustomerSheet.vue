<script setup lang="ts" generic="T">
import { computed, nextTick, ref, watch } from 'vue'
import { filterCustomers, selectColumn, type CustomerTable } from '../customer-filters'
import { customerBatch, newCustomerFilter, type CustomerFilter, type CustomerTab } from '../customers'
import { vFadeOnChange } from '../motion'
import ColumnFilter from './ColumnFilter.vue'
import FilterSearch from './FilterSearch.vue'
import UiIcon from './UiIcon.vue'
import './customers.css'

const props = defineProps<{
  table: CustomerTable<T>
  tab?: CustomerTab
  label: string
  placeholder?: string
  empty: string
  unit: string
}>()
const state = defineModel<CustomerFilter>({ required: true })
const list = ref<HTMLElement>()
const query = computed({
  get: () => state.value.keyword,
  set: (keyword: string) => { state.value = { ...state.value, keyword, limit: customerBatch } }
})
const selected = computed(() => state.value.selected)
const results = computed(() => filterCustomers(props.table, state.value))
const displayed = computed(() => results.value.matches.slice(0, state.value.limit))
const count = computed(() => Object.keys(selected.value).length)
const fadeKey = computed(() => JSON.stringify([props.tab, selected.value]))
const columns = computed(() => props.table.columns.map(({ key, label, choices }) => {
  const value = selected.value[key] ?? ''
  const all = ['current', 'archived', 'items', 'events'].includes(key) ? '全部' : '全部' + label
  const options = [{ value: '', label: all }]
  const events = key === 'event' && selected.value.project ? props.table.events : undefined
  for (const [id, name] of choices) {
    const event = events?.get(id)
    if (event && event.projectId !== selected.value.project) continue
    options.push({ value: id, label: event?.name ?? name })
  }
  const activeLabel = events?.get(value)?.name ?? choices.get(value)
  return { key, label, value, options, activeLabel, counts: () => results.value.counts(key) }
}))
function select(key: string, value?: string) {
  const next = selectColumn(props.table, selected.value, key, value || undefined)
  state.value = { ...state.value, selected: next, limit: customerBatch }
}
// A project edit or deletion may remove the last row with a selected value.
watch(() => props.table, table => {
  const next = { ...selected.value }
  for (const { key, choices } of table.columns) if (!choices.has(next[key])) delete next[key]
  if (Object.keys(next).length !== count.value) state.value = { ...state.value, selected: next, limit: customerBatch }
}, { immediate: true })

async function more() {
  const index = state.value.limit
  state.value = { ...state.value, limit: index + customerBatch }
  await nextTick()
  list.value?.querySelectorAll<HTMLButtonElement>('.customer-row')[index]?.focus()
}
</script>

<template>
  <div :class="{ 'library-toolbar': tab }">
    <FilterSearch v-model="query" class="filter-bar" :label="label" :placeholder="placeholder || label"
      :other-filters="count" @reset="state = newCustomerFilter()" />
    <slot name="tabs" />
  </div>
  <div ref="list" v-fade-on-change="fadeKey" :id="tab ? 'customer-results' : undefined"
    :role="tab ? 'tabpanel' : undefined" :aria-labelledby="tab ? 'customer-results-' + tab : undefined">
    <div v-if="table.entries.length" class="customer-sheet" :class="'customer-' + (tab || 'list')">
      <div class="customer-columns">
        <span v-for="{ key, ...column } in columns" :key="key">
          <ColumnFilter v-bind="column" @select="select(key, $event)" @clear="select(key)" />
        </span>
        <span />
      </div>
      <template v-for="entry in displayed" :key="entry.id">
        <slot :row="entry.row" />
      </template>
    </div>
    <div v-if="!displayed.length" class="empty">
      <UiIcon class="empty-icon" :name="query.trim() || count ? 'search' : !tab ? 'person' : tab === 'projects' ? 'cube' : tab === 'materials' ? 'file' : 'clock'" />
      <h3>{{ query.trim() || count ? (tab ? '没有符合条件的记录' : '没有符合条件的客户') : empty }}</h3>
    </div>
    <div v-else class="list-footer">共 {{ results.matches.length }} {{ unit }}
      <button v-if="results.matches.length > state.limit" type="button" class="link" @click="more">显示更多</button>
    </div>
  </div>
</template>
