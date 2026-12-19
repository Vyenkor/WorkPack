<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { compareDates, eventOverdue, gaps, localDateInput, projectOverdue, progress, projectComplete, type Project, type BusinessEvent, type Snapshot } from '../../../shared/model'
import { activityTime, recentActivity, summarizePending } from '../workbench'
import MotionNumber from './MotionNumber.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ snapshot: Snapshot; rows: { gaps: string[] }[] }>()
const emit = defineEmits<{ project: [project: Project]; event: [project: Project, event: BusinessEvent]; pending: [label: string] }>()
const dateSort = ref(false)
const projects = computed(() => props.snapshot.projects.map(project => ({
  project, summary: progress(project.events.flatMap(event => event.items)), complete: projectComplete(project)
})).sort((a, b) => dateSort.value ? compareDates(a.project.targetDate, b.project.targetDate) : Number(a.complete) - Number(b.complete)))
const expanded = ref(false)
const root = ref<HTMLElement>()
const columns = ref(4)
const visibleProjects = computed(() => expanded.value ? projects.value : projects.value.slice(0, columns.value * 2))
const activity = computed(() => recentActivity(props.snapshot))
const pending = computed(() => summarizePending(props.rows))
const pendingFiles = computed(() => props.rows.filter(row => row.gaps.length).length)
const now = ref(Date.now())
const today = computed(() => { void now.value; return localDateInput() })
function nextDeadline(project: Project) { return project.events.filter(event => event.deadline && event.items.some(item => gaps(item).length > 0)).sort((a,b) => compareDates(a.deadline,b.deadline))[0] }
let timer: number
let midnightTimer: number
function refreshCalendar() {
  now.value = Date.now()
  window.clearTimeout(midnightTimer)
  const midnight = new Date(); midnight.setHours(24, 0, 0, 0)
  midnightTimer = window.setTimeout(refreshCalendar, midnight.getTime() - Date.now() + 20)
}
const resize = new ResizeObserver(([entry]) => {
  const style = getComputedStyle(entry.target)
  const gap = parseFloat(style.columnGap)
  columns.value = Math.max(1, Math.min(4, Math.floor((entry.contentRect.width + gap) / (240 + gap))))
})
onMounted(() => {
  refreshCalendar()
  window.addEventListener('focus', refreshCalendar)
  resize.observe(root.value!)
  timer = window.setInterval(() => { now.value = Date.now() }, 60000)
})
onBeforeUnmount(() => { resize.disconnect(); window.clearInterval(timer); window.clearTimeout(midnightTimer); window.removeEventListener('focus', refreshCalendar) })
</script>

<template>
  <section ref="root" class="page-section home-page" aria-label="工作台">
    <div class="page-heading">
      <div class="title-with-count"><h2>项目进度</h2><span v-if="projects.length" class="count-badge">{{ projects.length }}</span></div>
      <label class="date-sort"><input type="checkbox" v-model="dateSort">按目标日期排序</label>
      <button v-if="projects.length > columns * 2" class="link" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? '收起' : '查看全部' }}</button>
    </div>
    <div v-if="projects.length" class="home-projects">
      <button v-for="{ project, summary, complete } in visibleProjects" :key="project.id" type="button"
        class="home-project" :title="project.name" @click="emit('project', project)">
        <span class="progress-ring" :class="{ complete }">
          <svg viewBox="0 0 100 100" aria-hidden="true" fill="none" stroke-width="8">
            <circle cx="50" cy="50" r="45" stroke="var(--color-status-na-soft)" />
            <circle v-if="summary.percent" class="progress-arc" cx="50" cy="50" r="45" pathLength="100"
              transform="rotate(-90 50 50)" stroke="currentColor" stroke-linecap="round"
              stroke-dasharray="100" :stroke-dashoffset="100 - summary.percent" />
          </svg>
          <strong><MotionNumber :value="summary.percent" />%</strong>
        </span>
        <strong class="home-project-name">{{ project.name }}</strong>
        <small v-if="project.targetDate || project.plannedStart" :class="{ overdue: projectOverdue(project, today) }">{{ project.targetDate ? '目标 ' + project.targetDate : '开始 ' + project.plannedStart }}{{ projectOverdue(project, today) ? ' · 已逾期' : '' }}</small>
        <small v-if="nextDeadline(project)" :class="{ overdue: eventOverdue(nextDeadline(project)!, today) }">截止 {{ nextDeadline(project)!.deadline }}{{ eventOverdue(nextDeadline(project)!, today) ? " · 已逾期" : "" }}</small>
        <small>{{ summary.total ? `已完成 ${summary.done} 项，共 ${summary.total} 项` : '暂无待办' }}</small>
      </button>
    </div>
    <div v-else class="empty"><UiIcon name="cube" class="empty-icon" /><h3>暂无项目</h3></div>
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
          <time :datetime="new Date(entry.at).toISOString()" :title="new Date(entry.at).toLocaleString('zh-CN')">{{ activityTime(entry.at, now) }}</time>
        </button>
        <p v-if="!activity.length" class="workbench-empty">暂无动态</p>
      </section>
      <section class="overview-panel" aria-label="待办概览">
        <h2>待办概览</h2>
        <button v-for="group in pending" :key="group.label" class="overview-row" @click="emit('pending', group.label)">
          <span>{{ group.label }}</span><strong>{{ group.count }}</strong>
          <span class="progress-track"><i :style="{ width: (group.count / pendingFiles * 100) + '%' }"></i></span>
        </button>
        <p v-if="pending.length" class="overview-total">共 {{ pendingFiles }} 份待处理文件</p>
        <p v-else class="workbench-empty">暂无待办</p>
      </section>
    </div>
  </section>
</template>
