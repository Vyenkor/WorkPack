<script setup lang="ts">
import { computed } from 'vue'
import type { Customer, CustomerFilter } from '../customers'
import { directoryTable } from '../customer-filters'
import CustomerSheet from './CustomerSheet.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ directory: Map<string, Customer>; busy: boolean }>()
const emit = defineEmits<{ open: [customer: Customer]; create: [] }>()
const state = defineModel<CustomerFilter>({ required: true })
const table = computed(() => directoryTable(props.directory))
</script>

<template>
  <section class="page-section customers-page">
    <div class="page-heading">
      <h1>客户档案</h1>
      <button type="button" class="button primary" :disabled="busy" @click="emit('create')"><UiIcon name="plus" /><span>新建客户</span></button>
    </div>
    <CustomerSheet v-model="state" :table="table" label="搜索客户" placeholder="搜索客户、联系方式或项目" empty="暂无客户" unit="位客户">
      <template #default="{ row: { customer, archived, items } }">
        <button type="button"
          class="customer-row" :data-customer-row="'customer:' + customer.name" :aria-label="'查看客户档案：' + customer.name"
          :aria-description="[customer.contacts.join('、'), (customer.projects.length - archived) + ' 个当前项目', archived + ' 个已归档项目', items + ' 个文件项'].filter(Boolean).join('，')"
          @click="emit('open', customer)">
          <span class="customer-cell"><UiIcon name="person" class="project-mark" /><strong>{{ customer.name }}</strong></span>
          <span class="customer-cell" :title="customer.contacts.join(' · ')">
            <span class="column-name">{{ customer.contacts.includes(state.selected.contact) ? state.selected.contact : customer.contacts[0] || '—' }}</span>
            <small v-if="customer.contacts.length > 1">+{{ customer.contacts.length - 1 }}</small>
          </span>
          <span>{{ customer.projects.length - archived }}</span><span>{{ archived }}</span><span>{{ items }}</span>
          <UiIcon name="forward" />
        </button>
      </template>
    </CustomerSheet>
  </section>
</template>
