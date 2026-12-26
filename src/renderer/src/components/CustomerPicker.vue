<script setup lang="ts">
import { computed } from 'vue'
import { sortedCustomers, type Customer } from '../customers'
import ActionMenu from './ActionMenu.vue'
import ColumnOptions from './ColumnOptions.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ directory: Map<string, Customer> }>()
const name = defineModel<string>({ required: true })
const emit = defineEmits<{ choose: [customer: Customer] }>()
const options = computed(() => sortedCustomers(props.directory).map(customer => ({ value: customer.name, label: customer.name })))
function choose(value: string) {
  const customer = props.directory.get(value)
  if (customer) emit('choose', customer)
}
</script>

<template>
  <div class="customer-picker">
    <label class="form-label" for="project-customer">客户名称</label>
    <div class="customer-field">
      <input id="project-customer" v-model="name" required maxlength="100">
      <ActionMenu v-if="directory.size" class="template-column" column align-end label="选择客户">
        <template #trigger><span class="customer-pick-icon" data-tip="选择客户" title="选择客户"><UiIcon name="person" /></span></template>
        <ColumnOptions label="客户" :options="options" :value="name" @select="choose" />
      </ActionMenu>
    </div>
  </div>
</template>

<style scoped>
.customer-picker { min-width: 0; }
.customer-field { position: relative; }
.customer-field input { width: 100%; }
.customer-field:has(.action-menu) input { padding-right: var(--spacing-xxl); }
.customer-field .action-menu { position: absolute; right: 3px; top: 3px; }
.customer-field :deep(.column-trigger) { width: 28px; height: 28px; padding: 0; justify-content: center; border-radius: var(--radius-md); }
.customer-field :deep(.action-menu-panel) { transform-origin: top right; }
.customer-field :deep(.action-menu-panel.opens-up) { transform-origin: bottom right; }
.customer-pick-icon { display: inline-flex; color: var(--color-ink-muted); }
</style>
