<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { effectiveUrgency, eventUrgencyText, urgencyText, type BusinessEvent, type Project, type ProjectOutput, type Item } from '../../../shared/model'
import { calendarTaskPreview, calendarChecklistHint, calendarFileRows, calendarMonthAgenda, calendarKinds, calendarLabel, calendarSearchDetails, calendarWeek, calendarWeeks, filterCalendarIndex, filterCalendarKinds, indexCalendar, offsetDay, offsetMonth, weekdays,
  type CalendarEntry, type CalendarEventDateField, type CalendarKindFilter, type CalendarTaskBatch, type CalendarView } from '../calendar'
import { vFadeOnChange, vSlideIndicator } from '../motion'
import CalendarTaskList from './CalendarTaskList.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ projects: readonly Project[]; outputs: readonly ProjectOutput[]; today: string; busy: boolean; toggleTask: (id: string, done: boolean, control: HTMLElement) => Promise<void> }>()
const emit = defineEmits<{
  project: [project: Project]
  event: [project: Project, event: BusinessEvent]
  locate: [project: Project, event: BusinessEvent, itemId: string]
  schedule: [project: Project, event: BusinessEvent, day: string]
  reschedule: [project: Project, event: BusinessEvent, field: CalendarEventDateField]
  addItem: [event: BusinessEvent]
  addTask: [item: Item]
  createEvent: [date: string, projectId: string]
  createProject: []
}>()
const view = defineModel<CalendarView>({ required: true })
const grid = ref<HTMLElement>()
const agenda = ref<HTMLElement>()
const monthPicker = ref<HTMLInputElement>()
const selected = computed(() => view.value.day || props.today)
const month = computed(() => selected.value.slice(0, 7))
const yearMonth = computed(() => `${Number(month.value.slice(0, 4))}年${Number(month.value.slice(5))}月`)
const weeks = computed(() => calendarWeeks(month.value))
const weekly = computed(() => view.value.mode === 'week')
const listMode = computed(() => view.value.mode === 'list')
const week = computed(() => calendarWeek(selected.value))
const shiftPeriod = (day: string, delta: number) => weekly.value ? offsetDay(day, delta * 7) : offsetMonth(day, delta)
const previousPeriod = computed(() => shiftPeriod(selected.value, -1))
const nextPeriod = computed(() => shiftPeriod(selected.value, 1))
const projectOptions = computed(() => {
  const names = new Map<string, number>()
  const customers = new Map<string, number>()
  for (const project of props.projects) {
    names.set(project.name, (names.get(project.name) ?? 0) + 1)
    const key = JSON.stringify([project.name, project.customer])
    customers.set(key, (customers.get(key) ?? 0) + 1)
  }
  return props.projects.map(project => {
    const sameName = (names.get(project.name) ?? 0) > 1
    const sameCustomer = (customers.get(JSON.stringify([project.name, project.customer])) ?? 0) > 1
    const detail = sameName ? [project.customer, sameCustomer ? project.id.slice(-8) : ''].filter(Boolean).join(' · ') : ''
    return { id: project.id, label: detail ? project.name + ' · ' + detail : project.name }
  })
})
const projectId = computed(() => view.value.projectId)
const onlyPending = computed(() => view.value.onlyPending)
const baseIndex = computed(() => indexCalendar(props.projects, props.today, projectId.value, onlyPending.value, props.outputs))
const searching = computed(() => Boolean(view.value.query.trim()))
const searchedIndex = computed(() => filterCalendarIndex(baseIndex.value, view.value.query))
const index = computed(() => filterCalendarKinds(searchedIndex.value, view.value.kind))
const undatedCount = computed(() => searchedIndex.value.days.get('')?.length ?? 0)
const matchCount = computed(() => index.value.dates.length + (index.value.days.get('')?.length ?? 0))
const onDay = (date: string) => index.value.days.get(date) ?? []
const monthAgenda = computed(() => calendarMonthAgenda(index.value, month.value))
const listFocusDay = computed(() => monthAgenda.value.find(group => group.day === selected.value)?.day ?? monthAgenda.value[0]?.day)
const agendaBatch = 20
const fileBatch = 12
const toggling = ref('')
const expansionScope = computed(() => JSON.stringify([selected.value, view.value.undated, view.value.query, projectId.value, onlyPending.value, view.value.kind, Boolean(view.value.pendingFileIds)]))
const expansion = computed<NonNullable<CalendarView['expansion']>>(() => view.value.expansion?.scope === expansionScope.value ? view.value.expansion :
  { scope: expansionScope.value, agendaLimit: agendaBatch, fileLimits: {} as Record<string, number> })
const agendaLimit = computed(() => expansion.value.agendaLimit)
const fileLimit = (id: string) => expansion.value.fileLimits[id] ?? fileBatch
const summaryKind = (entry: CalendarEntry) => view.value.kind === 'all' ? entry.kinds[0] : view.value.kind
const agendaTitle = computed(() => view.value.undated ? '未排期事项' : calendarLabel(selected.value))
// The grid still shows the whole period. Restrict just the agenda to the files in the clicked group.
const pendingFiles = computed(() => view.value.pendingFileIds ? new Set(view.value.pendingFileIds) : null)
const entries = computed(() => {
  const all = onDay(view.value.undated ? '' : selected.value)
  const ids = pendingFiles.value
  return ids ? all.filter(entry => entry.event?.items.some(item => ids.has(item.id))) : all
})
function limitForEvent(id: string) {
  const index = id ? entries.value.findIndex(entry => entry.event?.id === id) : -1
  return index < agendaLimit.value ? agendaLimit.value : (Math.floor(index / agendaBatch) + 1) * agendaBatch
}
// Keep the same checkbox mounted when completion sorts it into a later batch.
const renderedEntries = computed(() => entries.value.slice(0, limitForEvent(toggling.value)))
const previous = computed(() => index.value.dates.filter(date => date < selected.value).at(-1))
const next = computed(() => index.value.dates.find(date => date > selected.value))
const agendaKey = computed(() => [agendaTitle.value, projectId.value, onlyPending.value, view.value.kind, Boolean(pendingFiles.value)].join('|'))
const fileRows = computed(() => new Map(renderedEntries.value.map(entry => {
  const rows = calendarFileRows(entry, view.value.query)
  const ids = pendingFiles.value
  return [entry.id, ids ? rows.filter(row => ids.has(row.item.id)) : rows] as const
})))
const duplicateItemIds = computed(() => {
  const duplicates = new Set<string>()
  for (const entry of renderedEntries.value) {
    const seen = new Map<string, string>()
    for (const item of entry.event?.items ?? []) {
      const previous = seen.get(item.name)
      if (previous) { duplicates.add(previous); duplicates.add(item.id) }
      else seen.set(item.name, item.id)
    }
  }
  return duplicates
})

function update(changes: Partial<CalendarView>) {
  const keepGroup = 'expansion' in changes || 'mode' in changes
  view.value = { ...view.value, pendingFileIds: keepGroup ? view.value.pendingFileIds : undefined, ...changes }
}
function showAllDeadlines() {
  update({ pendingFileIds: undefined })
  void nextTick(() => agenda.value?.focus({ preventScroll: true }))
}
watch(() => props.projects, projects => {
  if (projectId.value && !projects.some(project => project.id === projectId.value)) update({ projectId: '' })
}, { immediate: true })
// Keep search outside the animation key so typing only scrolls the results.
watch([agendaKey, () => view.value.query], () => {
  if (agenda.value) agenda.value.scrollTop = 0
}, { flush: 'post' })

watch([month, () => view.value.query, projectId, onlyPending, () => view.value.kind], () => {
  if (listMode.value && grid.value) grid.value.scrollTop = 0
}, { flush: 'post' })
watch([selected, listMode], () => {
  if (!listMode.value) return
  const list = grid.value
  const row = list?.querySelector<HTMLElement>(`[data-date="${selected.value}"]`)
  if (!list || !row) return
  const bounds = list.getBoundingClientRect(), box = row.getBoundingClientRect()
  if (box.top < bounds.top) list.scrollTop += box.top - bounds.top
  else if (box.bottom > bounds.bottom) list.scrollTop += box.bottom - bounds.bottom
}, { flush: 'post' })
function navigateList(event: KeyboardEvent, day: string) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const days = monthAgenda.value.map(group => group.day)
  const position = days.indexOf(day)
  let target = ''
  if (event.key === 'ArrowDown') target = days[Math.min(position + 1, days.length - 1)]
  else if (event.key === 'ArrowUp') target = days[Math.max(position - 1, 0)]
  else if (event.key === 'Home') target = days[0]
  else if (event.key === 'End') target = days.at(-1) ?? ''
  else if (event.key === 'PageUp' || event.key === 'PageDown') {
    const shifted = event.shiftKey ? offsetMonth(day, event.key === 'PageUp' ? -12 : 12) : offsetMonth(day, event.key === 'PageUp' ? -1 : 1)
    if (shifted) target = index.value.dates.find(date => date.startsWith(shifted.slice(0, 7) + '-')) ?? shifted
  } else return
  event.preventDefault()
  if (target) {
    chooseDay(target, true)
    if (!index.value.dates.some(date => date.startsWith(target.slice(0, 7) + '-'))) {
      void nextTick(() => document.querySelector<HTMLElement>('.calendar-month')?.focus())
    }
  }
}
function visibleFiles(entry: CalendarEntry) {
  const rows = fileRows.value.get(entry.id) ?? []
  return rows.slice(0, fileLimit(entry.id))
}
async function moreFiles(entry: CalendarEntry) {
  const previous = fileLimit(entry.id)
  update({ expansion: { ...expansion.value, fileLimits: { ...expansion.value.fileLimits, [entry.id]: previous + fileBatch } } })
  await nextTick()
  const row = agenda.value?.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(entry.id)}"]`)
  row?.querySelectorAll<HTMLElement>('.calendar-file-name')[previous]?.focus()
}
async function moreAgenda() {
  const first = agendaLimit.value
  update({ expansion: { ...expansion.value, agendaLimit: first + agendaBatch } })
  await nextTick()
  agenda.value?.querySelectorAll<HTMLElement>('.calendar-entry-open')[first]?.focus()
}
function changeKind(kind: CalendarKindFilter) {
  update({ kind, undated: kind === 'all' ? view.value.undated : false })
}
function clearSearch() {
  update({ query: '' })
  void nextTick(() => document.querySelector<HTMLInputElement>('.calendar-search input')?.focus())
}
function chooseDay(day: string, focus = false) {
  if (!day) return
  update({ day, undated: false, selectedForScheduling: day })
  if (focus) void nextTick(() => grid.value?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus())
}
function chooseMonth(value: string) {
  if (!/^\d{4}-\d{2}$/.test(value)) return
  const [y, m] = value.split('-').map(Number)
  const [year, current] = month.value.split('-').map(Number)
  chooseDay(offsetMonth(selected.value, (y - year) * 12 + m - current))
}
function navigate(event: KeyboardEvent, day: string, weekday: number) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const steps: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: weekly.value ? -1 : -7, ArrowDown: weekly.value ? 1 : 7, Home: -weekday, End: 6 - weekday }
  const page = event.key === 'PageUp' ? -1 : event.key === 'PageDown' ? 1 : 0
  if (!page && !(event.key in steps)) return
  event.preventDefault()
  const target = !page ? offsetDay(day, steps[event.key])
    : event.shiftKey ? offsetMonth(day, page * 12) : shiftPeriod(day, page)
  chooseDay(target, true)
}
function expandTasks(itemId: string, batch: CalendarTaskBatch) {
  update({ expansion: { ...expansion.value, taskBatches: { ...expansion.value.taskBatches, [itemId]: batch } } })
}
async function changeTask(id: string, event: Event) {
  const control = event.target as HTMLInputElement
  const done = control.checked
  control.checked = !done
  const list = agenda.value
  const controlTop = control.getBoundingClientRect().top
  const entry = control.closest<HTMLElement>('.calendar-entry')
  const anchor = entry?.nextElementSibling?.querySelector<HTMLButtonElement>('.calendar-entry-open') ??
    entry?.previousElementSibling?.querySelector<HTMLButtonElement>('.calendar-entry-open')
  const anchorTop = anchor?.getBoundingClientRect().top
  const focused = document.activeElement === control
  toggling.value = entry?.dataset.eventId ?? ''
  try {
    await props.toggleTask(id, done, control)
    if (!list?.isConnected) return
    await revealEntry(toggling.value)
  } finally {
    toggling.value = ''
  }
  await nextTick()
  if (!list.isConnected) return
  if (control.isConnected && !control.disabled && document.activeElement === control) {
    // Finishing the last task can move its entry below all pending entries, and undoing it moves it back.
    const box = control.getBoundingClientRect()
    const bounds = list.getBoundingClientRect()
    if (box.top < bounds.top || box.bottom > bounds.bottom) {
      const top = Math.min(bounds.bottom - box.height, Math.max(bounds.top, controlTop))
      list.scrollTop += box.top - top
    }
  } else if (!control.isConnected || control.disabled) {
    if (!control.isConnected && anchor?.isConnected && anchorTop !== undefined) {
      list.scrollTop += anchor.getBoundingClientRect().top - anchorTop
    }
    if (focused && (document.activeElement === document.body || document.activeElement === control)) {
      const ownOpen = entry?.isConnected ? entry.querySelector<HTMLButtonElement>('.calendar-entry-open') : null
      const target = ownOpen ?? (anchor?.isConnected ? anchor : list)
      target.focus({ preventScroll: true })
    }
  }
}
async function revealEntry(eventId: string) {
  const limit = limitForEvent(eventId)
  if (limit > agendaLimit.value) {
    update({ expansion: { ...expansion.value, agendaLimit: limit } })
    await nextTick()
  }
  return agenda.value?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(eventId)}"]`)
}
async function entryButton(eventId: string) {
  return (await revealEntry(eventId))?.querySelector<HTMLElement>('.calendar-entry-open')
}
function focusAgendaTarget(target: HTMLElement | null | undefined) {
  if (!target || !agenda.value) return
  target.focus({ preventScroll: true })
  const box = target.getBoundingClientRect(), bounds = agenda.value.getBoundingClientRect()
  if (box.top < bounds.top) agenda.value.scrollTop += box.top - bounds.top
  else if (box.bottom > bounds.bottom) agenda.value.scrollTop += box.bottom - bounds.bottom
}
async function focusReschedule(eventId: string, field: CalendarEventDateField) {
  const entry = await revealEntry(eventId)
  focusAgendaTarget(entry?.querySelector<HTMLElement>(`[data-field="${field}"]`) ?? entry?.querySelector<HTMLElement>('.calendar-entry-open'))
}
async function focusCreatedItem(eventId: string, itemId?: string) {
  const entry = await revealEntry(eventId)
  const target = (itemId && entry?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(itemId)}"]`)) ||
    entry?.querySelector<HTMLElement>('.calendar-entry-open')
  focusAgendaTarget(target)
}
defineExpose({ focusCreatedItem, focusReschedule, entryButton })

function open(entry: CalendarEntry) {
  if (entry.event) emit('event', entry.project, entry.event)
  else emit('project', entry.project)
}
function priority(entry: CalendarEntry) {
  const level = entry.event ? effectiveUrgency(entry.event, entry.project) : entry.project.urgency
  if (!level || level === 'none') return ''
  return entry.event ? eventUrgencyText(entry.event, entry.project) : urgencyText(level)
}
const taskPreview = computed(() => {
  const query = view.value.query, today = props.today
  const cache = new WeakMap<CalendarEntry, ReturnType<typeof calendarTaskPreview>>()
  return (entry: CalendarEntry) => {
    let preview = cache.get(entry)
    if (!preview) { preview = calendarTaskPreview(entry, today, query); cache.set(entry, preview) }
    return preview
  }
})
function dayTitle(day: string) {
  const rows = onDay(day)
  const labels = rows.slice(0, 5).map(item => {
    const heading = [item.kinds.map(kind => calendarKinds[kind]).join('、'), item.event ? item.project.name : '', item.name,
      item.complete ? '已完成' : item.overdue ? '已逾期' : ''].filter(Boolean).join(' · ')
    return [heading, ...taskPreview.value(item).lines.map(line => '  ' + line)].join('\n')
  })
  if (rows.length > labels.length) labels.push(`另有 ${rows.length - labels.length} 项`)
  return [calendarLabel(day), ...labels].join('\n')
}
function shortDate(day: string) {
  return day.slice(0, 4) === month.value.slice(0, 4) ? calendarLabel(day).split('年')[1] : calendarLabel(day)
}
</script>

<template>
  <section class="page-section calendar-page">
    <div class="page-heading calendar-toolbar">
      <div class="calendar-controls">
        <h1>
          <button type="button" class="calendar-month" :aria-label="'选择月份，当前' + yearMonth" :title="yearMonth" @click="monthPicker?.showPicker()">
            {{ yearMonth }}<UiIcon name="chevron-down" />
          </button>
          <input ref="monthPicker" aria-label="年月" tabindex="-1" type="month" min="0001-01" max="9999-12"
            :value="month" @change="chooseMonth(($event.target as HTMLInputElement).value)">
        </h1>
        <button type="button" class="icon-button" :aria-label="weekly ? '上一周' : '上个月'" :disabled="!previousPeriod" @click="chooseDay(previousPeriod)"><UiIcon name="back" /></button>
        <button type="button" class="icon-button" :aria-label="weekly ? '下一周' : '下个月'" :disabled="!nextPeriod" @click="chooseDay(nextPeriod)"><UiIcon name="forward" /></button>
        <button type="button" class="button secondary calendar-today" @click="update({ day: '', undated: false, selectedForScheduling: today })">今天</button>
        <div class="segmented calendar-mode" v-slide-indicator role="group" aria-label="日历视图">
          <button type="button" aria-label="月视图" :aria-pressed="view.mode === 'month'" :class="{ active: view.mode === 'month' }" @click="update({ mode: 'month' })">月</button>
          <button type="button" aria-label="周视图" :aria-pressed="weekly" :class="{ active: weekly }" @click="update({ mode: 'week' })">周</button>
          <button type="button" aria-label="列表视图" :aria-pressed="listMode" :class="{ active: listMode }" @click="update({ mode: 'list' })">列表</button>
        </div>
      </div>
      <div class="calendar-filters">
        <select aria-label="日历项目" :value="projectId" @change="update({ projectId: ($event.target as HTMLSelectElement).value })">
          <option value="">全部项目</option>
          <option v-for="project in projectOptions" :key="project.id" :value="project.id">{{ project.label }}</option>
        </select>
        <label><input type="checkbox" :checked="onlyPending" @change="update({ onlyPending: !onlyPending })">只看未完成</label>
        <button v-if="projects.length" type="button" class="button primary" @click="emit('createEvent', view.undated ? '' : selected, projectId)">
          <UiIcon name="plus" />新建事项
        </button>
        <button v-else type="button" class="button primary" @click="emit('createProject')"><UiIcon name="plus" />新建项目</button>
      </div>
    </div>
    <div class="calendar-search-bar">
      <label class="filter-search calendar-search">
        <UiIcon name="search" />
        <input type="search" aria-label="搜索日历" placeholder="搜索事项、资料、待办或经办人"
          :value="view.query" @input="update({ query: ($event.target as HTMLInputElement).value })">
      </label>
      <select class="calendar-kind-filter" aria-label="日期类型" :value="view.kind"
        @change="changeKind(($event.target as HTMLSelectElement).value as CalendarKindFilter)">
        <option value="all">全部日期类型</option>
        <option value="deadline">资料截止</option>
        <option value="business">业务日期</option>
        <option value="target">目标完成</option>
        <option value="start">计划开始</option>
      </select>
      <button v-if="view.query" type="button" class="link calendar-search-clear" @click="clearSearch">清除搜索</button>
      <span v-if="searching" class="calendar-search-count" role="status">
        {{ view.kind !== 'all' ? (index.dates.length ? `匹配 ${index.dates.length} 个日期` : '当前类型没有匹配的日期') : matchCount ? `匹配 ${index.dates.length} 个日期 · 未排期 ${onDay('').length} 项` : '没有匹配的安排' }}
      </span>
    </div>
    <div class="calendar-body">
      <div class="calendar-month-panel">
        <div v-if="listMode" ref="grid" class="calendar-month-list" role="group" :aria-label="yearMonth + '安排列表'">
          <button v-for="group in monthAgenda" :key="group.day" type="button" class="calendar-list-day" :title="dayTitle(group.day)"
            :data-date="group.day" :class="{ selected: group.day === selected && !view.undated }"
            :aria-pressed="group.day === selected && !view.undated" :aria-current="group.day === today ? 'date' : undefined"
            :tabindex="group.day === listFocusDay ? 0 : -1"
            @keydown="navigateList($event, group.day)" @click="chooseDay(group.day)">
            <span class="calendar-list-date"><strong>{{ Number(group.day.slice(5, 7)) }}月{{ Number(group.day.slice(-2)) }}日</strong>
              <small>{{ group.day === today ? '今天' : '周' + weekdays[(new Date(group.day + 'T12:00:00').getDay() + 6) % 7] }}</small></span>
            <span class="calendar-list-preview">
              <span v-for="entry in group.preview" :key="entry.id" class="calendar-list-item">
                <span class="calendar-kind" :class="[summaryKind(entry), { overdue: entry.overdue, done: entry.complete }]">
                  {{ entry.complete ? '已完成' : entry.overdue ? '已逾期' : calendarKinds[summaryKind(entry)] }}
                </span>
                <span class="calendar-list-name">{{ entry.name }}<small v-if="entry.event"> · {{ entry.project.name }}</small></span>
                <small v-if="entry.files.length" class="calendar-list-gap" :title="entry.files[0].name + ' · ' + entry.files[0].gaps.join('、')">
                  {{ entry.files[0].name }} · {{ entry.files[0].gaps.slice(0, 2).join('、') }}{{ entry.files.length > 1 ? ' 等 ' + entry.files.length + ' 份' : '' }}
                </small>
                <small v-else-if="entry.event && !entry.event.items.length" class="calendar-list-gap">{{ calendarChecklistHint(entry, today) }}</small>
              </span>
              <small v-if="group.count > group.preview.length" class="calendar-list-rest">另有 {{ group.count - group.preview.length }} 项</small>
            </span>
            <span class="calendar-list-count">{{ group.count }} 项</span>
          </button>
          <div v-if="!monthAgenda.length" class="calendar-empty">
            <p>{{ searching ? '本月没有匹配的安排' : '本月暂无此类型的安排' }}</p>
            <button v-if="searching" type="button" class="link" @click="clearSearch">清除搜索</button>
            <button v-if="view.kind !== 'all'" type="button" class="link" @click="changeKind('all')">查看全部日期类型</button>
            <button v-if="onlyPending" type="button" class="link" @click="update({ onlyPending: false })">显示已完成</button>
            <button v-if="projectId" type="button" class="link" @click="update({ projectId: '' })">查看全部项目</button>
          </div>
        </div>
        <div v-else-if="weekly" ref="grid" class="calendar-week-list" role="group" aria-label="本周安排" v-fade-on-change="week[0]">
          <div v-for="(day, column) in week" :key="column" class="calendar-week-slot">
            <button v-if="day" type="button" class="calendar-day calendar-week-button" :data-date="day" :title="dayTitle(day)"
              :class="{ selected: day === selected }" :aria-pressed="day === selected"
              :aria-label="`${calendarLabel(day)}，周${weekdays[column]}，${onDay(day).length} 项`"
              :aria-current="day === today ? 'date' : undefined" :tabindex="day === selected ? 0 : -1"
              @keydown="navigate($event, day, column)" @click="chooseDay(day, true)">
              <span class="calendar-week-date">
                <strong>{{ Number(day.slice(5, 7)) }}月{{ Number(day.slice(-2)) }}日</strong>
                <small>周{{ weekdays[column] }}{{ day === today ? ' · 今天' : day.slice(0, 4) !== month.slice(0, 4) ? ' · ' + Number(day.slice(0, 4)) : '' }}</small>
              </span>
              <span class="calendar-week-events">
                <span v-for="entry in onDay(day).slice(0, 3)" :key="entry.id" class="calendar-week-entry">
                  <span class="calendar-kind" :class="[summaryKind(entry), { overdue: entry.overdue, done: entry.complete }]">
                    {{ entry.complete ? '已完成' : entry.overdue ? '已逾期' : calendarKinds[summaryKind(entry)] }}
                  </span>
                  <strong>{{ entry.name }}</strong>
                  <span v-if="entry.event" class="calendar-week-project">{{ entry.project.name }}{{ entry.event.owner ? ' · ' + entry.event.owner : '' }}</span>
                  <span v-if="entry.files.length" class="calendar-week-files">
                    {{ entry.files[0].name }}{{ entry.files.length > 1 ? ' 等 ' + entry.files.length + ' 份' : ' · ' + entry.files[0].gaps.join('、') }}
                  </span>
                </span>
              </span>
              <small v-if="onDay(day).length" class="calendar-week-count">{{ onDay(day).length }} 项</small>
            </button>
          </div>
        </div>
        <div v-else ref="grid" class="calendar-grid" role="grid" :aria-label="yearMonth" v-fade-on-change="month">
          <div class="calendar-weekdays" role="row">
            <span v-for="name in weekdays" :key="name" role="columnheader">周{{ name }}</span>
          </div>
          <div v-for="(week, row) in weeks" :key="row" class="calendar-week" role="row">
            <div v-for="(day, column) in week" :key="column" role="gridcell" :aria-selected="day === selected" class="calendar-cell">
              <button v-if="day" type="button" class="calendar-day" :data-date="day" :title="dayTitle(day)"
                :class="{ selected: day === selected, outside: !day.startsWith(month) }"
                :aria-label="`${calendarLabel(day)}，${onDay(day).length} 项`" :aria-current="day === today ? 'date' : undefined"
                :tabindex="day === selected ? 0 : -1" @keydown="navigate($event, day, column)" @click="chooseDay(day, true)">
                <span class="calendar-number"><span>{{ Number(day.slice(-2)) }}</span>
                  <small v-if="onDay(day).length > 1">{{ onDay(day).length }} 项</small>
                </span>
                <span v-for="entry in onDay(day).slice(0, 3)" :key="entry.id" class="calendar-mark"
                  :class="[summaryKind(entry), { overdue: entry.overdue, done: entry.complete }]">{{ entry.name }}</span>
                <span v-if="onDay(day).length === 1 && taskPreview(onDay(day)[0]).cell" class="calendar-day-preview">
                  {{ taskPreview(onDay(day)[0]).cell }}
                </span>
              </button>
            </div>
          </div>
        </div>
        <div class="calendar-key" aria-label="日历图例">
          <span class="deadline">资料截止</span><span class="business">业务日期</span><span class="target">项目计划</span><span class="done">已完成</span>
        </div>
      </div>
      <aside class="calendar-agenda" aria-label="日历清单">
        <div class="segmented" v-slide-indicator role="group" aria-label="日历清单范围">
          <button type="button" :aria-pressed="!view.undated" :class="{ active: !view.undated }" @click="update({ undated: false })">当日安排</button>
          <button type="button" :aria-pressed="view.undated" :class="{ active: view.undated }" @click="update({ undated: true, kind: 'all' })">未排期 {{ undatedCount }}</button>
        </div>
        <div class="calendar-agenda-heading" aria-live="polite">
          <h2>{{ agendaTitle }}</h2><span>{{ entries.length }} 项</span>
        </div>
        <div v-if="pendingFiles" class="calendar-pending-scope">
          <span>待处理分组</span>
          <button type="button" class="link" @click="showAllDeadlines">查看同日截止</button>
        </div>
        <div ref="agenda" class="calendar-agenda-list" v-fade-on-change="agendaKey" tabindex="-1">
          <div v-for="entry in renderedEntries" :key="entry.id" class="calendar-entry" :data-event-id="entry.event?.id" :data-entry-id="entry.id">
            <button type="button" class="calendar-entry-open" @click="open(entry)">
              <span v-if="entry.event" class="calendar-project"><UiIcon name="cube" />{{ entry.project.name }}{{ entry.event.owner ? ' · ' + entry.event.owner : '' }}</span>
              <strong>{{ entry.name }}</strong>
              <span class="calendar-status">
                <span v-for="kind in entry.kinds" :key="kind" class="tag" :class="kind">{{ calendarKinds[kind] }}</span>
                <span v-if="entry.overdue" class="overdue">已逾期</span>
                <span v-else-if="entry.complete" class="done">已完成</span>
                <span v-if="!entry.complete && priority(entry)" class="calendar-priority">{{ priority(entry) }}</span>
              </span>
              <small v-for="detail in calendarSearchDetails(entry, view.query)" :key="detail" class="calendar-match-detail">{{ detail }}</small>
            </button>
            <button v-if="view.undated && entry.event" type="button" class="button secondary small calendar-schedule"
              :aria-label="`安排日期：${entry.name}`" @click="emit('schedule', entry.project, entry.event, view.selectedForScheduling === selected ? selected : '')">
              <UiIcon name="event" />安排日期
            </button>
            <div v-if="entry.event && (entry.kinds.includes('deadline') || entry.kinds.includes('business'))" class="calendar-date-actions">
              <button v-if="entry.kinds.includes('deadline') && (view.kind === 'all' || view.kind === 'deadline')" type="button" data-field="deadline"
                :aria-label="`调整资料截止日期：${entry.name}`" :disabled="busy" @click="emit('reschedule', entry.project, entry.event, 'deadline')">调整截止</button>
              <button v-if="entry.kinds.includes('business') && (view.kind === 'all' || view.kind === 'business')" type="button" data-field="date"
                :aria-label="`调整业务日期：${entry.name}`" :disabled="busy" @click="emit('reschedule', entry.project, entry.event, 'date')">调整业务日期</button>
            </div>
            <template v-for="row in visibleFiles(entry)" :key="row.item.id">
              <p v-if="row.section" class="calendar-file-section">{{ row.section === 'matched' ? '匹配文件项' : '其他文件项' }}</p>
              <div class="calendar-file-tasks" role="group" :aria-label="row.item.name">
                <div class="calendar-file-heading">
                  <button type="button" class="calendar-file-name" :data-item-id="row.item.id" :aria-label="`定位文件项 ${row.index + 1}：${row.item.name}`"
                    @click="entry.event && emit('locate', entry.project, entry.event, row.item.id)">
                    <UiIcon name="file" /><span>{{ row.item.name }}</span><small v-if="duplicateItemIds.has(row.item.id)">第 {{ row.index + 1 }} 项</small>
                  </button>
                  <button type="button" class="calendar-add-task" :data-add-task-id="row.item.id" :disabled="busy"
                    :aria-label="`添加待办：${row.item.name}（第 ${row.index + 1} 项）`" title="添加待办" @click="emit('addTask', row.item)">
                    <UiIcon name="plus" />
                  </button>
                </div>
                <CalendarTaskList :item="row.item" :query="view.query" :batch="expansion.taskBatches?.[row.item.id]" :busy="busy"
                  @change="changeTask" @expand="expandTasks(row.item.id, $event)" />
                <small v-if="row.item.attachments.some(file => !file.exists)" class="calendar-file-warning">附件失效</small>
              </div>
            </template>
            <button v-if="(fileRows.get(entry.id)?.length ?? 0) > fileLimit(entry.id)" type="button"
              class="button secondary small calendar-more" @click="moreFiles(entry)">显示更多文件项</button>
            <div v-if="entry.event && !entry.event.items.length" class="calendar-no-files">
              <span>{{ calendarChecklistHint(entry, today) }}</span>
              <button type="button" class="button secondary small calendar-add-item" :disabled="busy"
                :aria-label="`添加文件项：${entry.name}`" @click="emit('addItem', entry.event!)"><UiIcon name="plus" />添加文件项</button>
            </div>
          </div>
          <button v-if="renderedEntries.length < entries.length" type="button" class="button secondary small calendar-more" @click="moreAgenda">显示更多（剩余 {{ entries.length - renderedEntries.length }} 项）</button>
          <p v-if="!entries.length" class="calendar-empty">{{ searching ? '当前范围没有匹配的安排' : view.undated ? '暂无未排期事项' : '当天暂无安排' }}</p>
        </div>
        <div v-if="(!view.undated || searching) && (previous || next)" class="calendar-adjacent">
          <button v-if="previous" type="button" class="link" aria-label="上一日程" :title="dayTitle(previous)" @click="chooseDay(previous, previous === index.dates[0])"><UiIcon name="back" />{{ shortDate(previous) }}</button>
          <button v-if="next" type="button" class="link" aria-label="下一日程" :title="dayTitle(next)" @click="chooseDay(next, next === index.dates.at(-1))">{{ shortDate(next) }}<UiIcon name="forward" /></button>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped src="./calendar.css"></style>
