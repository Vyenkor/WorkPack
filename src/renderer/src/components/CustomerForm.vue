<script setup lang="ts">
import type { CustomerProfile } from '../../../shared/model'
import UiIcon from './UiIcon.vue'

defineProps<{ editing: boolean; busy: boolean }>()
const emit = defineEmits<{ close: []; save: [] }>()
const form = defineModel<CustomerProfile>({ required: true })
</script>

<template>
  <div class="modal-heading">
    <h2 id="modal-title">{{ editing ? '编辑客户' : '新建客户' }}</h2>
    <button type="button" class="modal-close" aria-label="关闭弹窗" @click="emit('close')"><UiIcon name="close" /></button>
  </div>
  <form @submit.prevent="emit('save')">
    <fieldset class="form-grid" :disabled="busy">
      <label>客户名称<input v-model="form.name" required maxlength="100"></label>
      <label>常用联系方式<input v-model="form.contact" maxlength="4000"></label>
      <label class="full-width">客户备注<textarea v-model="form.note" rows="3" maxlength="4000"></textarea></label>
      <div class="modal-actions">
        <button type="button" class="button secondary" @click="emit('close')"><span>取消</span></button>
        <button type="submit" class="button primary" :class="{ 'is-busy': busy }" :disabled="busy || !form.name.trim()">
          <span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : '保存' }}</span>
        </button>
      </div>
    </fieldset>
  </form>
</template>
