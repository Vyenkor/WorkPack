<script setup lang="ts">
import { submitOnEnter } from '../keyboard'
import { confirmUnsaved } from '../confirm-unsaved'
import { computed, nextTick, onMounted, ref } from 'vue'
import { linearDateLabel, type LinearCustomer, type LinearProject } from '../../../shared/linear'
import { urgencyLabels, type Project, type RemovedRecord } from '../../../shared/model'
import UiIcon from './UiIcon.vue'
import LinearProjectImport from './LinearProjectImport.vue'

const props = defineProps<{
  removed: RemovedRecord[]
  workspace: string; workspaceId: string; localProjects: Project[]; busy: boolean
  openLocal: (id: string) => Promise<void>
  run: (action: () => Promise<void>) => Promise<void>
}>()
defineEmits<{ back: [] }>()
const dirty = defineModel<boolean>('dirty', { required: true })
const importing = ref(false)
const importButton = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const searchField = ref<HTMLInputElement>()
const back = ref<HTMLButtonElement>()
const term = ref('')
const search = ref('')
const projects = ref<LinearProject[]>([])
const customers = ref<LinearCustomer[]>([])
const selected = ref<LinearProject>()
const linked = computed(() => props.localProjects.find(row =>
  row.linear?.workspaceId === props.workspaceId && row.linear.externalId === selected.value?.id))
const removedProjects = computed(() => props.removed.filter(row => row.kind === 'project'))
const removedLink = computed(() => removedProjects.value.find(row =>
  row.linear?.workspaceId === props.workspaceId && row.linear.externalId === selected.value?.id))
const nextProject = ref<string | null>(null)
const nextCustomer = ref<string | null>(null)
const seenProjects = new Set<string>()
const seenCustomers = new Set<string>()
type Read = 'search' | 'more' | 'customers'
const loading = ref<Read>()
const failed = ref<Read>()
const error = ref('')
const cancelling = ref(false)

function repeatedNames(rows: { name: string }[]) {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const row of rows) {
    if (seen.has(row.name)) repeated.add(row.name)
    seen.add(row.name)
  }
  return repeated
}
const sameProjects = computed(() => repeatedNames(projects.value))
const sameCustomers = computed(() => repeatedNames(customers.value))

function mergePage<T extends { id: string }>(previous: T[], incoming: T[], next: string | null, seen: Set<string>) {
  if (next && seen.has(next)) throw new Error('Linear 重复返回了同一页，请重新读取。')
  if (next) seen.add(next)
  const rows = new Map(previous.map(item => [item.id, item]))
  for (const row of incoming) rows.set(row.id, row)
  return [...rows.values()]
}

async function read(action: Read) {
  if (props.busy || loading.value) return
  loading.value = action
  failed.value = undefined
  error.value = ''
  if (action === 'search') {
    search.value = term.value.trim()
    projects.value = []
    nextProject.value = null
    seenProjects.clear()
  }
  const before = projects.value.length
  await props.run(async () => {
    try {
      if (action === 'customers') {
        const page = await window.workpack.linearCustomers({ projectId: selected.value!.id, after: nextCustomer.value })
        customers.value = mergePage(customers.value, page.items, page.next, seenCustomers)
        nextCustomer.value = page.next
      } else {
        const page = await window.workpack.linearProjects({ search: search.value, after: nextProject.value })
        projects.value = mergePage(projects.value, page.items, page.next, seenProjects)
        nextProject.value = page.next
      }
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '暂时无法读取 Linear。'
      failed.value = action
    } finally { loading.value = undefined; cancelling.value = false }
  })
  await nextTick()
  if (failed.value) panel.value?.querySelector<HTMLButtonElement>('.retry')?.focus()
  else if (action === 'search') searchField.value?.focus()
  else if (action === 'more') (panel.value?.querySelectorAll<HTMLButtonElement>('.linear-project-row')[before] ?? searchField.value)?.focus()
  else back.value?.focus()
}

async function preview(project: LinearProject) {
  selected.value = project
  customers.value = []
  nextCustomer.value = null
  seenCustomers.clear()
  await read('customers')
}

async function cancelImport() {
  if (dirty.value && !await confirmUnsaved(['Linear 项目导入的勾选与填写'], message => { error.value = message })) return
  dirty.value = false
  importing.value = false
  await nextTick()
  importButton.value?.focus()
}
async function list() {
  const id = selected.value?.id
  selected.value = undefined
  error.value = ''
  failed.value = undefined
  await nextTick()
  panel.value?.querySelector<HTMLButtonElement>(`[data-linear-id="${id}"]`)?.focus()
}

async function cancel() {
  cancelling.value = true
  try { await window.workpack.cancelLinearRead() }
  catch { cancelling.value = false }
}

onMounted(() => read('search'))
</script>

<template>
  <section ref="panel" class="news-section linear-projects" aria-label="Linear 项目">
    <div class="news-section-head linear-tools">
      <button ref="back" type="button" class="back-button" :disabled="busy" @click="importing ? cancelImport() : selected ? list() : $emit('back')">
        <UiIcon name="back" />{{ importing ? '返回预览' : selected ? '返回项目列表' : '返回连接' }}
      </button>
      <h3>{{ workspace }}</h3>
    </div>
    <template v-if="!selected">
      <div class="linear-tools">
        <label class="filter-search"><UiIcon name="search" /><input ref="searchField" v-model="term" type="search" aria-label="搜索 Linear 项目" placeholder="搜索项目名称"
          maxlength="200" :disabled="busy" @keydown.enter="submitOnEnter($event, () => read('search'))"></label>
        <button type="button" class="button secondary" :disabled="busy" @click="read('search')"><span>搜索</span></button>
      </div>
      <div v-if="projects.length" class="news-card">
        <button v-for="project in projects" :key="project.id" type="button" class="linear-project-row"
          :data-linear-id="project.id" :disabled="busy" @click="preview(project)">
          <span><strong>{{ project.name }}</strong><small>{{ project.lead?.displayName || '未设负责人' }}<template v-if="sameProjects.has(project.name)"> · {{ project.id.slice(-8) }}</template></small></span>
          <span>{{ project.status.name }}</span>
          <span>{{ project.targetDate ? linearDateLabel(project.targetDate, project.targetDateResolution) : '未设目标日期' }}</span>
        </button>
      </div>
      <div v-else-if="!loading && !error" role="status" class="empty compact"><UiIcon name="search" class="empty-icon" /><h3>{{ search ? '没有找到匹配的项目' : '没有可读取的项目' }}</h3></div>
      <button v-if="nextProject && !loading && !failed" type="button" class="button secondary" :disabled="busy" @click="read('more')"><span>加载更多项目</span></button>
    </template>
    <LinearProjectImport :removed="removedProjects" v-else-if="importing" :project="selected" :workspace-id="workspaceId" :projects="localProjects"
      :customers="customers" :customers-incomplete="Boolean(nextCustomer || failed === 'customers')" :busy="busy" :run="run" :open-local="openLocal" @cancel="cancelImport" @dirty="dirty = $event" />
    <div v-else class="news-card linear-preview">
      <div class="news-section-head linear-tools">
        <h3>{{ selected.name }}</h3>
        <button v-if="linked" type="button" class="button secondary" :disabled="busy"
          @click="run(() => openLocal(linked!.id))"><span>查看本地项目</span></button>
        <span v-else-if="removedLink" role="status">已关联「{{ removedLink.name }}」，请先从「已移除」恢复。</span>
        <button v-else ref="importButton" type="button" class="button primary" :disabled="busy" @click="importing = true"><span>导入项目</span></button>
      </div>
      <dl>
        <dt>来源状态</dt><dd>{{ selected.status.name }}</dd>
        <dt>负责人</dt><dd>{{ selected.lead?.displayName || '未设置' }}</dd>
        <dt>紧急程度</dt><dd>{{ urgencyLabels[selected.urgency] }}</dd>
        <dt>计划开始</dt><dd>{{ linearDateLabel(selected.startDate, selected.startDateResolution) }}</dd>
        <dt>目标完成</dt><dd>{{ linearDateLabel(selected.targetDate, selected.targetDateResolution) }}</dd>
        <dt>来源说明</dt><dd>{{ selected.description || '暂无说明' }}</dd>
        <dt>项目链接</dt><dd>{{ selected.url }}</dd>
        <dt>关联客户</dt><dd>
          <p v-for="customer in customers" :key="customer.id" :title="customer.id">{{ customer.name }}<template v-if="sameCustomers.has(customer.name)"> · {{ customer.id.slice(-8) }}</template></p>
          <span v-if="!customers.length && !loading && !failed && !nextCustomer">暂无可读取的关联客户</span>
          <button v-if="nextCustomer && !loading && !failed" type="button" class="link" :disabled="busy" @click="read('customers')">加载更多客户</button>
        </dd>
      </dl>
    </div>
    <div v-if="loading" class="linear-tools">
      <p role="status" class="inline-loading">{{ loading === 'customers' ? '正在读取客户关联…' : '正在读取项目…' }}</p>
      <button type="button" class="link" :disabled="cancelling" @click="cancel">取消读取</button>
    </div>
    <div v-else-if="!importing && error && failed" class="linear-tools">
      <p role="alert">{{ failed === 'customers' ? '客户关联未读完。' : '' }}{{ error }}</p>
      <button type="button" class="link retry" :disabled="busy" @click="read(failed)">重试</button>
    </div>
  </section>
</template>

<style scoped>
.linear-projects { min-width: 0; font-size: var(--font-body-sm); }
.linear-tools { display: flex; align-items: center; gap: var(--spacing-sm); }
.linear-projects > .button { justify-self: start; }
.linear-tools input { flex: 1; }
.linear-tools button { flex-shrink: 0; }
.linear-project-row { display: grid; align-items: center; gap: var(--spacing-sm); grid-template-columns: minmax(0, 1fr) 116px 124px; width: 100%; padding: var(--spacing-sm) var(--spacing-md); text-align: left; }
.linear-project-row + .linear-project-row { border-top: 1px solid var(--color-hairline); }
.linear-project-row:not(:disabled):hover { background: var(--color-surface-hover); }
.linear-project-row:focus-visible { outline-offset: -3px; }
.linear-project-row span:first-child { display: grid; gap: var(--spacing-xxs); }
.linear-project-row strong { font-weight: 500; }
.linear-project-row small { font-size: var(--font-caption); }
.linear-project-row small, .linear-projects dt, .linear-projects [role="status"] { color: var(--color-ink-muted); }
.linear-projects [role="alert"] { color: var(--color-danger); }
.linear-projects h3, .linear-projects p, .linear-project-row span, .linear-projects dd { overflow-wrap: anywhere; margin: 0; }
.linear-preview { padding: var(--spacing-sm) var(--spacing-md); user-select: text; }
.linear-preview dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--spacing-xs) var(--spacing-lg); margin: var(--spacing-sm) 0 0; }
.linear-preview dd { white-space: pre-wrap; }
</style>
