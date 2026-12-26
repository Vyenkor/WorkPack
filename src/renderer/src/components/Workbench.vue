<script setup lang="ts">
import { formatDate, formatTimestamp } from '../date-format'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { compareDates, compareUrgency, urgencyText, effectiveUrgency, type DateUrgencySort, eventOverdue, gaps, projectOverdue, progress, projectComplete, type Project, type BusinessEvent, type Snapshot } from '../../../shared/model'
import { activityTime, overduePendingCount, recentActivity, summarizePending } from '../workbench'
import { workbenchSchedule } from '../agenda'
import { calendarKinds, calendarLabel, offsetDay } from '../calendar'
import { missingAttachmentCount } from '../../../shared/model'
import AttachmentHealth from './AttachmentHealth.vue'
import MotionNumber from './MotionNumber.vue'
import ProjectUrgency from './ProjectUrgency.vue'
import UiIcon from './UiIcon.vue'

defineOptions({ name: 'WorkbenchPage' })

const props = defineProps<{ busy: boolean; retryRecovery: (projectId: string) => Promise<void>; snapshot: Snapshot; currentProjects: Project[]; rows: { event: BusinessEvent; gaps: string[] }[]; today: string }>()
const emit = defineEmits<{ removed: []; project: [project: Project]; event: [project: Project, event: BusinessEvent]; pending: [label: string]; overdue: []; agenda: [day: string]; unplanned: [] }>()
const dateSort = defineModel<DateUrgencySort>('sort', { required: true })
const expanded = defineModel<boolean>('expanded', { required: true })
const schedule = computed(() => workbenchSchedule(props.currentProjects, props.today))
const agenda = computed(() => schedule.value.agenda)
const unplanned = computed(() => schedule.value.unplanned)
const tomorrow = computed(() => offsetDay(props.today, 1))
const projects = computed(() => props.currentProjects.map(project => {
  const pendingEvent = nextPendingEvent(project)
  const items = project.events.flatMap(event => event.items)
  const summary = progress(items)
  const overdue = projectOverdue(project, props.today)
  const deadlineOverdue = !!pendingEvent && eventOverdue(pendingEvent, props.today)
  return {
    project, pendingEvent, overdue, deadlineOverdue,
    sharedDeadline: !!pendingEvent?.deadline && pendingEvent.deadline === project.targetDate && deadlineOverdue === overdue,
    pendingUrgency: pendingEvent?.urgency && pendingEvent.urgency !== 'inherit' ? urgencyText(pendingEvent.urgency) : '',
    summary, count: summary.total ? `${summary.done}/${summary.total}` : '',
    missing: missingAttachmentCount(items), complete: projectComplete(project)
  }
}).sort((a, b) => dateSort.value === 'date' ? compareDates(a.project.targetDate, b.project.targetDate) : dateSort.value === 'urgency' ? compareUrgency(a.project.urgency, b.project.urgency) : Number(a.complete) - Number(b.complete)))
const root = ref<HTMLElement>()
const recoveries = computed(() => (props.snapshot.outputRecovery ?? []).map(row => ({
  ...row, active: props.snapshot.projects.some(project => project.id === row.id)
})))
const retrying = ref('')
async function retryProject(id: string, event: MouseEvent) {
  const origin = event.currentTarget as HTMLButtonElement
  retrying.value = id
  try { await props.retryRecovery(id) } finally { retrying.value = '' }
  await nextTick()
  if (!root.value?.isConnected || (document.activeElement !== document.body && document.activeElement !== origin)) return
  const target = origin.isConnected ? origin : root.value.querySelector<HTMLElement>('.recovery-notice button, .home-project')
  target?.focus({ preventScroll: true })
}
const columns = ref(4)
const visibleProjects = computed(() => expanded.value ? projects.value : projects.value.slice(0, columns.value * 2))
const activity = computed(() => recentActivity({ ...props.snapshot, projects: props.currentProjects }))
const pending = computed(() => summarizePending(props.rows))
const pendingFiles = computed(() => props.rows.filter(row => row.gaps.length).length)
const overdueFiles = computed(() => overduePendingCount(props.rows, props.today))
const now = ref(Date.now())
function nextPendingEvent(project: Project) {
  let next: BusinessEvent | undefined
  let priority: BusinessEvent | undefined
  for (const event of project.events) {
    if (!event.items.some(item => gaps(item).length > 0)) continue
    if (event.deadline && (!next?.deadline || event.deadline < next.deadline)) next = event
    if ((event.urgency === 'urgent' || event.urgency === 'high') &&
        (!priority || compareUrgency(event.urgency, effectiveUrgency(priority, project)) < 0)) priority = event
  }
  return next ?? priority
}
let timer: number
const resize = new ResizeObserver(([entry]) => {
  const style = getComputedStyle(entry.target)
  const gap = parseFloat(style.columnGap)
  columns.value = Math.max(1, Math.min(4, Math.floor((entry.contentRect.width + gap) / (240 + gap))))
})
onMounted(() => {
  resize.observe(root.value!)
  timer = window.setInterval(() => { now.value = Date.now() }, 60000)
})
onBeforeUnmount(() => { resize.disconnect(); window.clearInterval(timer) })
</script>

<template>
  <section ref="root" class="page-section home-page" aria-label="工作台">
    <section v-if="recoveries.length" aria-label="产出版本恢复">
      <div v-for="project in recoveries" :key="project.id" class="warning-banner recovery-notice">
        <UiIcon name="warning" />
        <span>
          <strong>{{ project.name }} · 产出保存中断</strong>
          <span>{{ project.active ? '请检查原项目文件夹和版本库，再恢复到上次成功保存的状态。' : '请先在「已移除」中恢复此项目。' }}</span>
          <small :title="project.folder">{{ project.folder }}</small>
        </span>
        <button v-if="project.active" type="button" :class="{ 'is-busy': retrying === project.id }" class="button secondary small" :disabled="busy"
          :aria-label="'重试恢复：' + project.name" @click="retryProject(project.id, $event)"><span :key="String(retrying === project.id)" class="button-label">{{ retrying === project.id ? '正在恢复…' : '重试恢复' }}</span></button>
        <button v-else type="button" class="button secondary small" :disabled="busy" @click="emit('removed')"><span>查看已移除</span></button>
      </div>
    </section>
    <section v-if="agenda" class="home-agenda" aria-label="近期安排">
      <button type="button" class="home-agenda-date" @click="emit('agenda', agenda.day)">
        <span class="home-agenda-heading">
          <UiIcon name="event" /><strong>{{ agenda.day === today ? '今日安排' : '近期安排' }}</strong>
          <span>{{ agenda.count }} 项未完成</span>
        </span>
        <time :datetime="agenda.day">{{ calendarLabel(agenda.day) }}</time>
      </button>
      <div class="home-agenda-entries">
        <button v-for="entry in agenda.entries" :key="entry.id" type="button" class="home-agenda-entry"
          :title="[entry.name, entry.event ? entry.project.name : '', entry.kinds.map(kind => calendarKinds[kind]).join('、')].filter(Boolean).join(' · ')"
          @click="entry.event ? emit('event', entry.project, entry.event) : emit('project', entry.project)">
          <strong>{{ entry.name }}</strong>
          <small>{{ entry.event ? entry.project.name + ' · ' : '' }}{{ entry.kinds.map(kind => calendarKinds[kind]).join('、') }}</small>
        </button>
      </div>
    </section>
    <section v-if="unplanned" class="home-unplanned" aria-label="未排期安排">
      <button type="button" class="home-agenda-date home-unplanned-link" @click="emit('unplanned')">
        <span class="home-agenda-heading"><UiIcon name="clock" /><strong>未排期</strong><span>{{ unplanned.count }} 项未完成</span></span>
      </button>
      <div class="home-agenda-entries">
        <button v-for="entry in unplanned.entries" :key="entry.id" type="button"
          class="home-agenda-entry home-unplanned-preview" :title="entry.name + ' · ' + entry.project.name"
          @click="entry.event && emit('event', entry.project, entry.event)">
          <span><strong>{{ entry.name }}</strong> <small>· {{ entry.project.name }}</small></span>
        </button>
      </div>
    </section>
    <div class="page-heading">
      <div class="title-with-count"><h2>项目进度</h2><span v-if="projects.length" class="count-badge"><MotionNumber :value="projects.length" mode="roll" /></span></div>
      <label v-if="currentProjects.length > 1 && currentProjects.some(p => p.targetDate || (p.urgency && p.urgency !== 'none'))" class="date-sort"><select v-model="dateSort" aria-label="工作台排序"><option value="default">默认排序</option><option value="date">按目标日期排序</option><option value="urgency">按紧急程度排序</option></select></label>
      <button v-if="projects.length > columns * 2" class="link" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? '收起' : '查看全部' }}</button>
    </div>
    <div v-if="projects.length" class="home-projects" :class="{ balanced: columns === 3 && projects.length === 4 }">
      <button v-for="{ project, summary, count, complete, missing, pendingEvent, pendingUrgency, sharedDeadline, overdue, deadlineOverdue } in visibleProjects" :key="project.id" type="button"
        class="home-project" :title="project.name" @click="emit('project', project)">
        <span class="home-project-heading">
          <strong class="home-project-name">{{ project.name }}</strong>
          <ProjectUrgency :level="project.urgency" />
        </span>
        <span class="home-progress" role="img" :aria-label="count ? `待办进度 ${summary.percent}%，已完成 ${count}` : '暂无待办'"
          :title="count ? '已完成 ' + count : '暂无待办'">
          <span class="progress-ring" :class="{ complete }">
            <svg viewBox="0 0 100 100" aria-hidden="true" fill="none" stroke-width="8">
              <circle cx="50" cy="50" r="45" stroke="var(--color-status-na-soft)" />
              <circle v-if="count && summary.percent" class="progress-arc" cx="50" cy="50" r="45" pathLength="100"
                transform="rotate(-90 50 50)" stroke="currentColor" stroke-linecap="round"
                stroke-dasharray="100" :stroke-dashoffset="100 - summary.percent" />
            </svg>
            <strong v-if="count"><MotionNumber :value="summary.percent" />%</strong>
            <strong v-else>—</strong>
          </span>
          <span v-if="count && count.length <= 5" class="home-progress-count">{{ count }}</span>
        </span>
        <span class="home-project-info">
          <span v-if="pendingEvent" class="home-deadline">
            <span class="home-event-heading">
              <span class="home-event-name" :title="pendingEvent.name">{{ pendingEvent.name }}</span>
              <span v-if="pendingUrgency" class="home-event-urgency">{{ pendingUrgency }}</span>
            </span>
            <time v-if="pendingEvent.deadline" :datetime="pendingEvent.deadline"
              :title="sharedDeadline ? '项目目标与资料截止同日' : '资料截止'"
              :class="{ overdue: deadlineOverdue, soon: pendingEvent.deadline === today || pendingEvent.deadline === tomorrow }">
              <UiIcon name="event" />截止 {{ formatDate(pendingEvent.deadline, today) }}<span v-if="deadlineOverdue">已逾期</span>
            </time>
          </span>
          <span v-else-if="complete && count" class="home-project-done"><UiIcon name="check" />待办已完成</span>
          <span v-else class="home-project-summary">{{ count ? '已完成 ' + count : '暂无待办' }}</span>
          <time v-if="project.targetDate && !sharedDeadline" :datetime="project.targetDate" :class="{ overdue }">
            <UiIcon name="event" />目标 {{ formatDate(project.targetDate, today) }}<span v-if="overdue">已逾期</span>
          </time>
          <time v-else-if="!project.targetDate && project.plannedStart" :datetime="project.plannedStart">
            <UiIcon name="event" />开始 {{ formatDate(project.plannedStart, today) }}
          </time>
          <AttachmentHealth :count="missing" />
        </span>
      </button>
    </div>
    <div v-else class="empty"><UiIcon name="cube" class="empty-icon" /><h3>{{ snapshot.projects.length ? '项目均已归档' : '暂无项目' }}</h3></div>
    <div v-if="projects.length" class="workbench-panels">
      <section aria-label="最近动态">
        <h2>最近动态</h2>
        <button v-for="entry in activity" :key="entry.id" class="activity-row"
          @click="entry.event ? emit('event', entry.project, entry.event) : emit('project', entry.project)">
          <span class="activity-icon" :class="entry.icon"><UiIcon :name="entry.icon" /></span>
          <span class="activity-text">
            <strong :title="entry.title">{{ entry.title }}</strong>
            <small v-if="entry.event">{{ entry.project.name }} · {{ entry.event.name }}</small>
          </span>
          <time :datetime="new Date(entry.at).toISOString()" :title="formatTimestamp(entry.at)">{{ activityTime(entry.at, now) }}</time>
        </button>
        <p v-if="!activity.length" class="workbench-empty">暂无动态</p>
      </section>
      <section class="overview-panel" aria-label="待办概览">
        <div class="overview-heading">
          <h2>待办概览</h2>
          <button v-if="overdueFiles" type="button" class="overview-overdue" @click="emit('overdue')">已逾期 {{ overdueFiles }} 份</button>
        </div>
        <button v-for="group in pending" :key="group.label" class="overview-row" @click="emit('pending', group.label)">
          <span>{{ group.label }}</span><strong><MotionNumber :value="group.count" mode="roll" /></strong>
          <span class="progress-track"><i :style="{ width: (group.count / pendingFiles * 100) + '%' }"></i></span>
        </button>
        <p v-if="pending.length" class="overview-total">共 {{ pendingFiles }} 份待处理文件</p>
        <p v-else class="workbench-empty">暂无待办</p>
      </section>
    </div>
  </section>
</template>
