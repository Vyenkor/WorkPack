<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { matchesSearchTerms, searchTerms } from '../../../shared/search-text'
import { customerBatch, sortedCustomers, type Customer } from '../customers'
import FilterSearch from './FilterSearch.vue'
import UiIcon from './UiIcon.vue'
import './customers.css'

const props = defineProps<{ directory: Map<string, Customer>; busy: boolean }>()
const emit = defineEmits<{ open: [customer: Customer]; create: [] }>()
const query = defineModel<string>('query', { required: true })
const limit = defineModel<number>('limit', { required: true })
const list = ref<HTMLElement>()
const rows = computed(() => sortedCustomers(props.directory).map(customer => {
  const archived = customer.projects.filter(project => project.archivedAt).length
  const items = customer.projects.reduce((count, project) =>
    count + project.events.reduce((n, event) => n + event.items.length, 0), 0)
  return { customer, archived, items, fields: [customer.name, ...customer.contacts, ...customer.projects.map(p => p.name)] }
}))
const filtered = computed(() => {
  const terms = searchTerms(query.value)
  return rows.value.filter(row => matchesSearchTerms(row.fields, terms))
})
watch(query, () => { limit.value = customerBatch })
async function more() {
  const index = limit.value
  limit.value += customerBatch
  await nextTick()
  list.value?.querySelectorAll<HTMLButtonElement>('.customer-row')[index]?.focus()
}
</script>

<template>
  <section class="page-section customers-page">
    <div class="page-heading">
      <h1>客户档案</h1>
      <button type="button" class="button primary" :disabled="busy" @click="emit('create')"><UiIcon name="plus" /><span>新建客户</span></button>
    </div>
    <FilterSearch v-model="query" class="filter-bar" label="搜索客户" placeholder="搜索客户、联系方式或项目" />
    <div v-if="filtered.length" ref="list" class="customer-sheet customer-list">
      <div class="customer-columns"><span>客户</span><span>联系方式</span><span>当前项目</span><span>已归档</span><span>文件项</span><span /></div>
      <button v-for="{ customer, archived, items } in filtered.slice(0, limit)" :key="customer.name" type="button"
        class="customer-row" :data-customer-row="'customer:' + customer.name" :aria-label="'查看客户档案：' + customer.name"
        :aria-description="[customer.contacts.join('、'), (customer.projects.length - archived) + ' 个当前项目', archived + ' 个已归档项目', items + ' 个文件项'].filter(Boolean).join('，')"
        @click="emit('open', customer)">
        <span class="customer-cell"><UiIcon name="person" class="project-mark" /><strong>{{ customer.name }}</strong></span>
        <span class="customer-cell" :title="customer.contacts.join(' · ')">
          <span class="column-name">{{ customer.contacts[0] || '—' }}</span>
          <small v-if="customer.contacts.length > 1">+{{ customer.contacts.length - 1 }}</small>
        </span>
        <span>{{ customer.projects.length - archived }}</span><span>{{ archived }}</span><span>{{ items }}</span>
        <UiIcon name="forward" />
      </button>
    </div>
    <div v-else class="empty"><UiIcon :name="query.trim() ? 'search' : 'person'" class="empty-icon" /><h3>{{ query.trim() ? '没有符合条件的客户' : '暂无客户' }}</h3></div>
    <div v-if="filtered.length" class="list-footer">共 {{ filtered.length }} 位客户
      <button v-if="filtered.length > limit" type="button" class="link" @click="more">显示更多</button>
    </div>
  </section>
</template>
