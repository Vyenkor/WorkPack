<script setup lang="ts">
import { submitOnEnter } from '../keyboard'
import { nextTick, onMounted, ref } from 'vue'
import type { LinearStatus } from '../../../shared/linear'
import type { Project, RemovedRecord } from '../../../shared/model'
import LinearProjects from './LinearProjects.vue'

const props = defineProps<{
  removed: RemovedRecord[]
  projects: Project[]; busy: boolean; run: (action: () => Promise<void>) => Promise<void>
  openLocal: (id: string) => Promise<void>
}>()
const dirty = defineModel<boolean>('dirty', { required: true })
const status = ref<LinearStatus>()
const error = ref('')
const message = ref('')
const remember = ref(false)
const keyField = ref<HTMLInputElement>()
const checkButton = ref<HTMLButtonElement>()
const browseButton = ref<HTMLButtonElement>()
const browsing = ref(false)

async function backToConnection() {
  browsing.value = false
  await nextTick()
  browseButton.value?.focus()
}
const operation = ref<'connect' | 'check' | 'disconnect'>()

async function load() {
  error.value = ''
  try { status.value = await window.workpack.linearStatus() }
  catch { error.value = '无法读取本机连接，请重试。' }
}

async function perform(action: NonNullable<typeof operation.value>) {
  if (props.busy || operation.value) return
  error.value = ''
  message.value = ''
  operation.value = action
  await props.run(async () => {
    try {
      if (action === 'connect') {
        const input = keyField.value!
        const pending = window.workpack.connectLinear({ key: input.value, remember: remember.value })
        input.value = ''
        status.value = await pending
        if (status.value.state === 'connected') message.value = '已确认工作空间'
      } else if (action === 'check') {
        status.value = await window.workpack.checkLinear()
        message.value = '连接正常'
      } else {
        status.value = await window.workpack.disconnectLinear()
        remember.value = false
        message.value = '已断开连接'
      }
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : '操作失败，请重试。'
    } finally { operation.value = undefined }
  })
  await nextTick()
  if (action !== 'check') (keyField.value ?? checkButton.value)?.focus()
}

onMounted(load)
</script>

<template>
  <LinearProjects :removed="removed" v-if="browsing && status?.state === 'connected'" :workspace="status.identity.workspace" :workspace-id="status.identity.workspaceId"
    v-model:dirty="dirty" :local-projects="projects" :open-local="openLocal"
    :busy="busy" :run="run" @back="backToConnection" />
  <section v-else class="news-section" aria-label="Linear 连接">
    <div class="news-section-head"><h3>只读连接</h3></div>
    <div class="news-card linear-settings">
      <template v-if="status?.state === 'connected'">
        <dl>
          <dt>工作空间</dt><dd>{{ status.identity.workspace }}</dd>
          <dt>账号</dt><dd>{{ status.identity.account }}</dd>
        </dl>
        <p>{{ status.remembered ? '已在这台电脑上记住连接。' : '退出 WorkPack 后自动断开。' }}</p>
        <div class="linear-actions">
          <button ref="browseButton" type="button" class="button primary" :disabled="busy" @click="browsing = true"><span>查看项目</span></button>
          <button ref="checkButton" type="button" :class="{ 'is-busy': operation === 'check' }" class="button secondary" :disabled="busy" @click="perform('check')">
            <span :key="String(operation === 'check')" class="button-label">{{ operation === 'check' ? '正在检查…' : '检查连接' }}</span>
          </button>
          <button type="button" :class="{ 'is-busy': operation === 'disconnect' }" class="button secondary" :disabled="busy" @click="perform('disconnect')"><span :key="String(operation === 'disconnect')" class="button-label">{{ operation === 'disconnect' ? '正在断开…' : '断开连接' }}</span></button>
        </div>
      </template>
      <template v-else-if="status?.state === 'idle'">
        <p>在 Linear 的「Security &amp; Access」中创建个人 API 密钥，只勾选读取权限。</p>
        <div class="linear-actions">
          <input ref="keyField" type="password" aria-label="个人 API 密钥" placeholder="个人 API 密钥" autocomplete="off"
            spellcheck="false" :disabled="busy" @keydown.enter="submitOnEnter($event, () => perform('connect'))">
          <button type="button" :class="{ 'is-busy': operation === 'connect' }" class="button primary" :disabled="busy" @click="perform('connect')">
            <span :key="String(operation === 'connect')" class="button-label">{{ operation === 'connect' ? '正在连接…' : '连接 Linear' }}</span>
          </button>
        </div>
        <label v-if="status.canRemember"><input v-model="remember" type="checkbox" :disabled="busy">在此电脑上记住连接</label>
        <p v-else>退出 WorkPack 后自动断开。</p>
      </template>
      <template v-else-if="status?.state === 'unreadable'">
        <p>无法解密这台电脑上保存的连接。断开后可重新连接，本地资料会保留。</p>
        <div class="linear-actions">
          <button type="button" class="button secondary" :disabled="busy" @click="load"><span>重试</span></button>
          <button type="button" :class="{ 'is-busy': operation === 'disconnect' }" class="button secondary" :disabled="busy" @click="perform('disconnect')"><span :key="String(operation === 'disconnect')" class="button-label">{{ operation === 'disconnect' ? '正在断开…' : '断开连接' }}</span></button>
        </div>
      </template>
      <button v-else-if="error" type="button" class="button secondary" @click="load"><span>重试</span></button>
      <p v-else role="status" class="inline-loading">正在读取本机连接…</p>
      <p v-if="message" role="status">{{ message }}</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
  </section>
</template>

<style scoped>
.linear-settings { display: grid; gap: var(--spacing-md); padding: var(--spacing-sm) var(--spacing-md); font-size: var(--font-body-sm); }
.linear-actions, .linear-settings label { display: flex; align-items: center; gap: var(--spacing-sm); }
.linear-actions input { flex: 1; }
.linear-settings label { width: fit-content; cursor: pointer; }
.linear-settings input[type="checkbox"] { margin: 0; }
.linear-settings dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--spacing-xs) var(--spacing-xl); }
.linear-settings dl, .linear-settings dd, .linear-settings p { margin: 0; overflow-wrap: anywhere; }
.linear-settings dd { font-weight: 500; }
.linear-settings dt, .linear-settings p { color: var(--color-ink-muted); }
.linear-settings [role="alert"] { color: var(--color-danger); }
</style>
