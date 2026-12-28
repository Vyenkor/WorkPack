<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { withCheckedOutputs, withTaskCompletion } from './snapshot-updates'
import { isImeKey } from './keyboard'
import { confirmUnsaved } from './confirm-unsaved'
import { LicenseDetails, LinearSettings, ReleaseNotes, SoftwareUpdate, WorkspaceBackup } from './components/workspace-panels'
import type { UpdatePreferences, UpdateState } from '../../shared/software-update'
import ActionMenu from './components/ActionMenu.vue'
import ActionConfirmation from './components/ActionConfirmation.vue'
import AttachmentHealth from './components/AttachmentHealth.vue'
import LinearIssues from './components/LinearIssues.vue'
import LinearIssueSource from './components/LinearIssueSource.vue'
import LinearProjectSource from './components/LinearProjectSource.vue'
import CalendarPage from './components/CalendarPage.vue'
import { calendarRescheduleInput, filterCalendarIndex, indexCalendar, initialCalendarView, pendingCalendarDestination, projectCalendarDestination, type CalendarEventDateField, type CalendarView } from './calendar'
import RemovedRecords from './components/RemovedRecords.vue'
import RetainedCopies from './components/RetainedCopies.vue'
import ItemChecklist from './components/ItemChecklist.vue'
import DoneCheck from './components/DoneCheck.vue'
import DraftInbox from './components/DraftInbox.vue'
import { projectFilterOptions } from './project-filter-options'
import GlobalSearch from './components/GlobalSearch.vue'
import type { GlobalSearchResult } from '../../shared/global-search'
import { canSaveDraftDirectly, draftRows } from './draft-inbox'
import { templateFileHealth, templateHealthLabels, type TemplateHealthFilter } from './template-health'
import { matchesSearchTerms, normalizeSearchText, searchTerms } from '../../shared/search-text'
import { compareNames, type NameDirection } from './name-sort'
import { templateLibrary, type TemplateSort } from './template-library'
import TemplateLibraryHead from './components/TemplateLibraryHead.vue'
import { matchesProjectMatter } from './project-matter-search'
import MotionNumber from './components/MotionNumber.vue'
import NavIcon from './components/NavIcon.vue'
import SidebarNav from './components/SidebarNav.vue'
import { sidebarLabels, type SidebarPage } from './sidebar-order'
import ColumnGrip from './components/ColumnGrip.vue'
import ColumnFilter from './components/ColumnFilter.vue'
import ColumnOptions from './components/ColumnOptions.vue'
import { pendingColumnCounts } from './pending-counts'
import FileProgress from './components/FileProgress.vue'
import OutputLibraryPanel from './components/OutputLibraryPanel.vue'
import { useColumnWidths } from './column-widths'
import FilterSearch from './components/FilterSearch.vue'
import FilterSelect from './components/FilterSelect.vue'
import UiIcon from './components/UiIcon.vue'
import Workbench from './components/Workbench.vue'
import ViewTabs from './components/ViewTabs.vue'
import CustomerDirectory from './components/CustomerDirectory.vue'
import CustomerDetail from './components/CustomerDetail.vue'
import CustomerForm from './components/CustomerForm.vue'
import CustomerPicker from './components/CustomerPicker.vue'
import { customerContact, customerDirectory, newCustomerFilter, newCustomerView, type Customer, type CustomerFilter, type CustomerView } from './customers'
import { columnCounts } from './column-counts'
import EventDates from './components/EventDates.vue'
import ProjectUrgency from './components/ProjectUrgency.vue'
import workpackLogo from './assets/workpack-logo.png'
import { formatDate, formatTimestamp } from './date-format'
import { createProjectSummaryReader } from './project-list'
import { sortedProjectOptions } from './project-filter-options'
import { visibleVersionCount, outputDeleteLabel, buildOutputLibraryRows, defaultOutputLibraryFilters, outputDisplayBatch, outputEventOptions, outputLibraryActionState, type OutputSort, type OutputLibraryRow, type OutputGroupBy, type OutputListFocus } from './output-library'
import { motionEase, flipRows, highlightAddedRows, inertOnLeave, motionEnabled, motionPreference, nudge, pointerMotion, reducedMotion, setMotionPreference, type MotionPreference, vFadeOnChange, vSlideIndicator, token } from './motion'
import {
  formatOutputVersion,
  finalVersion,
  type ProjectOutput,
  compareUrgency,
  effectiveUrgency,
  eventOverdue,
  urgencyLevels,
  urgencyLabels,
  urgencyText,
  type Urgency,
  type EventUrgency,
  type DateUrgencySort,
  compareDates,
  projectOverdue,
  gaps,
  isSupportedDocumentName,
  defaultEditorPreference,
  defaultPendingFilter,
  groupPendingRows,
  localDateInput,
  matchesCompletionFilter,
  matchesProjectTargetDate,
  matchesPendingFilters,
  createPendingSearchIndex,
  linearIdentifierMatched,
  pendingKeywordTarget,
  progress,
  missingAttachmentCount,
  type CompletionFilter,
  type DetectedEditor,
  type EditSession,
  type EditorPreference,
  type ExternalLinkKind,
  type PendingFilterQuery,
  type PendingDeadlineFilter,
  type PendingGroupBy,
  type PendingViewState,
  type BusinessEvent,
  type Item,
  removalLabels, removalContextText,
  type RemovedRecord,
  type RemovalKind,
  type Project,
  type OutputVersion,
  type ResolveOutputVersionInput,
  type Snapshot,
  type StorageLocations,
  type Template
} from '../../shared/model'

type MainView = SidebarPage | 'project' | 'customer'
type SettingsTab = 'storage' | 'editors' | 'interface' | 'updates' | 'linear'
type PendingShortcut = { label: string; filter: PendingFilterQuery; kind?: 'overdue' }
type PageLocation = {
  view: MainView
  projectId: string | null
  libraryTab?: LibraryTab
  customerName?: string
  customerView?: CustomerView
  customerList?: CustomerFilter
  customerFocus?: string
  pendingShortcut?: PendingShortcut | null
  pendingView?: PendingViewState
  pendingFocusDate?: string
  projectScope?: ProjectScope
  scrollTop?: number
  calendar?: CalendarView
  agendaScrollTop?: number
  calendarListScrollTop?: number
}
type ModalName = 'customer' | 'linearIssues' | 'outputName' | 'outputTasks' | 'batchExport' | 'retainedCopies' | 'project' | 'event' | 'template' | 'category' | 'task' | 'item' | 'templateEdit' | 'news' | 'license' | 'settings' | null

const props = defineProps<{ workspaceNotice?: string }>()
const emit = defineEmits<{ workspaceChanged: [message: string] }>()
const emptySnapshot = (): Snapshot => ({ projects: [], templates: [], categories: [], pendingView: { filter: defaultPendingFilter(), groupBy: 'project' }, editSessions: [], outputs: [] })
const snapshot = shallowRef<Snapshot>(emptySnapshot())
// Keep archived files reachable from search, drafts and the library. Only daily views use this subset.
const currentProjects = computed(() => snapshot.value.projects.filter(project => !project.archivedAt))
const snapshotGeneration = ref(0)
const view = ref<MainView>('home')
const settingsTabs = [{ id: 'storage', label: '存储' }, { id: 'editors', label: '文档编辑器' }, { id: 'interface', label: '界面' }, { id: 'updates', label: '软件更新' }, { id: 'linear', label: 'Linear' }] as const
const motionOptions: { value: MotionPreference; label: string }[] = [{ value: 'system', label: '跟随系统' }, { value: 'reduce', label: '减少' }, { value: 'off', label: '关闭' }]
const settingsTab = ref<SettingsTab>('storage')
const editors = ref<DetectedEditor[]>([{ id: 'system', kind: 'system', name: '系统默认程序', executablePath: null, available: true, source: 'system' }])
const sortedEditors = computed(() => [
  ...editors.value.filter(editor => editor.available),
  ...editors.value.filter(editor => !editor.available)
])
const editorPreference = ref<EditorPreference>(defaultEditorPreference())
const sidebarCollapsed = ref(false)
const workspaceMenu = ref(false)
const workspaceTrigger = ref<HTMLButtonElement | null>(null)
function toggleWorkspaceMenu() { workspaceMenu.value = !workspaceMenu.value }
function closeWorkspaceMenu() { workspaceMenu.value = false; workspaceTrigger.value?.focus() }
function workspaceEscape() { closeWorkspaceMenu() }
function workspaceFocusOut(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) workspaceMenu.value = false
}
function openLinearIssues() {
  if (!activeProject.value?.linear || busy.value) return
  clearToast()
  linearDirty.value = false
  modal.value = 'linearIssues'
  modalBaseline.value = ''
}
function openNewsModal() {
  workspaceMenu.value = false
  clearToast()
  modal.value = 'news'
  modalBaseline.value = ''
}
function openLicenseModal() {
  workspaceMenu.value = false
  clearToast()
  modal.value = 'license'
  modalBaseline.value = ''
}
function openSettingsModal() {
  workspaceMenu.value = false
  clearToast()
  settingsTab.value = 'storage'
  linearDirty.value = false
  modal.value = 'settings'
  modalBaseline.value = ''
}
async function openExternalLink(kind: ExternalLinkKind) {
  await run(() => window.workpack.openExternalLink(kind), undefined, { readOnly: true })
}
const storageLocations = ref<StorageLocations>({ project: '', template: '', workspace: '' })
const storageNotice = ref('')
const unavailableStorage = ref<(keyof StorageLocations)[]>([])
const activeProjectId = ref<string | null>(null)
const directory = computed(() => customerDirectory(snapshot.value.projects, snapshot.value.customers))
const customerList = ref(newCustomerFilter())
const customerView = ref(newCustomerView())
const activeCustomerName = ref('')
const activeCustomer = computed(() => directory.value.get(activeCustomerName.value))
const customerForm = ref({ name: '', contact: '', note: '' })
const editingCustomer = ref('')
const activeEventId = ref<string | null>(null)
const drawerOpen = ref(false)
const projectSource = ref<InstanceType<typeof LinearProjectSource>>()
const issueSource = ref<InstanceType<typeof LinearIssueSource>>()
const checklist = ref<InstanceType<typeof ItemChecklist>>()
const drawerCard = ref<HTMLElement | null>(null)
const loading = ref(true)
const busy = ref(false)
const errorMessage = ref('')
const globalSearch = ref<InstanceType<typeof GlobalSearch> | null>(null)
const libraryTabs = [
  { id: 'drafts', label: '草稿箱' }, { id: 'templates', label: '模板文件' }, { id: 'outputs', label: '产出文件' }
] as const
type LibraryTab = typeof libraryTabs[number]['id']
const libraryTab = ref<LibraryTab>('templates')
const draftSearchField = ref<InstanceType<typeof FilterSearch> | null>(null)
const draftSearch = ref('')
const draftProjectId = ref('')
const draftProjects = computed(() => projectFilterOptions(snapshot.value.projects))
function resetDraftFilters() {
  draftSearch.value = ''
  draftProjectId.value = ''
}
watch(() => storageLocations.value.workspace, resetDraftFilters)
watch(() => snapshot.value.projects, projects => {
  if (draftProjectId.value && !projects.some(project => project.id === draftProjectId.value)) draftProjectId.value = ''
})
const librarySearch = ref('')
const libraryCategory = ref<string | null>(null)
const libraryHealth = ref<TemplateHealthFilter>('all')
const libraryOrder = ref<TemplateSort | null>(null)
const templateColumns = useColumnWidths('templates', () => storageLocations.value.workspace)
const showingTemplateFiles = computed(() => view.value === 'templates' && libraryTab.value === 'templates')
async function refreshTemplateHealth() {
  // A draft notification can replace the snapshot while the template list is in flight.
  const current = snapshot.value.templates
  try {
    const templates = await window.workpack.listTemplates()
    if (current === snapshot.value.templates && showingTemplateFiles.value) snapshot.value = { ...snapshot.value, templates }
  } catch (error) {
    if (current === snapshot.value.templates && showingTemplateFiles.value) showToast(error instanceof Error ? error.message : '无法读取模板文件', 'error')
  }
}
watch(showingTemplateFiles, visible => { if (visible) void refreshTemplateHealth() })
function refreshTemplateHealthOnFocus() {
  if (showingTemplateFiles.value && !busy.value && !modal.value) void refreshTemplateHealth()
}
onMounted(() => window.addEventListener('focus', refreshTemplateHealthOnFocus))
onBeforeUnmount(() => window.removeEventListener('focus', refreshTemplateHealthOnFocus))
const libraryFilterCount = computed(() => Number(libraryCategory.value !== null) + Number(libraryHealth.value !== 'all'))
const libraryTransition = computed(() => JSON.stringify([libraryCategory.value, libraryHealth.value, libraryOrder.value]))
function clearLibraryFilters() {
  librarySearch.value = ''
  libraryCategory.value = null
  libraryHealth.value = 'all'
}
const outputLibraryRows = computed(() => buildOutputLibraryRows(snapshot.value.projects, snapshot.value.outputs))
const outputLibraryFilters = ref(defaultOutputLibraryFilters())
const outputSort = ref<OutputSort | null>(null)
const outputFilterCount = computed(() => {
  const f = outputLibraryFilters.value
  return [f.projectId, f.eventId, f.finalStatus, f.updatedFrom || f.updatedTo].filter(Boolean).length
})
const outputGroupBy = ref<OutputGroupBy>('none')
const outputDisplayLimit = ref(outputDisplayBatch)
const outputSelectedIds = ref(new Set<string>())
const outputListFocus = ref<OutputListFocus | null>(null)
const outputLibraryPanel = ref<InstanceType<typeof OutputLibraryPanel> | null>(null)
watch([outputLibraryFilters, outputGroupBy, outputSort], () => {
  outputDisplayLimit.value = outputDisplayBatch
  outputListFocus.value = null
}, { deep: true, flush: 'sync' })

const statusOptions: { value: CompletionFilter; label: string }[] = [{ value: 'all', label: '全部' }, { value: 'open', label: '未完成' }, { value: 'done', label: '已完成' }]
const storageKinds: { key: keyof StorageLocations; label: string }[] = [{ key: 'project', label: '项目存储位置' }, { key: 'template', label: '模板存储位置' }, { key: 'workspace', label: '工作空间数据位置' }]
function templateAssetLabel(template: string, filename: string) {
  const dot = filename.lastIndexOf('.')
  return dot > 0 && dot < filename.length - 1 && filename.slice(0, dot) === template ? filename.slice(dot) : filename
}
const library = computed(() => templateLibrary(snapshot.value.templates, snapshot.value.categories,
  librarySearch.value, libraryCategory.value, libraryHealth.value, libraryOrder.value))
const filteredLibrary = computed(() => library.value.rows)
const selectedCategory = computed(() => snapshot.value.categories.find(category => category.id === libraryCategory.value))
function categoryName(id: string | null) { return library.value.names.get(id ?? '') ?? '未分类' }
const copiedPath = ref('')
let copiedPathTimer: ReturnType<typeof setTimeout> | undefined
async function copyPath(value: string) {
  try {
    await window.workpack.copyPath(value)
    showToast('路径已复制')
    copiedPath.value = value
    clearTimeout(copiedPathTimer)
    copiedPathTimer = setTimeout(() => { copiedPath.value = '' }, 1500)
  }
  catch { showToast('无法复制路径，请重试', 'error') }
}
function searchShortcut(event: KeyboardEvent) {
  if (isImeKey(event)) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !modal.value && !drawerOpen.value) {
    event.preventDefault(); globalSearch.value?.focus()
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault()
    if (modal.value || drawerOpen.value || busy.value || loading.value) return
    travelPage(event.key === 'ArrowLeft' ? -1 : 1)
  }
}

const projectSort = ref<DateUrgencySort | NameDirection>('default')
const projectNameDirection = computed(() => {
  const order = projectSort.value
  return order === 'ascending' || order === 'descending' ? order : undefined
})
const eventDateSort = ref<DateUrgencySort>('default')
const projectHeading = ref<HTMLHeadingElement | null>(null)
const matterSearch = ref('')
const matterSearchField = ref<InstanceType<typeof FilterSearch> | null>(null)
function clearMatterSearch() {
  matterSearch.value = ''
  void nextTick(() => matterSearchField.value?.focus())
}
watch(activeProjectId, () => { matterSearch.value = '' }, { flush: 'sync' })
const today = ref(localDateInput())
const calendarView = ref(initialCalendarView())
const homeSort = ref<DateUrgencySort>('default')
const homeExpanded = ref(false)
let calendarTimer: number | undefined
function refreshCalendar() {
  today.value = localDateInput()
  window.clearTimeout(calendarTimer)
  const midnight = new Date()
  midnight.setHours(24, 0, 0, 0)
  calendarTimer = window.setTimeout(refreshCalendar, midnight.getTime() - Date.now() + 20)
}
onMounted(() => { refreshCalendar(); window.addEventListener('focus', refreshCalendar) })
onBeforeUnmount(() => { window.clearTimeout(calendarTimer); window.removeEventListener('focus', refreshCalendar) })
const sortedProjects = computed(() => {
  const order = projectSort.value
  if (order === 'default') return filteredProjects.value
  return [...filteredProjects.value].sort((a, b) => {
    if (order === 'date') return compareDates(a.targetDate, b.targetDate)
    if (order === 'urgency') return compareUrgency(a.urgency, b.urgency)
    return compareNames(a.name, b.name, order)
  })
})
const sortedEvents = computed(() => {
  const events = activeProject.value?.events ?? []
  const project = activeProject.value
  return eventDateSort.value === 'default' || !project ? events : [...events].sort((a, b) => eventDateSort.value === 'date' ? compareDates(a.deadline, b.deadline) : compareUrgency(effectiveUrgency(a, project), effectiveUrgency(b, project)))
})
const visibleProjectEvents = computed(() => sortedEvents.value.filter(event => matchesProjectMatter(event, matterSearch.value)))
function revealProjectMatter(event: BusinessEvent) {
  if (!matchesProjectMatter(event, matterSearch.value)) matterSearch.value = ''
}
async function refreshImportedMatters() {
  const previous = new Set(activeProject.value?.events.map(event => event.id))
  await refresh(false)
  const added = activeProject.value?.events.filter(event => !previous.has(event.id)) ?? []
  if (added.some(event => !matchesProjectMatter(event, matterSearch.value))) matterSearch.value = ''
}
const projectLayoutKey = 'workpack.project-layout'
const projectCards = ref(true)
try { projectCards.value = localStorage.getItem(projectLayoutKey) !== 'list' } catch { /* Storage is optional. */ }
function setProjectCards(cards: boolean) {
  projectCards.value = cards
  try { localStorage.setItem(projectLayoutKey, cards ? 'cards' : 'list') } catch { /* Keep the in-session preference. */ }
}
const projectScopes = [{ id: 'current', label: '当前' }, { id: 'archived', label: '已归档' }] as const
type ProjectScope = typeof projectScopes[number]['id']
const projectScope = ref<ProjectScope>('current')
const scopedProjects = computed(() => projectScope.value === 'current' ? currentProjects.value :
  snapshot.value.projects.filter(project => project.archivedAt).sort((a, b) => b.archivedAt!.localeCompare(a.archivedAt!)))
const defaultProjectFilter = () => ({ keyword: '', customer: '', owner: '', status: 'all' as CompletionFilter, targetDate: 'all' as PendingDeadlineFilter })
const projectFilters = reactive({ current: defaultProjectFilter(), archived: defaultProjectFilter() })
const projectFilter = computed(() => projectFilters[projectScope.value])
const projectColumns = computed(() => (['customer', 'owner'] as const).map(key => {
  const label = key === 'customer' ? '客户' : '负责人'
  const value = projectFilter.value[key]
  const names = withSelected(sortedUnique(scopedProjects.value.map(project => project[key])), value)
  return {
    label, value, activeLabel: value,
    options: [{ value: '', label: '全部' + label }, ...names.map(name => ({ value: name, label: name }))],
    counts: () => columnCounts(matchingProjects({ ...projectFilter.value, [key]: '' }), project => project[key].trim()),
    onSelect: (next: string) => { projectFilter.value[key] = next },
    onClear: () => { projectFilter.value[key] = '' }
  }
}))
const projectFilterCount = computed(() => {
  const { status, targetDate, customer, owner } = projectFilter.value
  return Number(status !== 'all') + Number(targetDate !== 'all') + Number(!!customer) + Number(!!owner)
})
function clearProjectFilters() {
  Object.assign(projectFilter.value, defaultProjectFilter())
}
const pendingFilter = reactive<PendingFilterQuery>(defaultPendingFilter())
// A workbench shortcut has its own filters so it never overwrites the saved view.
const shortcut = ref<PendingShortcut | null>(null)
const visibleFilter = computed(() => shortcut.value?.filter ?? pendingFilter)
function openPendingGroup(label: string) {
  void go('pending', { label, filter: { ...defaultPendingFilter(), status: 'open' } })
}
function openPendingOverdue() {
  void go('pending', { label: '已逾期', kind: 'overdue', filter: { ...defaultPendingFilter(), status: 'open', deadline: 'overdue' } })
}
watch(view, next => { if (next !== 'pending') shortcut.value = null })
// Remember how the page was entered. A later click in the list must not replay the clock.
const sweepPendingClock = ref(false)
watch([view, motionEnabled, reducedMotion], ([next, enabled, reduced], [previous]) => {
  sweepPendingClock.value = next === 'pending' && next !== previous && enabled && !reduced && pointerMotion()
})
const pendingGroupBy = ref<PendingGroupBy>('project')
const pendingTable = ref<HTMLElement | null>(null)
const fileDirection = ref<NameDirection>()
const pendingListKey = computed(() => JSON.stringify([fileDirection.value, visibleFilter.value.status, visibleFilter.value.projectId, visibleFilter.value.eventId, visibleFilter.value.customer, visibleFilter.value.owner, visibleFilter.value.deadline, visibleFilter.value.urgency]))
function setPendingGroupBy(groupBy: PendingGroupBy) {
  if (groupBy !== pendingGroupBy.value) void flipRows(pendingTable.value, () => { pendingGroupBy.value = groupBy })
}
let applyingPendingView = false
let pendingViewReady = false
let savingPendingView = false
let pendingViewDirty = false
function currentPendingView(): PendingViewState {
  return { filter: { ...pendingFilter }, groupBy: pendingGroupBy.value }
}
async function flushPendingView() {
  if (applyingPendingView || !pendingViewReady) return
  if (savingPendingView) { pendingViewDirty = true; return }
  savingPendingView = true
  try {
    do {
      pendingViewDirty = false
      const requested = currentPendingView()
      let saved: PendingViewState
      try { saved = await window.workpack.savePendingView(requested) }
      catch {
        // Drain edits queued during a failed write, but do not retry an unchanged failure.
        if (pendingViewDirty) continue
        break
      }
      if (pendingViewDirty) continue
      // A historical visit may have restored a different selection while this save was in flight.
      if (requested.filter.projectId !== pendingFilter.projectId || requested.filter.eventId !== pendingFilter.eventId) continue
      const projectChanged = saved.filter.projectId !== pendingFilter.projectId
      if (!projectChanged && saved.filter.eventId === pendingFilter.eventId) continue
      applyingPendingView = true
      pendingFilter.projectId = saved.filter.projectId
      pendingFilter.eventId = saved.filter.eventId
      applyingPendingView = false
    } while (pendingViewDirty)
  } catch { /* This session still filters and groups when the database write fails. */ }
  finally { savingPendingView = false }
}
watch([() => ({ ...pendingFilter }), pendingGroupBy], () => { void flushPendingView() }, { flush: 'sync' })
const modal = ref<ModalName>(null)
const toast = ref({ visible: false, message: '', tone: 'success' as 'success' | 'error' })
let toastTimer: ReturnType<typeof setTimeout> | undefined
const modalCard = ref<HTMLElement | null>(null)
const modalFeedback = ref<HTMLElement | null>(null)
const modalBaseline = ref('')
const linearDirty = ref(false)

const projectForm = reactive({ urgency: 'none' as Urgency, plannedStart: '', targetDate: '', id: '', name: '', customer: '', contact: '', owner: '', note: '', directoryPath: '' })
const eventForm = reactive({ urgency: 'inherit' as EventUrgency, deadline: '', id: '', projectId: '', templateIds: [] as string[], name: '', date: localDateInput(), owner: '' })
const removedEventTemplates = computed(() => new Set((snapshot.value.removed ?? [])
  .filter(record => record.kind === 'item' && record.eventId === eventForm.id)
  .map(record => record.templateId)))
const linkedEventTemplates = computed(() => {
  const project = snapshot.value.projects.find(project => project.id === eventForm.projectId)
  return new Set(project?.events.find(event => event.id === eventForm.id)?.templateIds)
})
const templateForm = reactive({ id: '', name: '', purpose: '', categoryId: '' })
const categoryForm = reactive({ id: '', name: '' })
const outputNameForm = reactive({ id: '', name: '', original: '', file: '', version: 0 })
const taskForm = reactive({ itemId: '', name: '' })
const itemForm = reactive({ id: '', eventId: '', name: '', note: '' })
const templateEditForm = reactive({ templateId: '', assetId: '', templateName: '', projectId: '', eventId: '', editorId: 'system', fileName: '' })
const availableEditors = computed(() => editors.value.filter(editor => editor.available))
const templateEditProjects = computed(() => currentProjects.value.filter(project => project.folderExists && project.events.length > 0))
const templateProjectOptions = computed(() => sortedProjectOptions(templateEditProjects.value))
const templateEditEvents = computed(() => snapshot.value.projects.find(project => project.id === templateEditForm.projectId)?.events ?? [])

const activeProject = computed(() => snapshot.value.projects.find(project => project.id === activeProjectId.value) ?? null)
const drawerProjectId = ref<string | null>(null)
const drawerProject = computed(() => snapshot.value.projects.find(project => project.id === drawerProjectId.value) ?? null)
const activeEvent = computed(() => drawerProject.value?.events.find(event => event.id === activeEventId.value) ?? null)
const drawerUrgency = computed(() => {
  const event = activeEvent.value, project = drawerProject.value
  if (!event || !project) return ''
  const level = effectiveUrgency(event, project)
  return level === 'high' || level === 'urgent' ? level : ''
})

function restorePendingFilter(saved: PendingFilterQuery) {
  const filter = { ...saved }
  if (filter.projectId && !currentProjects.value.some(project => project.id === filter.projectId)) filter.projectId = ''
  if (filter.eventId && !outputEventOptions(currentProjects.value, filter).some(event => event.id === filter.eventId)) filter.eventId = ''
  return filter
}
function restorePendingShortcut(saved: PendingShortcut | null | undefined): PendingShortcut | null {
  return saved ? { ...saved, filter: restorePendingFilter(saved.filter) } : null
}
function copyPendingShortcut(value: PendingShortcut | null): PendingShortcut | null {
  return value ? { ...value, filter: { ...value.filter } } : null
}
const pageLocations = ref<PageLocation[]>([{ view: 'home', projectId: null }])
const pageLocationIndex = ref(0)
let restoringPage = false
function capturePageScroll(location: PageLocation) {
  const main = document.querySelector<HTMLElement>('main.view')
  location.scrollTop = main?.scrollTop ?? 0
  if (location.view === 'templates') location.libraryTab = libraryTab.value
  if (location.view === 'customers') location.customerList = clone(customerList.value)
  if (location.view === 'customer') location.customerView = clone(customerView.value)
  if (location.view === 'customers' || location.view === 'customer') {
    const focus = (document.activeElement as HTMLElement | null)?.dataset.customerRow
    if (focus) location.customerFocus = focus
  }
  if (location.view === 'pending') location.pendingView = currentPendingView()
  if (location.view === 'projects') location.projectScope = projectScope.value
  if (location.view === 'calendar') {
    location.calendar = { ...calendarView.value }
    location.agendaScrollTop = document.querySelector<HTMLElement>('.calendar-agenda-list')?.scrollTop ?? 0
    location.calendarListScrollTop = document.querySelector<HTMLElement>('.calendar-month-list')?.scrollTop ?? 0
  }
}
function restorePageScroll(location: PageLocation) {
  const main = document.querySelector<HTMLElement>('main.view')
  if (main) main.scrollTop = location.scrollTop ?? 0
  if (location.customerFocus) {
    main?.querySelector<HTMLElement>(`[data-customer-row="${CSS.escape(location.customerFocus)}"]`)?.focus({ preventScroll: true })
  }
  if (location.view === 'pending' && location.pendingFocusDate) {
    document.querySelector<HTMLElement>(`[data-pending-date="${CSS.escape(location.pendingFocusDate)}"]`)?.focus({ preventScroll: true })
  }
  if (location.view === 'calendar') {
    const agenda = document.querySelector<HTMLElement>('.calendar-agenda-list')
    if (agenda) agenda.scrollTop = location.agendaScrollTop ?? 0
    const list = document.querySelector<HTMLElement>('.calendar-month-list')
    if (list) list.scrollTop = location.calendarListScrollTop ?? 0
  }
}
function currentLocation(): PageLocation {
  return {
    view: view.value,
    projectId: view.value === 'project' ? activeProjectId.value : null,
    customerName: view.value === 'customer' ? activeCustomerName.value : undefined,
    ...(view.value === 'pending' ? { pendingShortcut: copyPendingShortcut(shortcut.value) } : {})
  }
}
watch([view, activeProjectId, activeCustomerName], () => {
  if (restoringPage || loading.value || (view.value === 'project' && !activeProject.value)) return
  const location = currentLocation()
  const current = pageLocations.value[pageLocationIndex.value]
  if (current.view === location.view && current.projectId === location.projectId && current.customerName === location.customerName) return
  // The previous page is still mounted until Vue updates the DOM.
  capturePageScroll(current)
  pageLocations.value = [...pageLocations.value.slice(0, pageLocationIndex.value + 1), location]
  pageLocationIndex.value = pageLocations.value.length - 1
  const index = pageLocationIndex.value
  const entry = pageLocations.value[index]
  void nextTick(() => {
    if (pageLocationIndex.value === index && pageLocations.value[index] === entry) restorePageScroll(entry)
  })
}, { flush: 'pre' })
// Keep edits and an explicit exit in the current history entry.
watch(shortcut, value => {
  if (restoringPage || view.value !== 'pending') return
  const current = pageLocations.value[pageLocationIndex.value]
  if (current.view === 'pending') current.pendingShortcut = copyPendingShortcut(value)
}, { deep: true, flush: 'sync' })
watch(() => snapshot.value.projects, () => {
  if (shortcut.value) shortcut.value = restorePendingShortcut(shortcut.value)
})
const pageEntering = ref(false)
let pageFade: Animation | undefined
let pageEnteringTimer: ReturnType<typeof setTimeout> | undefined
function beginPageEnter() {
  if (!pointerMotion()) return
  pageEntering.value = true
  clearTimeout(pageEnteringTimer)
  pageEnteringTimer = setTimeout(() => { pageEntering.value = false }, 600)
}
async function playPage(update: () => void, changed = true) {
  update()
  if (!changed) return
  pageEntering.value = false
  clearTimeout(pageEnteringTimer)
  await nextTick()
  const viewport = document.querySelector('main.view')
  pageFade?.cancel()
  if (!pointerMotion()) return
  // Animate the live page so its controls receive clicks from the first frame.
  pageFade = viewport?.querySelector(':scope > .page-section')?.animate(
    { opacity: [0, 1] }, { duration: token('--motion-enter-page'), easing: motionEase('enter') }
  )
}
function availablePageIndex(direction: -1 | 1) {
  const current = pageLocations.value[pageLocationIndex.value]
  for (let index = pageLocationIndex.value + direction; index >= 0 && index < pageLocations.value.length; index += direction) {
    const location = pageLocations.value[index]
    if (location.view === current.view && location.projectId === current.projectId && location.customerName === current.customerName) continue
    if (location.customerName && !directory.value.has(location.customerName)) continue
    if (location.view !== 'project' || snapshot.value.projects.some(project => project.id === location.projectId)) return index
  }
  return -1
}
const previousPageIndex = computed(() => availablePageIndex(-1))
const nextPageIndex = computed(() => availablePageIndex(1))
async function travelPage(direction: -1 | 1) {
  if (modal.value || drawerOpen.value || busy.value || loading.value) return
  const index = direction === -1 ? previousPageIndex.value : nextPageIndex.value
  if (index < 0 || !await leavePage(pageLocations.value[index].projectId)) return
  workspaceMenu.value = false
  capturePageScroll(pageLocations.value[pageLocationIndex.value])
  await playPage(() => {
    restoringPage = true
    pageLocationIndex.value = index
    const location = pageLocations.value[index]
    if (location.projectScope) projectScope.value = location.projectScope
    if (location.view === 'pending' && location.pendingView) {
      applyingPendingView = true
      Object.assign(pendingFilter, restorePendingFilter(location.pendingView.filter))
      pendingGroupBy.value = location.pendingView.groupBy
      applyingPendingView = false
    }
    shortcut.value = location.view === 'pending' ? restorePendingShortcut(location.pendingShortcut) : null
    if (location.calendar) calendarView.value = { ...location.calendar }
    if (location.libraryTab) libraryTab.value = location.libraryTab
    if (location.customerList) customerList.value = clone(location.customerList)
    if (location.customerName) {
      activeCustomerName.value = location.customerName
      customerView.value = location.customerView ? clone(location.customerView) : newCustomerView()
    }
    view.value = location.view
    activeProjectId.value = location.projectId
  })
  if (pageLocationIndex.value === index) restorePageScroll(pageLocations.value[index])
  if (view.value === 'templates' && libraryTab.value === 'outputs') outputLibraryPanel.value?.restoreFocus(outputListFocus.value)
  restoringPage = false
  if (document.activeElement?.matches('button:disabled')) document.querySelector<HTMLElement>('main.view')?.focus({ preventScroll: true })
}
function toggleSidebar() {
  workspaceMenu.value = false
  sidebarCollapsed.value = !sidebarCollapsed.value
}

const allEvents = computed(() => currentProjects.value.flatMap(project => project.events.map(event => ({ project, event }))))
const itemRows = computed(() => allEvents.value.flatMap(({ project, event }) => event.items.map(item => ({ project, event, item, gaps: gaps(item) }))))
const navPending = computed(() => itemRows.value.filter(row => row.gaps.length).length)
const navDrafts = computed(() => draftRows(snapshot.value.projects, snapshot.value.editSessions, '').length)
const projectSummary = createProjectSummaryReader()
const projectRows = computed(() => sortedProjects.value.map(project => {
  const summary = projectSummary(project)
  return { project, summary, complete: summary.complete, overdue: projectOverdue(project, today.value, summary.hasGaps) }
}))
const filteredProjects = computed(() => matchingProjects(projectFilter.value))
function matchingProjects({ keyword, customer, owner, status, targetDate }: ReturnType<typeof defaultProjectFilter>) {
  const terms = searchTerms(keyword)
  return scopedProjects.value.filter(project => {
    if (customer && project.customer.trim() !== customer) return false
    if (owner && project.owner.trim() !== owner) return false
    if (!matchesSearchTerms([project.name, project.customer, project.owner], terms)) return false
    if (status !== 'all' && !matchesCompletionFilter(projectSummary(project).complete, status)) return false
    return matchesProjectTargetDate(project, targetDate, today.value,
      targetDate === 'overdue' ? projectSummary(project).hasGaps : undefined)
  })
}
function sortedUnique(values: string[]) {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
}
function withSelected(options: string[], selected: string) {
  const value = selected.trim()
  return value && !options.includes(value) ? [...options, value].sort((a, b) => a.localeCompare(b, 'zh-CN')) : options
}
const pendingProjectOptions = computed(() => {
  const ids = new Set(itemRows.value.map(row => row.project.id))
  if (visibleFilter.value.projectId) ids.add(visibleFilter.value.projectId)
  return sortedProjectOptions(currentProjects.value.filter(project => ids.has(project.id)))
})
const pendingProjectLabels = computed(() => new Map(pendingProjectOptions.value.map(({ id, label }) => [id, label])))
const pendingEventOptions = computed(() => outputEventOptions(currentProjects.value, visibleFilter.value))
watch(pendingEventOptions, options => {
  if (visibleFilter.value.eventId && !options.some(option => option.id === visibleFilter.value.eventId)) visibleFilter.value.eventId = ''
})
const pendingCustomerOptions = computed(() => withSelected(sortedUnique(itemRows.value.map(row => row.project.customer)), visibleFilter.value.customer))
const pendingOwnerOptions = computed(() => withSelected(sortedUnique(itemRows.value.map(row => row.event.owner)), visibleFilter.value.owner ?? ''))
const groupLabels = { none: '不分组', project: '按项目分组', event: '按事项分组', owner: '按经办人分组', deadline: '按截止日分组' }
const pendingHeadings = { file: '文件', event: '事项', project: '项目', status: '待办状态', owner: '经办人', deadline: '资料截止' }
const pendingKeys = Object.keys(pendingHeadings) as (keyof typeof pendingHeadings)[]
const visibleColumns = computed(() => pendingKeys.filter(key => key !== pendingGroupBy.value))
const pendingWidths = useColumnWidths('pending', () => storageLocations.value.workspace,
  () => pendingGroupBy.value === 'none' ? -1 : pendingKeys.indexOf(pendingGroupBy.value))
const deadlineOptions: { value: PendingDeadlineFilter; label: string }[] = [
  { value: 'all', label: '全部截止日期' }, { value: 'overdue', label: '已逾期' }, { value: 'today', label: '今天到期' },
  { value: 'next7', label: '未来7天到期' }, { value: 'unset', label: '未设截止' }
]
function ownerKey(name: string | null) {
  return name === null ? 'unassigned' : name ? 'owner:' + name : ''
}
const pendingCandidates = computed(() => {
  const filter = visibleFilter.value
  const scope = shortcut.value
  return itemRows.value.filter(row => (!scope || scope.kind === 'overdue' || row.gaps.includes(scope.label))
    && matchesPendingFilters(row, filter, today.value))
})
const pendingSearch = computed(() => createPendingSearchIndex(pendingCandidates.value))
function pendingCounts(column: 'projectId' | 'eventId' | 'status' | 'owner' | 'deadline' | 'customer' | 'urgency') {
  const scope = shortcut.value
  const rows = scope && scope.kind !== 'overdue'
    ? itemRows.value.filter(row => row.gaps.includes(scope.label))
    : itemRows.value
  return pendingColumnCounts(rows, currentProjects.value, visibleFilter.value, column, today.value, deadlineOptions)
}
const pendingControls = computed(() => {
  const filter = visibleFilter.value
  function control<T extends string>(column: Parameters<typeof pendingCounts>[0], label: string, value: T, reset: T, options: { value: T; label: string }[], set: (value: T) => void, disabled = false) {
    const activeLabel = value === reset ? '' : options.find(option => option.value === value)?.label
    return { label, value, activeLabel, options, disabled, counts: () => pendingCounts(column), onClear: () => set(reset), onSelect: (key: string) => {
      const selected = options.find(option => option.value === key)
      if (selected) set(selected.value)
    } }
  }
  return {
    project: control('projectId', '项目', filter.projectId, '', [{ value: '', label: '全部项目' },
      ...pendingProjectOptions.value.map(p => ({ value: p.id, label: p.label }))], value => { filter.projectId = value }),
    event: control('eventId', '事项', filter.eventId, '', [{ value: '', label: '全部事项' },
      ...pendingEventOptions.value.map(e => ({ value: e.id, label: e.name }))], value => { filter.eventId = value }),
    owner: control('owner', '经办人', ownerKey(filter.owner), '', [{ value: '', label: '全部经办人' },
      ...pendingOwnerOptions.value.map(owner => ({ value: ownerKey(owner), label: owner })),
      { value: 'unassigned', label: '未填写经办人' }], value => { filter.owner = value === 'unassigned' ? null : value.slice('owner:'.length) }),
    deadline: control('deadline', '资料截止', filter.deadline, 'all', deadlineOptions, value => { filter.deadline = value }, shortcut.value?.kind === 'overdue'),
    status: control('status', '待办状态', filter.status, 'all', statusOptions.filter(option => option.value !== 'all'),
      value => { filter.status = value }, Boolean(shortcut.value))
  }
})
const customerChoices = computed(() => [{ value: '', label: '全部客户' },
  ...pendingCustomerOptions.value.map(customer => ({ value: customer, label: customer }))])
const urgencyChoices: { value: PendingFilterQuery['urgency']; label: string }[] = [
  { value: 'all', label: '全部紧急程度' }, ...urgencyLevels.map(value => ({ value, label: urgencyLabels[value] })),
  { value: 'inherit', label: '继承项目' }, { value: 'custom', label: '独立设置' }
]
function selectUrgency(value: string) {
  const choice = urgencyChoices.find(option => option.value === value)
  if (choice) visibleFilter.value.urgency = choice.value
}
const groupedFilter = computed(() => {
  const group = pendingGroupBy.value
  if (group === 'none') return undefined
  const control = pendingControls.value[group]
  return control.disabled ? undefined : control
})
function clearPendingExtras() {
  groupedFilter.value?.onClear()
  visibleFilter.value.customer = ''
  visibleFilter.value.urgency = 'all'
}
const pendingExtraLabel = computed(() => {
  const { customer, urgency } = visibleFilter.value
  return [groupedFilter.value?.activeLabel, customer, urgency === 'custom' ? '独立设置' : urgency === 'all' ? '' : urgencyLabels[urgency]].filter(Boolean).join('、')
})
const pendingFilterCount = computed(() => {
  const f = visibleFilter.value
  return [f.projectId, f.eventId, f.customer, f.owner !== '', f.deadline !== 'all', f.urgency !== 'all',
    f.status !== 'all'].filter(Boolean).length
})
const pendingFiltersActive = computed(() => Boolean(shortcut.value || pendingFilterCount.value || visibleFilter.value.keyword.trim()))
function clearPendingFilters() {
  if (shortcut.value) { shortcut.value = null; return }
  Object.assign(pendingFilter, defaultPendingFilter())
}
const filteredPending = computed(() => {
  const keyword = visibleFilter.value.keyword
  return keyword.trim() ? pendingSearch.value(keyword) : pendingCandidates.value
})
const pendingGroups = computed(() => {
  const groups = groupPendingRows(filteredPending.value, pendingGroupBy.value)
  const direction = fileDirection.value
  if (direction) {
    for (const group of groups) group.rows.sort((a, b) => compareNames(a.item.name, b.item.name, direction))
  }
  return groups.map(group => ({
    ...group,
    label: pendingGroupBy.value === 'project' ? pendingProjectLabels.value.get(group.key) ?? group.label : group.label,
    identifier: pendingGroupBy.value === 'event' && linearIdentifierMatched(group.rows[0].event.linear?.identifier, visibleFilter.value.keyword)
      ? group.rows[0].event.linear?.identifier : '',
    deadlineStatus: pendingGroupBy.value !== 'deadline' || !group.key ? ''
      : group.key === today.value ? '今天到期'
        : group.key < today.value && group.rows.some(row => row.gaps.length) ? '已逾期' : ''
  }))
})
const showingOutputs = computed(() => view.value === 'templates' && libraryTab.value === 'outputs')
const sidebarPage = computed(() => view.value === 'customer' ? 'customers' : view.value === 'project' ? 'projects' : view.value)
const currentBreadcrumb = computed(() => {
  if (view.value === 'customer') return activeCustomerName.value
  if (view.value === 'templates') return libraryTabs.find(tab => tab.id === libraryTab.value)!.label
  if (view.value !== 'project') return sidebarLabels[view.value]
  return activeProject.value?.name ?? '项目详情'
})
const modalDirty = computed(() => (modal.value === 'settings' || modal.value === 'linearIssues') ? linearDirty.value : Boolean(modal.value && modalBaseline.value && JSON.stringify(currentModalData()) !== modalBaseline.value))

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T }
function currentModalData() {
  if (modal.value === 'outputName') return clone(outputNameForm)
  if (modal.value === 'outputTasks') return [outputTaskForm.outputId, uploadDisplayName.value, uploadDetails.value, outputTaskForm.selected.slice().sort()]
  if (modal.value === 'customer') return clone(customerForm.value)
  if (modal.value === 'project') return clone(projectForm)
  if (modal.value === 'event') return clone(eventForm)
  if (modal.value === 'template') return clone(templateForm)
  if (modal.value === 'category') return clone(categoryForm)
  if (modal.value === 'task') return clone(taskForm)
  if (modal.value === 'item') return clone(itemForm)
  if (modal.value === 'templateEdit') return clone(templateEditForm)
  return null
}
function markModalClean() { modalBaseline.value = JSON.stringify(currentModalData()) }
function clearToast() {
  if (toastTimer) clearTimeout(toastTimer)
  toast.value.visible = false
}
function dismissError() {
  clearToast()
  if (modal.value) focusModal()
  else if (drawerOpen.value) focusDrawer()
}
function sourceFieldSuffix(fields: string[] | undefined) {
  return fields?.length ? `（${fields.join('、')}）` : ''
}
// Drawer edits count unless `next` is the very matter already shown; omitting `next` means the drawer closes.
function drawerUnsavedDetails(next?: { projectId: string; eventId: string }) {
  if (!drawerOpen.value || !issueSource.value?.dirty || !activeEvent.value) return []
  if (next && drawerProjectId.value === next.projectId && activeEventId.value === next.eventId) return []
  return [`事项「${activeEvent.value.name}」的来源字段勾选${sourceFieldSuffix(issueSource.value.dirtyFields)}`]
}
function projectUnsavedDetails(nextProjectId: string | null) {
  if (!projectSource.value?.dirty || !activeProject.value || activeProjectId.value === nextProjectId) return []
  return [`项目「${activeProject.value.name}」的来源字段勾选${sourceFieldSuffix(projectSource.value.dirtyFields)}`]
}
const modalFormTitles: Record<string, string> = {
  outputName: '产出显示名称', outputTasks: '版本信息上传', batchExport: '批量导出',
  customer: '客户档案', project: '项目表单', event: '事项表单', template: '文件模板', category: '分类', task: '待办', item: '文件项', templateEdit: '新建草稿'
}
const modalFieldLabels: Record<string, Record<string, string>> = {
  customer: { name: '客户名称', contact: '常用联系方式', note: '客户备注' },
  project: { name: '项目名称', customer: '客户名称', owner: '负责人', contact: '联系方式', urgency: '紧急程度', plannedStart: '计划开始日期', targetDate: '目标完成日期', note: '项目备注', directoryPath: '项目文件夹' },
  event: { name: '事项名称', date: '事项日期', deadline: '资料截止日期', owner: '经办人', urgency: '紧急程度', templateIds: '文件模板', projectId: '所属项目' },
  template: { name: '文件名称', purpose: '用途说明', categoryId: '分类' },
  category: { name: '分类名称' },
  task: { name: '待办名称' },
  item: { name: '文件名称', note: '备注' },
  outputName: { name: '显示名称' },
  templateEdit: { assetId: '模板文件', projectId: '项目', eventId: '事项', editorId: '编辑器', fileName: '草稿文件名' }
}
function modalUnsavedDetails() {
  if (!modal.value) return []
  if (modal.value === 'settings' || modal.value === 'linearIssues') {
    return linearDirty.value ? [modal.value === 'linearIssues' ? 'Linear 事项导入的勾选与填写' : '设置「Linear」页签的修改'] : []
  }
  if (!modalBaseline.value) return []
  if (!modalDirty.value) return []
  const current = currentModalData()
  const title = modalFormTitles[modal.value] ?? modal.value
  const labels = modalFieldLabels[modal.value]
  if (labels && current && !Array.isArray(current)) {
    const base = JSON.parse(modalBaseline.value) as Record<string, unknown>
    const fields = Object.entries(current)
      .filter(([key, value]) => labels[key] && JSON.stringify(value) !== JSON.stringify(base[key]))
      .map(([key]) => labels[key])
    return [`「${title}」的修改${sourceFieldSuffix(fields)}`]
  }
  return [`「${title}」的修改`]
}
function confirmDiscardUnsaved(details: string[]) {
  return confirmUnsaved(details, message => showToast(message, 'error'))
}
const unsavedOnClose = computed(() => [
  ...modalUnsavedDetails(), ...drawerUnsavedDetails(), ...projectUnsavedDetails(null)
])
let approvedClose: string[] | undefined
function guardWindowClose(event: BeforeUnloadEvent) {
  const details = unsavedOnClose.value
  const approved = approvedClose === details
  approvedClose = undefined
  if (!busy.value && !checklist.value?.editingVersionId && (approved || !details.length)) return
  // Electron requires a synchronous veto. Ask via the same native prompt as Esc
  // and close only once the user explicitly gives up the edits.
  event.preventDefault()
  event.returnValue = false
  if (busy.value) { showToast('操作进行中，请完成后再退出。', 'error'); return }
  if (checklist.value?.editingVersionId) {
    showToast('请先保存或取消正在编辑的版本标签。', 'error')
    return
  }
  void confirmDiscardUnsaved(details).then(discard => {
    // A response for an earlier form cannot authorize discarding a newer edit.
    if (!discard || busy.value || details !== unsavedOnClose.value) return
    approvedClose = details
    window.close()
  })
}
async function requestCloseModal() {
  if (busy.value) { nudge(modalCard.value); return }
  if (!await confirmDiscardUnsaved(modalUnsavedDetails())) return
  clearToast()
  if (modal.value === 'outputTasks') outputTaskFile.value = undefined
  if (modal.value === 'event') calendarScheduling = false
  modal.value = null
}
function focusableElements(root: HTMLElement | null) {
  return Array.from(root?.querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled, select:enabled, summary, [tabindex]:not([tabindex="-1"])') ?? [])
    .filter(element => !element.closest('[inert]') && element.checkVisibility())
}
function trapTab(event: KeyboardEvent, root: HTMLElement | null) {
  const elements = focusableElements(root)
  if (!elements.length) return
  const first = elements[0], last = elements[elements.length - 1]
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
}
function handleModalKeydown(event: KeyboardEvent) {
  if (isImeKey(event)) return
  // Let the native picker consume Escape before the containing dialog handles it.
  if (event.key === 'Escape' && modalCard.value?.querySelector('select:open')) { event.stopPropagation(); return }
  if (event.key === 'Escape') { event.preventDefault(); void requestCloseModal(); return }
  if (event.key !== 'Tab') return
  trapTab(event, modalCard.value)
}
type DrawerOrigin = { element: HTMLElement | null; list: HTMLElement | null; itemSelector: string; index: number }
let drawerOrigin: DrawerOrigin | null = null
let drawerFocusSelector: string | null = null
function captureDrawerOrigin(origin?: HTMLElement | null) {
  const active = origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
  if (!active || active === document.body || active === document.documentElement || active.closest('.event-drawer, .modal-backdrop')) return
  const item = active.closest<HTMLElement>('.event-card, .pending-row, .calendar-entry, .customer-row')
  const list = item?.parentElement ?? null
  const itemSelector = item ? ':scope > :is(.event-card, .pending-row, .calendar-entry, .customer-row)' : ''
  const items = list && itemSelector ? Array.from(list.querySelectorAll<HTMLElement>(itemSelector)) : []
  drawerOrigin = { element: item?.matches('.calendar-entry') ? active : item ?? active, list, itemSelector, index: item ? items.indexOf(item) : -1 }
}
function drawerFocusFallback(): HTMLElement | null {
  if (view.value === 'pending') return document.querySelector<HTMLElement>('.pending-table')
  if (view.value === 'calendar') return document.querySelector<HTMLElement>('.calendar-agenda-list')
  if (view.value === 'project') return document.querySelector<HTMLElement>('.event-list-section')
  return document.querySelector<HTMLElement>('main.view')
}
function resolveDrawerFocus(origin: DrawerOrigin | null): HTMLElement | null {
  if (origin?.element?.isConnected) return origin.element
  const list = origin?.list?.isConnected ? origin.list : null
  if (list && origin?.itemSelector) {
    const items = Array.from(list.querySelectorAll<HTMLElement>(origin.itemSelector))
    if (items.length) {
      const item = items[origin.index >= 0 ? Math.min(origin.index, items.length - 1) : 0]
      return item?.querySelector<HTMLElement>('.calendar-entry-open') ?? item ?? null
    }
  }
  return drawerFocusFallback()
}
function restoreDrawerFocus(origin: DrawerOrigin | null) {
  nextTick(() => {
    requestAnimationFrame(() => {
      if (drawerOpen.value || modal.value) return
      resolveDrawerFocus(origin)?.focus()
    })
  })
}
function closeDrawer(restoreFocus = false) {
  const origin = drawerOrigin
  drawerOrigin = null
  drawerOpen.value = false
  activeEventId.value = null
  drawerProjectId.value = null
  if (restoreFocus) restoreDrawerFocus(origin)
}
async function canLeaveDrawer() {
  return confirmDiscardUnsaved(drawerUnsavedDetails())
}
async function requestCloseDrawer() {
  if (busy.value) { nudge(modal.value ? modalCard.value : drawerCard.value); return }
  if (modal.value) { await requestCloseModal(); return }
  if (!await canLeaveDrawer()) return
  clearToast()
  closeDrawer(true)
}
function focusDrawer() {
  nextTick(() => {
    if (!drawerOpen.value) return
    if (drawerFocusSelector) {
      const target = drawerCard.value?.querySelector<HTMLElement>(drawerFocusSelector)
      drawerFocusSelector = null
      if (target) {
        if (target.closest('.document-card-body[inert]')) {
          target.closest('.document-card')?.querySelector<HTMLButtonElement>('.document-fold')?.click()
        }
        nextTick(() => {
          if (!target.isConnected || !drawerOpen.value) return
          target.focus({ preventScroll: true })
          target.scrollIntoView({ block: 'center', behavior: 'instant' })
        })
        return
      }
    }
    ;(focusableElements(drawerCard.value)[0] ?? drawerCard.value)?.focus()
  })
}
function handleDrawerKeydown(event: KeyboardEvent) {
  if (isImeKey(event)) return
  if (event.key === 'Escape' && drawerCard.value?.querySelector('select:open')) { event.stopPropagation(); return }
  if (event.key === 'Escape') { event.preventDefault(); void requestCloseDrawer(); return }
  if (event.key !== 'Tab') return
  trapTab(event, drawerCard.value)
}
function focusModal() {
  nextTick(() => {
    const firstField = modalCard.value?.querySelector<HTMLElement>('form input:not([disabled]), form textarea:not([disabled]), form select:not([disabled])')
    ;(firstField ?? focusableElements(modalCard.value)[0])?.focus()
  })
}
function handleModalClick(event: MouseEvent) {
  if (!modal.value) return
  const target = event.target as HTMLElement
  if (!modalCard.value?.contains(target)) return
  const closeButton = target.closest('.modal-close, .modal-actions button:not([type="submit"])')
  if (!closeButton) return
  event.preventDefault()
  event.stopImmediatePropagation()
  void requestCloseModal()
}
function showToast(message: string, tone: 'success' | 'error' = 'success') {
  if (toastTimer) clearTimeout(toastTimer)
  toast.value = { visible: true, message, tone }
  if (tone === 'success') toastTimer = setTimeout(() => { toast.value.visible = false }, 3000)
  else if (modal.value) nextTick(() => modalFeedback.value?.scrollIntoView({ block: 'nearest' }))
}
function eventProgress(event: BusinessEvent) { return progress(event.items) }
function eventMissingAttachments(event: BusinessEvent) { return missingAttachmentCount(event.items) }
function eventPending(event: BusinessEvent) { return event.items.filter(item => gaps(item).length).length }
function projectActivity(project: Project) { return project.events.reduce((latest, event) => event.date > latest ? event.date : latest, '') }

async function refresh(showLoading: boolean | Event = true) {
  if (showLoading) loading.value = true
  errorMessage.value = ''
  try {
    const next = await window.workpack.snapshot()
    next.projects.sort((a, b) => projectActivity(b).localeCompare(projectActivity(a)))
    snapshot.value = next
    snapshotGeneration.value++
    if (!pendingViewReady) {
      applyingPendingView = true
      Object.assign(pendingFilter, snapshot.value.pendingView.filter)
      pendingGroupBy.value = snapshot.value.pendingView.groupBy
      applyingPendingView = false
      pendingViewReady = true
    }
    if (pendingFilter.projectId || pendingFilter.eventId) Object.assign(pendingFilter, restorePendingFilter(pendingFilter))
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '无法读取本地数据'
  } finally {
    if (showLoading) { loading.value = false; beginPageEnter() }
  }
}
async function withBusyFocus<T>(action: () => Promise<T>): Promise<T> {
  const drawerControl = drawerCard.value?.contains(document.activeElement) ? document.activeElement as HTMLElement : null
  const modalControl = modalCard.value?.contains(document.activeElement) ? document.activeElement as HTMLElement : null
  clearToast()
  busy.value = true
  try {
    return await action()
  } finally {
    busy.value = false
    await nextTick()
    if (modalControl && modal.value && !modalCard.value?.contains(document.activeElement)) {
      const target = modalControl.isConnected && !modalControl.matches(':disabled') ? modalControl : focusableElements(modalCard.value)[0]
      target?.focus({ preventScroll: true })
    }
    // Refresh can replace or remove the focused attachment/menu control.
    if (drawerControl && drawerOpen.value && !modal.value && !drawerCard.value?.contains(document.activeElement)) {
      const target = drawerControl.isConnected && !drawerControl.hasAttribute('disabled') ? drawerControl : focusableElements(drawerCard.value)[0]
      target?.focus({ preventScroll: true })
    }
  }
}
/** `readOnly` actions such as opening a file change no data, so only a failure (e.g. a missing file) needs a refresh. */
async function run<T>(action: () => Promise<T>, success?: string, options: { readOnly?: boolean } = {}): Promise<T | boolean> {
  if (busy.value) return false
  return await withBusyFocus(async () => {
    try {
      const result = await action()
      if (!options.readOnly) await refresh(false)
      const completed = result === undefined ? true : result === false || result === 0 ? false : result
      if (success && completed !== false) showToast(success)
      return completed
    } catch (error) {
      if (options.readOnly) await refresh(false)
      showToast(error instanceof Error ? error.message : '操作失败', 'error')
      return false
    }
  })
}
function saveOutputVersion<T>(action: () => Promise<T>, success?: string) {
  return run(async () => {
    try { return await action() }
    catch (error) {
      // A full database snapshot would overwrite the live lock state sent by the editor probe.
      try {
        const outputRecovery = await window.workpack.pendingOutputRecoveries()
        snapshot.value = { ...snapshot.value, outputRecovery }
      }
      catch { /* Preserve the original save error and the last known recovery status. */ }
      throw error
    }
  }, success)
}
async function retryOutputRecovery(projectId: string) {
  await saveOutputVersion(() => window.workpack.retryOutputRecovery(projectId), '已恢复到上次成功保存的状态')
}
async function locateCalendarItem(project: Project, event: BusinessEvent, itemId: string) {
  if (!event.items.some(item => item.id === itemId)) return
  drawerFocusSelector = `[data-search-key="item:${CSS.escape(itemId)}"]`
  await showEventDrawer(project, event)
}
function openAgenda(day: string) {
  calendarView.value = { ...initialCalendarView(), day, onlyPending: true }
  void go('calendar')
}
async function openPendingCalendar(day: string) {
  const group = pendingGroups.value.find(group => group.key === day)
  if (!group) return
  const destination = pendingCalendarDestination(day, visibleFilter.value, currentProjects.value, group.rows.map(row => row.item.id))
  if (!destination) return
  const location = pageLocations.value[pageLocationIndex.value]
  if (location.view === 'pending') location.pendingFocusDate = day
  calendarView.value = destination
  if (!await go('calendar')) return
  void nextTick(async () => {
    await nextTick()
    document.querySelector<HTMLElement>('.calendar-day.selected')?.focus({ preventScroll: true })
  })
}
async function openProjectCalendar(project: Project) {
  const destination = projectCalendarDestination(project, today.value)
  if (!await go('calendar')) return
  calendarView.value = destination.view
  void nextTick(async () => {
    await nextTick()
    const event = destination.eventId ? await calendarPage.value?.entryButton(destination.eventId) : null
    const target = event ?? document.querySelector<HTMLElement>('.calendar-day.selected')
    target?.focus({ preventScroll: true })
    const agenda = target?.closest<HTMLElement>('.calendar-agenda-list')
    if (target && agenda) {
      const box = target.getBoundingClientRect(), bounds = agenda.getBoundingClientRect()
      if (box.top < bounds.top) agenda.scrollTop += box.top - bounds.top
      else if (box.bottom > bounds.bottom) agenda.scrollTop += box.bottom - bounds.bottom
    }
  })
}
function openUnplanned() {
  calendarView.value = { ...initialCalendarView(), undated: true, onlyPending: true }
  void go('calendar')
}
async function leavePage(nextProjectId: string | null = null) {
  // One confirmation covers every unsaved edit this navigation would discard; cancelling keeps all of them.
  const details = [...drawerUnsavedDetails(), ...projectUnsavedDetails(nextProjectId)]
  if (!await confirmDiscardUnsaved(details)) return false
  clearToast()
  closeDrawer()
  return true
}
async function go(next: MainView, pendingShortcut: PendingShortcut | null = null, tab?: LibraryTab) {
  if (!await leavePage()) return false
  if (next === 'pending') shortcut.value = pendingShortcut
  workspaceMenu.value = false
  const update = () => {
    if (next === 'projects' && activeProject.value) projectScope.value = activeProject.value.archivedAt ? 'archived' : 'current'
    if (next === 'templates' && tab) libraryTab.value = tab
    view.value = next
    if (next !== 'project') activeProjectId.value = null
  }
  void playPage(update, next !== view.value)
  return true
}
async function openCustomer(name: string) {
  if (!directory.value.has(name) || !await leavePage()) return
  await playPage(() => {
    activeProjectId.value = null
    activeCustomerName.value = name
    customerView.value = newCustomerView()
    view.value = 'customer'
  })
  document.querySelector<HTMLElement>('.customer-detail h1')?.focus({ preventScroll: true })
}
function backToCustomers() {
  if (pageLocations.value[previousPageIndex.value]?.view === 'customers') void travelPage(-1)
  else void go('customers')
}
async function locateCustomerRecord(project: Project, event: BusinessEvent, target?: string) {
  if (target) {
    const attribute = /^(version|output):/.test(target) ? 'data-output-key' : 'data-search-key'
    drawerFocusSelector = `[${attribute}="${CSS.escape(target)}"]`
  }
  await showEventDrawer(project, event)
}
async function openProject(project: Project) {
  if (!await leavePage(project.id)) return false
  const update = () => {
    activeProjectId.value = project.id
    view.value = 'project'
  }
  void playPage(update, view.value !== 'project' || activeProjectId.value !== project.id)
  return true
}
function applyEventDrawer(project: Project, event: BusinessEvent, origin?: HTMLElement | null) {
  if (view.value === 'project' && activeProjectId.value === project.id) revealProjectMatter(event)
  clearToast()
  captureDrawerOrigin(origin)
  const refocus = drawerOpen.value && (drawerFocusSelector || drawerProjectId.value !== project.id || activeEventId.value !== event.id)
  drawerProjectId.value = project.id
  activeEventId.value = event.id
  drawerOpen.value = true
  if (refocus) focusDrawer()
}
async function showEventDrawer(project: Project, event: BusinessEvent, origin?: HTMLElement | null) {
  // Every direct entry confirms before the drawer is replaced; the same matter keeps its form without a prompt.
  if (!await confirmDiscardUnsaved(drawerUnsavedDetails({ projectId: project.id, eventId: event.id }))) {
    drawerFocusSelector = null
    return false
  }
  applyEventDrawer(project, event, origin)
  return true
}
async function openPendingFile(project: Project, event: BusinessEvent, item: Item) {
  const label = shortcut.value?.kind === 'overdue' ? undefined : shortcut.value?.label
  const matched = label ? undefined : pendingKeywordTarget({ project, event, item }, visibleFilter.value.keyword)
  const task = label ? item.tasks.find(task => !task.done && '待' + task.name === label) : matched?.kind === 'task' ? item.tasks.find(task => task.id === matched.id) : undefined
  const attachment = label === '附件失效' ? item.attachments.find(file => !file.exists) : matched?.kind === 'attachment' ? item.attachments.find(file => file.id === matched.id) : undefined
  const key = task ? 'task:' + task.id : attachment ? 'attachment:' + attachment.id : 'item:' + item.id
  const canToggle = task && (task.position !== 0 || item.attachments.some(file => file.exists))
  drawerFocusSelector = `[data-search-key="${CSS.escape(key)}"]${canToggle ? ' input' : ''}`
  await showEventDrawer(project, event)
}
async function locateDraft(session: EditSession, origin: HTMLElement) {
  const project = snapshot.value.projects.find(p => p.id === session.projectId)
  const event = project?.events.find(e => e.id === session.eventId)
  if (!project || !event) return
  drawerFocusSelector = `[data-session-id="${CSS.escape(session.id)}"]`
  await showEventDrawer(project, event, origin)
}
async function openEvent(project: Project, event: BusinessEvent, options?: { projectPage?: boolean }) {
  const stay = !options?.projectPage && (
    view.value === 'home' || view.value === 'pending' || view.value === 'calendar' || (view.value === 'project' && activeProjectId.value === project.id)
  )
  // Confirm before route, focus and project id change; one dialog covers both the drawer and the project source.
  const details = [...projectUnsavedDetails(project.id), ...drawerUnsavedDetails({ projectId: project.id, eventId: event.id })]
  if (!await confirmDiscardUnsaved(details)) { drawerFocusSelector = null; return }
  if (!stay) {
    activeProjectId.value = project.id
    view.value = 'project'
  }
  applyEventDrawer(project, event)
}
async function selectGlobalSearch(result: GlobalSearchResult) {
  clearToast()
  if (result.event) {
    if (result.kind === 'output') {
      drawerFocusSelector = `[data-output-key="${CSS.escape(result.key)}"]`
      void showEventDrawer(result.project, result.event)
    } else {
      if (result.kind !== 'event') drawerFocusSelector = `[data-search-key="${CSS.escape(result.key)}"]`
      void openEvent(result.project, result.event, { projectPage: true })
    }
  } else {
    if (!await openProject(result.project)) return
    matterSearch.value = ''
    await nextTick()
    projectHeading.value?.focus()
  }
}

function openCustomerModal(customer?: Customer) {
  clearToast()
  editingCustomer.value = customer?.name ?? ''
  customerForm.value = customer ? { name: customer.name, contact: customer.contact, note: customer.note } : { name: '', contact: '', note: '' }
  modal.value = 'customer'
  markModalClean()
}
function updateCustomerReferences(previous: string, name: string) {
  for (const location of pageLocations.value) {
    if (location.customerName === previous) location.customerName = name
    if (location.customerList?.selected.customer === previous) location.customerList.selected.customer = name
    if (location.customerFocus === 'customer:' + previous) location.customerFocus = 'customer:' + name
    if (location.pendingView?.filter.customer === previous) location.pendingView.filter.customer = name
    if (location.pendingShortcut?.filter.customer === previous) location.pendingShortcut.filter.customer = name
  }
  for (const filter of [pendingFilter, projectFilters.current, projectFilters.archived, customerList.value.selected]) {
    if (filter.customer === previous) filter.customer = name
  }
  activeCustomerName.value = name
}
async function saveCustomer() {
  const previousName = editingCustomer.value || undefined
  const name = customerForm.value.name.trim()
  if (!name || busy.value) return
  const renaming = previousName && previousName !== name
  if (name !== previousName && directory.value.has(name)) { showToast('已有同名客户', 'error'); return }
  const projectIds = renaming ? directory.value.get(previousName)?.projects.map(p => p.id) : undefined
  if (projectIds?.length && !await confirmAction('修改客户名称', `将 ${projectIds.length} 个项目的客户从「${previousName}」改为「${name}」？`)) return
  const saved = await run(() => window.workpack.saveCustomer({ ...customerForm.value, previousName, projectIds }))
  if (typeof saved !== 'string') return
  modal.value = null
  if (!previousName) await openCustomer(saved)
  else if (renaming) {
    updateCustomerReferences(previousName, saved)
    await nextTick()
    document.querySelector<HTMLButtonElement>('.customer-detail [aria-label="编辑客户"]')?.focus({ preventScroll: true })
  }
  showToast('已保存')
}
async function deleteCustomer(customer: Customer) {
  if (!await confirmAction('删除客户', `删除「${customer.name}」的联系方式和备注？`)) return
  if (await run(() => window.workpack.deleteCustomer(customer.name))) {
    await go('customers')
    document.querySelector<HTMLElement>('.customers-page input')?.focus()
    showToast('已删除客户')
  }
}
let suggestedContact = false
function typeCustomer(name: string) {
  projectForm.customer = name
  if (suggestedContact) projectForm.contact = ''
  suggestedContact = false
}
function chooseCustomer(customer: Customer) {
  if (!projectForm.contact || suggestedContact) {
    projectForm.contact = customerContact(customer)
    suggestedContact = Boolean(projectForm.contact)
  }
  projectForm.customer = customer.name
}
function createCustomerProject(customer: Customer) {
  openProjectModal()
  chooseCustomer(customer)
  markModalClean()
}
function resetProjectForm(project?: Project) {
  suggestedContact = false
  Object.assign(projectForm, project ? { urgency: project.urgency ?? 'none', plannedStart: project.plannedStart ?? '', targetDate: project.targetDate ?? '', id: project.id, name: project.name, customer: project.customer, contact: project.contact, owner: project.owner, note: project.note, directoryPath: project.folder } : { urgency: 'none', plannedStart: '', targetDate: '', id: '', name: '', customer: '', contact: '', owner: '', note: '', directoryPath: '' })
}
function openProjectModal(project?: Project) { clearToast(); resetProjectForm(project); modal.value = 'project'; markModalClean() }
async function saveProject() {
  if (!projectForm.name.trim() || !projectForm.customer.trim() || !projectForm.owner.trim()) { showToast('请填写项目名称、客户和负责人', 'error'); return }
  const input = { urgency: projectForm.urgency, plannedStart: projectForm.plannedStart, targetDate: projectForm.targetDate, id: projectForm.id || undefined, name: projectForm.name, customer: projectForm.customer, contact: projectForm.contact, owner: projectForm.owner, note: projectForm.note }
  const saved = await run(() => window.workpack.saveProject(input), '已保存')
  if (typeof saved !== 'string') return
  modal.value = null
  const project = snapshot.value.projects.find(item => item.id === saved)
  if (project) void openProject(project)
}

const creatingFromCalendar = computed(() => view.value === 'calendar' && modal.value === 'event' && !eventForm.id)
let eventOwnerEdited = false
let calendarScheduling = false
const calendarReschedule = ref<CalendarEventDateField | null>(null)
function resetEventForm(project: Project | undefined, event?: BusinessEvent, date = localDateInput()) {
  eventOwnerEdited = false
  Object.assign(eventForm, event ? {
    urgency: event.urgency ?? 'inherit', deadline: event.deadline ?? '', id: event.id, projectId: event.projectId,
    templateIds: [...event.templateIds], name: event.name, date: event.date, owner: event.owner
  } : {
    urgency: 'inherit', deadline: '', id: '', projectId: project?.id ?? '', templateIds: [], name: '', date, owner: project?.owner ?? ''
  })
}
function openEventModal(project = activeProject.value, event?: BusinessEvent) {
  calendarScheduling = false
  calendarReschedule.value = null
  if (!project) return
  clearToast()
  resetEventForm(project, event)
  modal.value = 'event'
  markModalClean()
}
function scheduleCalendarEvent(project: Project, event: BusinessEvent, day: string) {
  if (event.date || event.deadline) return
  openEventModal(project, event)
  calendarScheduling = true
  eventForm.date = day || ''
  markModalClean()
}
function rescheduleCalendarEvent(project: Project, event: BusinessEvent, field: CalendarEventDateField) {
  if (!event[field]) return
  openEventModal(project, event)
  calendarReschedule.value = field
}
async function saveCalendarReschedule() {
  const field = calendarReschedule.value
  if (!field) return
  const project = snapshot.value.projects.find(project => project.id === eventForm.projectId)
  const event = project?.events.find(event => event.id === eventForm.id)
  const day = eventForm[field]
  if (!project || !event || !day) { showToast('请选择日期', 'error'); return }
  if ((event[field] ?? '') === day) { void requestCloseModal(); return }
  const saved = await run(() => window.workpack.updateEvent(calendarRescheduleInput(event, field, day)), '已调整日期')
  if (!saved) return
  calendarView.value = { ...calendarView.value, day, undated: false, selectedForScheduling: '', pendingFileIds: undefined }
  modal.value = null
  await nextTick()
  await nextTick()
  await calendarPage.value?.focusReschedule(event.id)
}
function newCalendarEvent(date: string, projectId: string) {
  calendarScheduling = false
  const projects = currentProjects.value
  const project = projects.length === 1 ? projects[0] : projects.find(item => item.id === projectId)
  clearToast()
  const deadline = calendarView.value.kind === 'deadline' && Boolean(date)
  resetEventForm(project, undefined, deadline ? '' : date)
  if (deadline) eventForm.deadline = date
  modal.value = 'event'
  markModalClean()
}
function chooseEventProject(id: string) {
  eventForm.projectId = id
  if (!eventOwnerEdited) eventForm.owner = currentProjects.value.find(project => project.id === id)?.owner ?? ''
}
async function saveEvent() {
  if (calendarReschedule.value) { await saveCalendarReschedule(); return }
  if (!eventForm.projectId) { showToast('请选择所属项目', 'error'); return }
  if (!eventForm.name.trim()) { showToast('请填写事项名称', 'error'); return }
  if (calendarScheduling && !eventForm.date && !eventForm.deadline) {
    if (!modalDirty.value) { void requestCloseModal(); return }
    showToast('请填写事项日期或资料截止日期', 'error')
    return
  }
  const fromCalendar = creatingFromCalendar.value || calendarScheduling
  const saved = eventForm.id
    ? await run(() => window.workpack.updateEvent({
        urgency: eventForm.urgency, deadline: eventForm.deadline, id: eventForm.id, projectId: eventForm.projectId, name: eventForm.name, date: eventForm.date, owner: eventForm.owner,
        addTemplateIds: eventForm.templateIds.filter(id => !linkedEventTemplates.value.has(id))
      }), '已保存')
    : await run(() => window.workpack.createLibraryEvent({ urgency: eventForm.urgency, deadline: eventForm.deadline, projectId: eventForm.projectId, templateIds: [...eventForm.templateIds], name: eventForm.name, date: eventForm.date, owner: eventForm.owner }), '已保存')
  if (!saved) return
  calendarScheduling = false
  modal.value = null
  const project = snapshot.value.projects.find(item => item.id === eventForm.projectId)
  const event = project?.events.find(item => item.id === (typeof saved === 'string' ? saved : eventForm.id))
  if (project && event) {
    if (fromCalendar) {
      const kind = calendarView.value.kind
      const day = kind === 'deadline' ? event.deadline || event.date : event.date || event.deadline
      const kindMatches = kind === 'all' || (kind === 'deadline' && Boolean(day) && event.deadline === day) ||
        (kind === 'business' && Boolean(day) && event.date === day)
      const query = calendarView.value.query
      const savedEntries = indexCalendar([{ ...project, events: [event] }], today.value, '', false, snapshot.value.outputs)
      const matching = !query.trim() || filterCalendarIndex(savedEntries, query)
        .days.get(day || '')?.some(entry => entry.event?.id === event.id)
      const visibleWhenPending = savedEntries.days.get(day || '')?.some(entry => entry.event?.id === event.id && !entry.complete)
      calendarView.value = {
        ...calendarView.value,
        selectedForScheduling: '',
        pendingFileIds: undefined,
        query: matching ? query : '',
        onlyPending: calendarView.value.onlyPending && Boolean(visibleWhenPending),
        kind: kindMatches ? kind : 'all',
        projectId: calendarView.value.projectId ? project.id : '',
        day: day || calendarView.value.day,
        undated: !day
      }
      await nextTick()
      const entry = await calendarPage.value?.entryButton(event.id)
      await showEventDrawer(project, event, entry)
      return
    }
    if (drawerOpen.value && activeEventId.value === event.id) return
    await openEvent(project, event)
  }
}
function resetTemplateForm(template?: Template) { Object.assign(templateForm, template ? { id: template.id, name: template.name, purpose: template.purpose ?? '', categoryId: template.categoryId ?? '' } : { id: '', name: '', purpose: '', categoryId: libraryCategory.value ?? '' }) }
function openTemplateModal(template?: Template) { clearToast(); resetTemplateForm(template); modal.value = 'template'; markModalClean() }
async function saveTemplate() {
  if (!templateForm.name.trim()) { showToast('请填写文件名称', 'error'); return }
  const saved = await highlightAddedRows(document.getElementById('library-panel-templates'), () => run(() => window.workpack.saveLibraryFile({ id: templateForm.id || undefined, name: templateForm.name, purpose: templateForm.purpose, categoryId: templateForm.categoryId || null }), '已保存'), modalOrigin)
  if (saved) modal.value = null
}
async function deleteTemplate(template: Template) {
  if (!await confirmAction('删除模板', `删除文件“${template.name}”？已创建事项和磁盘文件会保留。`)) return
  await flipRows(document.querySelector<HTMLElement>('main.view'), () => run(() => window.workpack.deleteLibraryFile(template.id), '已删除'))
}
function openOutputName({ id }: { id: string }) {
  const output = snapshot.value.outputs.find(row => row.id === id)
  if (!output) return
  const current = output.versions.find(row => row.version === output.currentVersion)
  Object.assign(outputNameForm, {
    id, name: output.name, original: output.name, file: current?.originalName || output.fileName, version: output.currentVersion
  })
  modal.value = 'outputName'
  markModalClean()
}
async function saveOutputName() {
  const saved = await run(() => window.workpack.renameOutput({ outputId: outputNameForm.id, name: outputNameForm.name }), '已修改显示名称')
  if (saved !== false) modal.value = null
}
const categoryError = ref('')
function openCategoryModal(category?: { id: string; name: string }) {
  categoryError.value = ''
  Object.assign(categoryForm, category ?? { id: '', name: '' })
  modal.value = 'category'
  markModalClean()
}
async function saveCategory() {
  const { id, name } = categoryForm
  const normalized = normalizeSearchText(name.trim())
  if (!normalized) categoryError.value = '请填写分类名称'
  else if (['全部分类', '未分类'].includes(normalized)) categoryError.value = '请换一个分类名称'
  else if (snapshot.value.categories.some(c => c.id !== id && normalizeSearchText(c.name) === normalized)) categoryError.value = '已有同名分类'
  else if (await run(() => window.workpack.saveLibraryCategory({ id: id || undefined, name: name.trim() }), '已保存')) modal.value = null
}
async function deleteCategory(category: { id: string; name: string }) {
  const count = snapshot.value.templates.filter(file => file.categoryId === category.id).length
  const detail = count ? `其中的 ${count} 份模板将移到「未分类」，文件会保留。` : ''
  if (!await confirmAction('删除分类', `删除分类“${category.name}”？${detail}`)) return
  const deleted = await run(() => window.workpack.deleteLibraryCategory(category.id), '已删除')
  if (deleted) libraryCategory.value = null
}
async function toggleProjectArchive(project: Project) {
  const archived = !project.archivedAt
  const action = archived ? '归档项目' : '取消归档'
  const summary = projectSummary(project)
  const incomplete = summary.total - summary.done
  const note = incomplete ? `${incomplete} 项待办未完成。` : ''
  const message = archived
    ? `归档「${project.name}」？${note}\n项目将从工作台、待处理和日历隐藏。资料保留，可在「已归档」中恢复。`
    : `将「${project.name}」移回当前项目？`
  if (!await confirmAction(action, message)) return
  const list = document.querySelector<HTMLElement>('.project-list')
  const index = list ? projectRows.value.findIndex(row => row.project.id === project.id) : -1
  const saved = await flipRows(pointerMotion() ? list : null, () =>
    run(() => window.workpack.setProjectArchived({ projectId: project.id, archived }), archived ? '项目已归档' : '已取消归档'))
  if (view.value === 'project' && activeProjectId.value === project.id) {
    document.querySelector<HTMLElement>('.detail-title-row .menu-trigger')?.focus({ preventScroll: true })
  } else if (list?.isConnected) {
    const triggers = list.querySelectorAll<HTMLElement>('.project-card .menu-trigger')
    const next = triggers[Math.min(index, triggers.length - 1)]
    const tab = document.querySelector<HTMLElement>('.projects-page [role="tab"][aria-selected="true"]')
    if (saved || document.activeElement === document.body) (next ?? tab)?.focus()
  }
}
async function deleteProject(project: Project) {
  const removed = await removeEntry('project', project, () => window.workpack.deleteProject(project.id),
    `“${project.name}”的事项、清单及附件记录将被删除。项目文件夹和实际文件会保留。`)
  if (removed) void go('projects')
}
async function importTemplateAssets(template: Template) {
  await run(() => window.workpack.importLibraryFile(template.id), '已导入')
}
async function removeTemplateAsset(assetId: string) {
  if (!await confirmAction('移除模板文件', '移除模板文件记录？原文件不会删除。')) return
  await run(() => window.workpack.removeTemplateAsset(assetId), '已移除')
}
async function exportTemplate(template: Template) {
  await run(() => window.workpack.exportTemplates(template.assets.map(asset => asset.id)), '已导出')
}

function resetItemForm(event: BusinessEvent, item?: Item) { Object.assign(itemForm, item ? { id: item.id, eventId: event.id, name: item.name, note: item.note } : { id: '', eventId: event.id, name: '', note: '' }) }
const calendarPage = ref<InstanceType<typeof CalendarPage>>()
let calendarItemOrigin: { eventId: string; ids: Set<string> } | undefined
function addCalendarItem(event: BusinessEvent) {
  calendarItemOrigin = { eventId: event.id, ids: new Set(event.items.map(item => item.id)) }
  openItemModal(event)
}
function openItemModal(event: BusinessEvent, item?: Item) { clearToast(); resetItemForm(event, item); modal.value = 'item'; markModalClean() }
async function saveItem() {
  if (!itemForm.name.trim()) { showToast('请填写文件名称', 'error'); return }
  const calendarOrigin = calendarItemOrigin
  const saved = await highlightAddedRows(calendarOrigin ? document.querySelector<HTMLElement>('.calendar-agenda-list') : drawerCard.value, () => run(() => window.workpack.saveItem({ id: itemForm.id || undefined, eventId: itemForm.eventId, name: itemForm.name, note: itemForm.note }), '已保存'), modalOrigin)
  if (saved) {
    const name = itemForm.name.trim()
    modal.value = null
    if (calendarOrigin) {
      const event = snapshot.value.projects.flatMap(project => project.events).find(event => event.id === calendarOrigin.eventId)
      const item = event?.items.find(item => !calendarOrigin.ids.has(item.id) && item.name === name)
      await nextTick()
      await calendarPage.value?.focusCreatedItem(calendarOrigin.eventId, item?.id)
    }
  }
}
function openTaskModal(item: Item) { Object.assign(taskForm,{itemId:item.id,name:''}); modal.value='task'; markModalClean() }
async function saveTask() {
  const container = drawerOpen.value ? drawerCard.value : document.querySelector<HTMLElement>('.calendar-agenda-list')
  const saved = await highlightAddedRows(container, () => run(() => window.workpack.saveDocumentTask({ ...taskForm }), '已添加'), modalOrigin)
  if (saved) modal.value = null
}
async function toggleTask(id:string,done:boolean,control:HTMLElement) {
  if (busy.value) return
  const baseSnapshot = snapshot.value
  const saved = await keepFocus(() => withBusyFocus(async () => {
    try {
      const update = await window.workpack.setDocumentTaskDone({ id, done })
      const updated = snapshot.value === baseSnapshot && update.id === id && update.done === done
        ? withTaskCompletion(baseSnapshot, update) : null
      if (updated) snapshot.value = updated
      else await refresh(false)
      return true
    } catch (error) {
      showToast(error instanceof Error ? error.message : '操作失败', 'error')
      return false
    }
  }), control)
  // A rejected "准备文件" usually means the attachment went missing on disk.
  if (saved === false) await refresh(false)
}
async function removeTask(id:string) { await run(() => window.workpack.deleteDocumentTask(id),'已删除') }
const retainedOwners = computed(() => {
  const projects = new Set<string>(), events = new Set<string>(), items = new Set<string>()
  for (const output of snapshot.value.outputs) {
    projects.add(output.projectId)
    events.add(output.eventId)
    items.add(output.itemId)
  }
  for (const record of snapshot.value.removed ?? []) {
    projects.add(record.projectId)
    if (record.eventId) events.add(record.eventId)
    if (record.itemId) items.add(record.itemId)
  }
  return { project: projects, event: events, item: items }
})

async function removeEntry(kind: Exclude<RemovalKind, 'output'>, entry: Project | BusinessEvent | Item, permanent: () => Promise<void>, warning: string) {
  const key = { project: 'projectId', event: 'eventId', item: 'itemId' } as const
  if (snapshot.value.editSessions.some(session => session[key[kind]] === entry.id)) {
    showToast('还有未处理的草稿。请先保存到项目或放弃草稿。', 'error')
    return
  }
  if (kind === 'project') {
    // The open drawer can belong to another project than the active page, so guard both independently.
    const details = [
      ...(entry.id === activeProjectId.value ? projectUnsavedDetails(null) : []),
      ...(entry.id === drawerProjectId.value ? drawerUnsavedDetails() : [])
    ]
    if (details.length && !await confirmDiscardUnsaved(details)) return
  }
  if (kind === 'event' && entry.id === activeEventId.value && !await canLeaveDrawer()) return
  const retain = retainedOwners.value[kind].has(entry.id)
  const message = retain
    ? `移除${removalLabels[kind]}「${entry.name}」？文件、待办、版本历史和最终版选择都会保留。可在左侧「已移除」中恢复。`
    : warning
  if (!await confirmAction((retain ? '移除' : '删除') + removalLabels[kind], message)) return
  const target = document.querySelector<HTMLElement>(kind === 'item' ? '.document-list' : 'main.view')
  const operation = retain ? () => window.workpack.removeRecord({ kind, targetId: entry.id }) : permanent
  const feedback = retain ? '已移除，可在「已移除」中恢复' : kind === 'project' ? '已删除，文件夹已保留' : '已删除'
  return flipRows(target, () => run(operation, feedback))
}
async function removeOutput(outputId: string) {
  const output = snapshot.value.outputs.find(entry => entry.id === outputId)
  if (!output || busy.value) return
  const current = output.versions.find(version => version.version === output.currentVersion)
  const fileName = current?.originalName || output.fileName
  if (!await confirmAction('移除产出', `移除产出「${output.name}」？\n当前版 V${output.currentVersion} · ${fileName}\n文件、历史版本和最终版选择会保留，可在左侧「已移除」中恢复。`)) return
  const removed = await flipRows(outputLibraryPanel.value?.outputTable ?? null, () => run(() => window.workpack.removeRecord({
    kind: 'output', targetId: output.id, expectedVersionId: current?.id ?? null
  }), '产出已移除，可在左侧「已移除」中恢复'))
  if (removed && drawerOpen.value) {
    await nextTick()
    drawerCard.value?.querySelector<HTMLElement>(`[data-search-key="item:${CSS.escape(output.itemId)}"]`)?.focus()
  }
}
const restoringId = ref('')
async function restoreRecord(record: RemovedRecord) {
  const context = removalContextText(record)
  const note = record.kind === 'output' ? '' : '\n单独移除的下级记录会留在「已移除」中。'
  if (!await confirmAction('恢复' + removalLabels[record.kind], `恢复${removalLabels[record.kind]}「${record.name}」？\n${context}${note}`)) return
  restoringId.value = record.id
  try {
    await flipRows(document.querySelector<HTMLElement>('.removed-list'), () => run(() => window.workpack.restoreRecord(record.id), '已恢复'))
  } finally { restoringId.value = '' }
}
async function removeItem(item: Item) {
  await removeEntry('item', item, () => window.workpack.deleteItem(item.id), `删除文件项「${item.name}」？附件关联会一并移除。`)
}
async function removeEvent(event: BusinessEvent) {
  const removed = await removeEntry('event', event, () => window.workpack.deleteEvent(event.id),
    `删除事项「${event.name}」？此事项的清单、工作副本和附件将一并删除。`)
  if (removed) closeDrawer(true)
  else if (removed === false) {
    await refresh(false)
    if (!activeEvent.value) closeDrawer(true)
  }
}
async function keepFocus<T>(action: () => Promise<T>, control: HTMLElement | null) {
  const result = await action()
  await nextTick()
  if (control?.isConnected && !control.hasAttribute('disabled')) control.focus({ preventScroll: true })
  return result
}
async function importAttachments(id: string, files?: File[]) { await run(() => window.workpack.importAttachments(id, files), '已添加附件') }
async function openAttachment(id: string) { await run(() => window.workpack.openAttachment(id), undefined, { readOnly: true }) }
async function openOutput(id: string) { await run(() => window.workpack.openOutput(id), undefined, { readOnly: true }) }
async function openOutputVersion(id: string) { await run(() => window.workpack.openOutputVersion(id), undefined, { readOnly: true }) }
function locateOutput(row: OutputLibraryRow) {
  const project = snapshot.value.projects.find(item => item.id === row.projectId)
  const event = project?.events.find(item => item.id === row.eventId)
  if (project && event) void openEvent(project, event, { projectPage: true })
}
async function relocateAttachment(id: string) { await run(() => window.workpack.relocateAttachment(id), '已重新关联') }
async function importOutput(itemId: string, outputId: string | null, file?: File) {
  const number = await saveOutputVersion(() => window.workpack.importOutput(itemId, outputId, file))
  if (typeof number === 'number') showToast(outputId ? `已添加为第 ${number} 版` : '已新增产出文件')
}
const outputTaskForm = reactive({
  itemId: '', outputId: '', displayName: '', note: '', operator: '', selected: [] as string[],
  tasks: [] as { id: string; name: string }[],
  outputs: [] as { id: string; name: string; currentId?: string }[]
})
const uploadDisplayName = computed(() => outputTaskForm.outputId ? '' : outputTaskForm.displayName.trim())
const uploadDetails = computed(() => {
  const note = outputTaskForm.note.trim()
  const operator = outputTaskForm.operator.trim()
  return note || operator ? { note, operator } : undefined
})
const uploadReady = computed(() => Boolean(uploadDisplayName.value || uploadDetails.value ||
  outputTaskForm.selected.length))
const outputTaskFile = shallowRef<File>()
function openOutputTasks(itemId: string, file?: File) {
  const item = snapshot.value.projects.flatMap(project => project.events.flatMap(event => event.items)).find(item => item.id === itemId)
  if (!item) return
  outputTaskFile.value = file
  Object.assign(outputTaskForm, {
    itemId, outputId: '', displayName: '', note: '', operator: '', selected: [],
    tasks: item.tasks.filter(task => !task.done).map(({ id, name }) => ({ id, name })),
    outputs: snapshot.value.outputs.filter(output => output.itemId === itemId).map(output => ({
      id: output.id, name: `${output.name} · ${output.fileName} · V${output.currentVersion}`,
      currentId: output.versions.find(version => version.version === output.currentVersion)?.id
    }))
  })
  clearToast()
  modal.value = 'outputTasks'
  markModalClean()
}
async function submitOutputTasks() {
  if (busy.value) return
  const outputId = outputTaskForm.outputId || null
  const tasks = outputTaskForm.tasks.filter(task => outputTaskForm.selected.includes(task.id)).map(({ id, name }) => ({ id, name }))
  const currentId = outputTaskForm.outputs.find(output => output.id === outputId)?.currentId
  const displayName = uploadDisplayName.value || undefined
  if (!uploadReady.value) return
  const number = await saveOutputVersion(() => window.workpack.importOutput(outputTaskForm.itemId, outputId, outputTaskFile.value,
    { tasks, displayName, details: uploadDetails.value, expectedCurrentVersionId: currentId }))
  if (typeof number !== 'number') return
  modal.value = null
  outputTaskFile.value = undefined
  showToast(outputId ? `已添加为第 ${number} 版` : '已新增产出文件')
}
const batchRows = ref<OutputLibraryRow[]>([])
const batchMode = ref<'' | 'current' | 'final'>('')
const batchResults = ref<import('../../shared/model').OutputBatchResult[] | null>(null)
function openBatchExport(rows: OutputLibraryRow[]) {
  batchRows.value = [...rows]
  batchMode.value = ''
  batchResults.value = null
  modal.value = 'batchExport'
  markModalClean()
}
async function submitBatchExport() {
  const mode = batchMode.value
  if (!mode || busy.value) return
  const items = batchRows.value.map(row => ({
    outputId: row.id, versionId: mode === 'current' ? row.currentId ?? null : row.final?.id ?? null
  }))
  const result = await run(() => window.workpack.exportOutputBatch({ mode, items }), undefined, { readOnly: true })
  if (Array.isArray(result)) batchResults.value = result
}

async function exportOutputVersion(id: string) {
  await run(() => window.workpack.exportOutputVersion(id), '已导出此版本', { readOnly: true })
}
async function setOutputFinal(output: ProjectOutput, version: OutputVersion | null) {
  const previous = finalVersion(output)
  const previousLabel = previous ? `V${previous.version}` : ''
  const question = !version
    ? `取消「${output.name}」的最终版 ${previousLabel}？所有版本都会保留。`
    : previous
      ? `将「${output.name}」的最终版从 ${previousLabel} 改为 V${version.version}（${version.originalName || version.fileName}）？`
      : `将「${output.name}」的 V${version.version}（${version.originalName || version.fileName}）设为最终版？后续新增版本会保留此选择。`
  if (!await confirmAction(version ? '指定最终版' : '取消指定最终版', question)) return
  const saved = await run(() => window.workpack.setOutputFinal({
    outputId: output.id, versionId: version?.id ?? null, expectedFinalId: output.finalVersionId ?? null
  }), version ? `已将 V${version.version} 设为最终版` : '已取消指定最终版')
  if (!saved) await refresh(false)
}
async function exportOutputFinal(outputId: string, versionId: string) {
  await run(() => window.workpack.exportOutputFinal({ outputId, versionId }), '已导出最终版', { readOnly: true })
}
async function restoreOutputVersion(version: OutputVersion) {
  if (!await confirmAction('恢复为新版本', `将「${version.fileName}」的 ${formatOutputVersion(version.version, version.label)} 恢复为新版本？已保存的版本都会保留。`)) return
  const number = await saveOutputVersion(() => window.workpack.restoreOutputVersion(version.id))
  if (typeof number === 'number') showToast(`已恢复为 ${formatOutputVersion(number)}`)
}
async function relocateOutputVersion(id: string) { await run(() => window.workpack.relocateOutputVersion(id), '已重新关联') }
async function removeAttachment(id: string, name: string) {
  if (!await confirmAction('删除附件', `确定删除附件「${name}」？本地文件也会一并删除，删除后无法恢复。`)) return
  await run(() => window.workpack.removeAttachment(id), '已删除附件')
}
async function deleteOutputVersion(input: { outputId: string; versionId?: string; name: string; versionLabel: string; isCurrent: boolean; visibleVersionCount: number }) {
  const promptText = input.visibleVersionCount <= 1
    ? `确定删除产出文件「${input.name}」（${input.versionLabel}）？本地文件与版本记录将一并删除，删除后在产出文件和事项中都不再显示。`
    : input.isCurrent
      ? `确定删除产出文件「${input.name}」的当前版本（${input.versionLabel}）？本地文件将一并删除，并自动恢复上一版本作为当前版本。`
      : `确定删除产出文件「${input.name}」的历史版本（${input.versionLabel}）？删除后将不再显示。若有单独保存的本地文件，也会一并删除。`
  const action = outputDeleteLabel(input.visibleVersionCount, input.isCurrent)
  if (!await confirmAction(action, `${promptText}\n\n注意：项目 .workpack 中的 Git 历史会保留，删除不等于安全擦除。`)) return
  await run(() => window.workpack.deleteOutputVersion({ outputId: input.outputId, versionId: input.versionId }), '已' + action)
}
async function deleteOutputFromLibrary(row: OutputLibraryRow) {
  const output = snapshot.value.outputs.find(entry => entry.id === row.id)
  if (!output) return
  const currentVersion = output.versions.find(version => version.version === output.currentVersion)
  await flipRows(outputLibraryPanel.value?.outputTable ?? null, () => deleteOutputVersion({
    outputId: output.id,
    versionId: currentVersion?.id,
    name: row.name,
    versionLabel: formatOutputVersion(row.currentVersion, row.currentVersionLabel),
    isCurrent: true,
    visibleVersionCount: visibleVersionCount(output)
  }))
}
const retainedCopiesProjectId = ref<string | null>(null)
function showRetainedCopies() {
  if (!activeProject.value) return
  retainedCopiesProjectId.value = activeProject.value.id
  modal.value = 'retainedCopies'
  markModalClean()
}
// Close the popup instead of showing a blank panel or another project's copies.
watch([modal, activeProject], () => {
  if (modal.value === 'retainedCopies' && (!activeProject.value || activeProject.value.id !== retainedCopiesProjectId.value)) modal.value = null
})

async function openProjectFolder(project: Project) { await run(() => window.workpack.openProject(project.id), undefined, { readOnly: true }) }
async function relocateProject(project: Project) { const moved = await run(() => window.workpack.relocateProject(project.id), '已重新定位'); if (moved) await refresh() }

function handleWorkspaceOutside(event: MouseEvent) {
  if (!(event.target as HTMLElement).closest('.workspace-control')) workspaceMenu.value = false
}
async function chooseStorage(kind: keyof StorageLocations) {
  if (busy.value) return
  await withBusyFocus(async () => {
    try {
      const result = await window.workpack.chooseStorageLocation(kind)
      if (!result) return
      if (kind === 'workspace' && result.locations.workspace !== storageLocations.value.workspace) {
        // A move keeps the current page and settings open, but previous locations are stale.
        pageLocations.value = [{ view: 'home', projectId: null }]
        if (view.value !== 'home') pageLocations.value.push(currentLocation())
        pageLocationIndex.value = pageLocations.value.length - 1
      }
      storageLocations.value = result.locations
      unavailableStorage.value = result.unavailable
      storageNotice.value = result.warning ?? ''
      await refresh(false)
      showToast('存储位置已更新')
    } catch (error) { showToast(error instanceof Error ? error.message : '更改存储位置失败', 'error') }
  })
}

async function openLocalLinearProject(id: string) {
  await refresh(false)
  const project = snapshot.value.projects.find(row => row.id === id)
  if (!project) { showToast('请刷新项目列表后查看关联。', 'error'); return }
  linearDirty.value = false
  modal.value = null
  void openProject(project)
}

async function selectSettingsTab(tab: SettingsTab) {
  if (busy.value || tab === settingsTab.value) return
  if (!await confirmDiscardUnsaved(linearDirty.value ? ['设置「Linear」页签的修改'] : [])) return
  linearDirty.value = false
  settingsTab.value = tab
}

async function navigateSettingsTabs(event: KeyboardEvent) {
  if (busy.value) return
  const tablist = event.currentTarget as HTMLElement
  if (!(event.target instanceof HTMLButtonElement) || event.target.role !== 'tab') return
  const index = settingsTabs.findIndex(tab => tab.id === settingsTab.value)
  let next: SettingsTab
  if (event.key === 'Home') next = settingsTabs[0].id
  else if (event.key === 'End') next = settingsTabs[settingsTabs.length - 1].id
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = settingsTabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + settingsTabs.length) % settingsTabs.length].id
  else return
  event.preventDefault()
  // Focus only after the tab actually switched, so a cancelled confirmation keeps the focus in place.
  await selectSettingsTab(next)
  tablist.querySelector<HTMLButtonElement>(`#settings-tab-${settingsTab.value}`)?.focus()
}

let editorScan = 0

function sameEditorPreference(left: EditorPreference, right: EditorPreference) {
  return left.preferredEditorId === right.preferredEditorId && left.customEditorPath === right.customEditorPath
}

async function loadEditors(announce = false) {
  const scan = ++editorScan
  const initialPreference = { ...editorPreference.value }
  try {
    const [pref, detected] = await Promise.all([window.workpack.editorPreference(), window.workpack.detectEditors()])
    // A newer scan owns the list. A preference change during this scan keeps the new selection.
    if (scan !== editorScan) return
    if (sameEditorPreference(editorPreference.value, initialPreference)) editorPreference.value = pref
    editors.value = detected
    if (announce) showToast('编辑器列表已更新')
  } catch (error) {
    if (scan !== editorScan) return
    if (announce) showToast(error instanceof Error ? error.message : '无法检测编辑器', 'error')
  }
}

async function selectPreferredEditor(editorId: string) {
  const saved = await run(
    () => window.workpack.saveEditorPreference({ preferredEditorId: editorId, customEditorPath: editorPreference.value.customEditorPath }),
    '已更新默认编辑器',
    { readOnly: true }
  )
  if (saved && typeof saved === 'object') editorPreference.value = saved
}

async function chooseCustomEditor() {
  if (busy.value) return
  await withBusyFocus(async () => {
    try {
      const selected = await window.workpack.chooseCustomEditor()
      if (!selected) return
      editorPreference.value = await window.workpack.saveEditorPreference({ preferredEditorId: 'custom', customEditorPath: selected })
      const scan = ++editorScan
      const detected = await window.workpack.detectEditors()
      if (scan !== editorScan) return
      editors.value = detected
      showToast('已设置自定义编辑器')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法设置自定义编辑器', 'error')
    }
  })
}

async function clearCustomEditor() {
  if (busy.value) return
  await withBusyFocus(async () => {
    try {
      const nextPreferred = editorPreference.value.preferredEditorId === 'custom' ? 'system' : editorPreference.value.preferredEditorId
      editorPreference.value = await window.workpack.saveEditorPreference({ preferredEditorId: nextPreferred, customEditorPath: '' })
      const scan = ++editorScan
      const detected = await window.workpack.detectEditors()
      if (scan !== editorScan) return
      editors.value = detected
      showToast('已移除自定义编辑器')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法移除自定义编辑器', 'error')
    }
  })
}

async function openEditorFolder(editorId: string) {
  await run(() => window.workpack.openEditorFolder(editorId), undefined, { readOnly: true })
}

function upsertEditSession(session: EditSession) {
  const index = snapshot.value.editSessions.findIndex(entry => entry.id === session.id)
  const editSessions = snapshot.value.editSessions.map((entry, current) => current === index ? session : entry)
  snapshot.value = { ...snapshot.value, editSessions: index >= 0 ? editSessions : [...editSessions, session] }
}

function openTemplateEditModal(template: Template) {
  const firstAsset = template.assets.find(asset => asset.exists && isSupportedDocumentName(asset.name))
  if (!firstAsset) {
    showToast(template.assets.some(asset => asset.exists) ? '此文件类型请在项目文件夹中确认后手动打开。' : '请先导入模板文件。', 'error')
    return
  }
  const projects = templateEditProjects.value
  if (!projects.length) { showToast('请先在项目中创建事项，再新建草稿。', 'error'); return }
  clearToast()
  const project = projects[0]
  const preferredAvailable = availableEditors.value.some(editor => editor.id === editorPreference.value.preferredEditorId)
  Object.assign(templateEditForm, {
    templateId: template.id,
    assetId: firstAsset.id,
    templateName: template.name,
    projectId: project.id,
    eventId: project.events[0]?.id ?? '',
    editorId: preferredAvailable ? editorPreference.value.preferredEditorId : 'system',
    fileName: firstAsset.name
  })
  modal.value = 'templateEdit'
  markModalClean()
}

watch(() => templateEditForm.projectId, projectId => {
  if (modal.value !== 'templateEdit') return
  const project = snapshot.value.projects.find(item => item.id === projectId)
  if (!project?.events.some(event => event.id === templateEditForm.eventId)) {
    templateEditForm.eventId = project?.events[0]?.id ?? ''
  }
})

async function submitTemplateEditModal() {
  if (!templateEditForm.eventId) { showToast('请选择事项。', 'error'); return }
  const session = await run(
    () => window.workpack.startTemplateEdit({
      eventId: templateEditForm.eventId,
      templateId: templateEditForm.templateId,
      assetId: templateEditForm.assetId,
      editorId: templateEditForm.editorId,
      fileName: templateEditForm.fileName.trim() || undefined
    }),
    '已打开项目草稿'
  )
  if (!session || typeof session !== 'object') return
  modal.value = null
  const project = snapshot.value.projects.find(item => item.id === session.projectId)
  const event = project?.events.find(item => item.id === session.eventId)
  if (project && event) void openEvent(project, event, { projectPage: true })
}

async function startTemplateEdit(itemId: string, editorId?: string, assetId?: string) {
  await run(() => window.workpack.startTemplateEdit({ itemId, editorId, assetId }), '已打开项目草稿')
}
async function startAttachmentEdit(attachmentId: string, editorId?: string) {
  await run(() => window.workpack.startAttachmentEdit({ attachmentId, editorId }), '已打开附件副本')
}
async function startOutputEdit(outputId: string, editorId?: string, versionId?: string) {
  const session = await run(() => window.workpack.startOutputEdit({ outputId, versionId, editorId }), '已打开新版本草稿')
  if (session === false) await refresh(false)
  return session
}
async function editOutputNewVersion(row: OutputLibraryRow) {
  const state = outputLibraryActionState(row)
  if (!state.canEdit) { showToast(state.warning || '当前产出不可编辑。', 'error'); return }
  const session = await startOutputEdit(row.id)
  if (!session || typeof session !== 'object') return
  const project = snapshot.value.projects.find(item => item.id === row.projectId)
  const event = project?.events.find(item => item.id === row.eventId)
  if (project && event) void openEvent(project, event, { projectPage: true })
}
async function reopenEditSession(sessionId: string, editorId?: string) {
  await run(() => window.workpack.reopenEditSession({ sessionId, editorId }), undefined, { readOnly: true })
}
async function openEditSessionFolder(sessionId: string) {
  await run(() => window.workpack.openEditSessionFolder(sessionId), undefined, { readOnly: true })
}
async function refreshEditSession(sessionId: string) {
  const updated = await run(() => window.workpack.refreshEditSession(sessionId), undefined, { readOnly: true })
  if (updated && typeof updated === 'object') upsertEditSession(updated)
  return updated
}
async function draftInboxAction(action: 'reopen' | 'folder' | 'refresh', sessionId: string, origin: HTMLElement) {
  if (busy.value) return
  if (action === 'reopen') await reopenEditSession(sessionId)
  else if (action === 'folder') await openEditSessionFolder(sessionId)
  else {
    const updated = await refreshEditSession(sessionId)
    if (updated && typeof updated === 'object') showToast('草稿状态已刷新')
  }
  await nextTick()
  if (view.value !== 'templates' || libraryTab.value !== 'drafts' || (document.activeElement !== document.body && document.activeElement !== origin)) return
  if (origin.isConnected) origin.focus({ preventScroll: true })
  else draftSearchField.value?.focus()
}
const savingSessionId = ref<string | null>(null)
async function commitEditSession(sessionId: string, selectedFile?: string) {
  if (busy.value || savingSessionId.value) return false
  savingSessionId.value = sessionId
  try {
    const result = await saveOutputVersion(() => window.workpack.commitEditSession({ sessionId, selectedFile, completePrepTask: true }), '已保存为项目产出')
    return result !== false
  } finally { savingSessionId.value = null }
}
async function saveDraftFromInbox(sessionId: string) {
  const session = snapshot.value.editSessions.find(entry => entry.id === sessionId)
  if (!session || !canSaveDraftDirectly(session, snapshot.value.editSessions)) {
    showToast('草稿状态已变化，请定位事项核对后保存。', 'error')
    return false
  }
  return commitEditSession(sessionId)
}
async function discardEditSession(sessionId: string) {
  if (!await confirmAction('放弃草稿', '放弃这份草稿？当前草稿将删除，另存件会保留。')) return
  await run(() => window.workpack.discardEditSession(sessionId), '已放弃草稿')
}
async function resolveOutputVersion(input: ResolveOutputVersionInput) {
  const message = input.action === 'confirm'
    ? '已确认版本关联'
    : input.action === 'unlink'
      ? '已撤回版本关联。请重新确认该版本。'
      : input.action === 'dismiss'
        ? `已标记 ${formatOutputVersion(input.version)} 缺少原件`
        : `已将附件关联为 ${formatOutputVersion(input.version)}`
  await run(() => window.workpack.resolveOutputVersion(input), message)
}
async function updateOutputVersionLabel(versionId: string, label: string, restoreFocus = false) {
  const updated = await run(() => window.workpack.updateOutputVersionLabel({ versionId, label }), '已更新版本标签')
  if (updated !== false && restoreFocus && drawerOpen.value) {
    await nextTick()
    document.querySelector<HTMLButtonElement>(`[data-version-tag="${versionId}"]`)?.focus({ preventScroll: true })
  }
}
async function reconcileOutputHistoryFromBackup() {
  const result = await run(() => window.workpack.reconcileOutputHistoryFromBackup())
  if (!result || typeof result !== 'object') return
  const parts = [`确认 ${result.confirmed} 条`, `撤回关联 ${result.revoked} 条`]
  if (result.protectedFinals) parts.push(`保留 ${result.protectedFinals} 个已指定最终版`)
  if (result.mismatched) parts.push(`${result.mismatched} 条缺少文件或内容与备份不同`)
  parts.push(`待确认 ${result.remainingPending} 条`)
  showToast(`已核对备份。${parts.join('，')}。`, result.mismatched > 0 ? 'error' : 'success')
}

function modalTrigger() {
  const active = document.activeElement as HTMLElement | null
  return active?.closest('.action-menu')?.querySelector<HTMLButtonElement>(':scope > button')
    ?? active?.closest('.workspace-control')?.querySelector<HTMLButtonElement>('.workspace-switch')
    ?? active
}
const confirmation = ref<InstanceType<typeof ActionConfirmation> | null>(null)
function confirmAction(action: string, message: string) {
  // A menu item disappears on selection. Let the dialog restore focus to its persistent trigger.
  modalTrigger()?.focus({ preventScroll: true })
  return confirmation.value?.ask(action, message) ?? false
}
let modalOrigin: HTMLElement | null = null
let unsubscribeEditSession: (() => void) | null = null
watch(modal, value => {
  if (value) {
    modalOrigin = modalTrigger()
    focusModal()
  }
  else {
    modalBaseline.value = ''
    calendarItemOrigin = undefined
    calendarReschedule.value = null
    if (modalOrigin?.isConnected) nextTick(() => modalOrigin?.focus({ preventScroll: true }))
    else if (drawerOpen.value) focusDrawer()
  }
})
watch(drawerOpen, open => { if (open) focusDrawer() })
const outputCheckEventId = computed(() => drawerOpen.value ? activeEventId.value : null)
const libraryContentScope = computed(() => showingOutputs.value && !outputCheckEventId.value ? outputLibraryPanel.value?.contentScope : undefined)
watch([snapshotGeneration, outputCheckEventId, libraryContentScope], ([, eventId, scope], _, onCleanup) => {
  const currentOutputs = snapshot.value.outputs
  if (!eventId && !scope?.outputIds.length) return
  if (eventId && !currentOutputs.some(output => output.eventId === eventId)) return
  let active = true
  onCleanup(() => {
    active = false
    void window.workpack.checkEventOutputContents(null).catch(() => {})
  })
  const check = eventId ? window.workpack.checkEventOutputContents(eventId) : window.workpack.checkLibraryOutputContents(scope!)
  void check.then(outputs => {
    if (!active || currentOutputs !== snapshot.value.outputs || eventId !== outputCheckEventId.value || scope !== libraryContentScope.value) return
    const next = withCheckedOutputs(snapshot.value, outputs)
    if (next !== snapshot.value) snapshot.value = next
  }).catch(() => {})
})
const update = shallowRef<UpdateState>()
const hasUpdate = computed(() => Boolean(update.value?.nextVersion))
const updating = ref(false)
let offUpdate: (() => void) | undefined
let offUpdateQuit: (() => void) | undefined
async function runUpdate(action: () => Promise<void>) {
  if (updating.value) return
  const control = document.activeElement as HTMLElement | null
  const panel = control?.closest<HTMLElement>('.update-panel')
  // Keep Esc and Tab inside the dialog when the clicked button disappears or becomes disabled.
  panel?.focus({ preventScroll: true })
  updating.value = true
  try { await action() }
  catch (error) {
    showToast(error instanceof Error ? error.message : '软件更新失败，请重试。', 'error')
    update.value = await window.workpack.updateState().catch(() => update.value)
  } finally {
    updating.value = false
    await nextTick()
    if (panel && document.activeElement === panel && control?.isConnected && !control.matches(':disabled')) {
      control.focus({ preventScroll: true })
    }
  }
}
function installUpdate(restart: boolean) {
  if (busy.value || loading.value || savingPendingView || updating.value) {
    showToast('请等当前操作完成后再更新。', 'error')
    return
  }
  if (modalDirty.value || issueSource.value?.dirty || projectSource.value?.dirty || checklist.value?.editingVersionId) {
    showToast('请先保存或取消正在编辑的内容，再安装更新。', 'error')
    return
  }
  void runUpdate(() => window.workpack.installUpdate(restart))
}
const updateActions = {
  check: () => runUpdate(() => window.workpack.checkForUpdates()),
  download: () => runUpdate(() => window.workpack.downloadUpdate()),
  install: () => installUpdate(true),
  preferences: (value: UpdatePreferences) => runUpdate(() => window.workpack.saveUpdatePreferences(value))
}
onMounted(() => {
  offUpdate = window.workpack.onUpdateState(state => { update.value = state })
  offUpdateQuit = window.workpack.onUpdateQuit(() => installUpdate(false))
  void window.workpack.updateState().then(state => { update.value ??= state }).catch(() => showToast('无法读取更新设置。', 'error'))
  refresh()
  if (props.workspaceNotice) showToast(props.workspaceNotice)
  void loadEditors()
  unsubscribeEditSession = window.workpack.onEditSessionChanged(upsertEditSession)
  window.workpack.storageLocations().then(value => { storageLocations.value = value }).catch(() => {})
  window.workpack.unavailableStorage().then(kinds => {
    unavailableStorage.value = kinds
    const labels = storageKinds.filter(kind => kinds.includes(kind.key)).map(kind => kind.label)
    if (labels.length) showToast(`${labels.join('、')}当前不可用，请连接所在磁盘或在设置中重新选择`, 'error')
  }).catch(() => {})
  document.addEventListener('click', handleModalClick, true)
  document.addEventListener('click', handleWorkspaceOutside)
  document.addEventListener('keydown', searchShortcut)
  window.addEventListener('beforeunload', guardWindowClose)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', guardWindowClose)
  offUpdate?.()
  offUpdateQuit?.()
  unsubscribeEditSession?.()
  document.removeEventListener('click', handleModalClick, true)
  document.removeEventListener('click', handleWorkspaceOutside)
  document.removeEventListener('keydown', searchShortcut)
  if (toastTimer) clearTimeout(toastTimer)
  clearTimeout(pageEnteringTimer)
  pageFade?.cancel()
  clearTimeout(copiedPathTimer)
})
</script>

<template>
  <div class="app-shell" :class="{ 'sidebar-collapsed': sidebarCollapsed }" :inert="update?.phase === 'installing'">
    <nav class="sidebar-tools" aria-label="页面导航" :inert="drawerOpen || Boolean(modal)">
      <button class="icon-button sidebar-toggle" type="button" :aria-label="sidebarCollapsed ? '展开侧栏' : '折叠侧栏'" :title="sidebarCollapsed ? '展开侧栏' : '折叠侧栏'" aria-controls="workspace-sidebar" :aria-expanded="!sidebarCollapsed" @click="toggleSidebar"><UiIcon :name="sidebarCollapsed ? 'sidebar-collapsed' : 'sidebar'" /></button>
      <button class="icon-button" type="button" aria-label="返回上一步" title="返回上一步（Alt+←）" :disabled="previousPageIndex < 0 || busy || loading" @click="travelPage(-1)"><UiIcon name="back" /></button>
      <button class="icon-button" type="button" aria-label="前进一步" title="前进一步（Alt+→）" :disabled="nextPageIndex < 0 || busy || loading" @click="travelPage(1)"><UiIcon name="forward" /></button>
    </nav>
    <aside id="workspace-sidebar" class="sidebar" :inert="sidebarCollapsed || drawerOpen || Boolean(modal)">
      <div class="workspace-control" @focusout="workspaceFocusOut">
        <button ref="workspaceTrigger" type="button" class="workspace-switch" aria-controls="workspace-menu" :aria-expanded="workspaceMenu" @click="toggleWorkspaceMenu" @keydown.esc.stop.prevent="closeWorkspaceMenu"><span class="workspace-name">我的工作空间</span><span v-if="hasUpdate" class="update-dot" role="img" aria-label="有新版本"></span><UiIcon name="chevrons-up-down" /></button>
        <Transition name="wp-popover" :css="motionEnabled" @before-leave="inertOnLeave"><div v-if="workspaceMenu" id="workspace-menu" class="workspace-popover" @click.stop @keydown.esc.stop.prevent="workspaceEscape">
          <button type="button" @click="openNewsModal"><UiIcon name="news" /><span>News</span><span v-if="hasUpdate" class="update-dot" role="img" aria-label="有新版本"></span></button>
          <button type="button" @click="openLicenseModal"><UiIcon name="license" /><span>许可说明</span></button>
          <button type="button" @click="openSettingsModal"><UiIcon name="settings" /><span>设置</span></button>
        </div></Transition>
      </div>
      <SidebarNav :key="storageLocations.workspace" :workspace="storageLocations.workspace"
        :current="sidebarPage" :counts="{ pending: navPending, drafts: navDrafts }"
        :sweep-clock="sweepPendingClock" :inactive="sidebarCollapsed || drawerOpen || Boolean(modal) || update?.phase === 'installing'" @navigate="go" @drafts="go('templates', null, 'drafts')" />
    </aside>

    <section class="content-shell" :aria-hidden="drawerOpen ? 'true' : undefined">
      <header class="topbar" :inert="drawerOpen || Boolean(modal)">
        <div class="breadcrumb">
          <NavIcon class="breadcrumb-icon" :name="sidebarPage === 'templates' ? 'library' : sidebarPage" />
          <button v-if="view === 'project'" class="breadcrumb-link" @click="go('projects')">项目</button>
          <button v-else-if="view === 'customer'" class="breadcrumb-link" @click="backToCustomers">客户档案</button>
          <button v-else-if="view === 'templates' && libraryTab !== 'templates'" class="breadcrumb-link" @click="libraryTab = 'templates'">文件库</button>
          <span v-else-if="view === 'templates'">文件库</span>
          <UiIcon v-if="view === 'project' || view === 'customer' || view === 'templates'" name="back" class="breadcrumb-divider" />
          <UiIcon v-if="view === 'templates'" :name="libraryTab === 'drafts' ? 'edit' : 'file'" class="breadcrumb-icon" />
          <component :is="view === 'home' && !loading && !errorMessage ? 'h1' : 'span'" class="breadcrumb-current" :title="currentBreadcrumb">{{ currentBreadcrumb }}</component>
        </div>
        <div class="topbar-actions"><GlobalSearch ref="globalSearch" :key="storageLocations.workspace" :projects="snapshot.projects" :outputs="snapshot.outputs" :disabled="drawerOpen || Boolean(modal) || busy"
          @select="selectGlobalSearch" @empty="go('projects')" @missing="showToast('没有找到匹配的项目或文件', 'error')" /></div></header>

      <main class="view" :class="{ 'is-entering': pageEntering }" :inert="drawerOpen || Boolean(modal)" tabindex="-1">
        <div v-if="loading" class="loading-state"><span class="spinner"></span><p>加载中…</p></div>
        <div v-else-if="errorMessage" class="error-state"><div class="empty-icon"><UiIcon name="error" /></div><h2>读取失败</h2><p>{{ errorMessage }}</p><button class="button primary" @click="refresh"><span>重试</span></button></div>

        <template v-else>
          <Workbench v-if="view === 'home'" key="home" v-model:sort="homeSort" v-model:expanded="homeExpanded"
            :snapshot="snapshot" :current-projects="currentProjects" :rows="itemRows" :today="today" :busy="busy" :retry-recovery="retryOutputRecovery" @removed="go('removed')"
            @project="openProject" @event="openEvent" @pending="openPendingGroup" @overdue="openPendingOverdue" @agenda="openAgenda" @unplanned="openUnplanned" />
          <CustomerDirectory v-else-if="view === 'customers'" v-model="customerList"
            :directory="directory" :busy="busy" @open="openCustomer($event.name)" @create="openCustomerModal()" />
          <CustomerDetail v-else-if="view === 'customer' && activeCustomer" :key="activeCustomer.name" v-model="customerView"
            :customer="activeCustomer" :outputs="snapshot.outputs" :busy="busy" @edit="openCustomerModal(activeCustomer)"
            @remove="deleteCustomer(activeCustomer)" @create="createCustomerProject(activeCustomer)" @project="openProject" @locate="locateCustomerRecord" />
          <section v-else-if="view === 'projects'" key="projects" class="page-section projects-page">
            <div class="page-heading">
              <div class="project-scope">
                <h1>项目</h1>
                <ViewTabs v-model="projectScope" label="项目归档状态" panel="project-results" :tabs="projectScopes" />
              </div>
              <div class="heading-actions">
                <div class="segmented project-layout" role="group" aria-label="项目视图" v-slide-indicator>
                  <button :aria-pressed="projectCards" :class="{ active: projectCards }" @click="setProjectCards(true)">卡片</button>
                  <button :aria-pressed="!projectCards" :class="{ active: !projectCards }" @click="setProjectCards(false)">列表</button>
                </div>
                <button class="button primary" @click="openProjectModal()"><UiIcon name="plus" /><span>新建项目</span></button>
              </div>
            </div>
            <div id="project-results" role="tabpanel" :aria-labelledby="'project-results-' + projectScope">
            <FilterSearch class="filter-bar project-filters" v-model="projectFilter.keyword" label="搜索项目" placeholder="搜索项目、客户或负责人" :other-filters="projectFilterCount" @reset="clearProjectFilters">
              <div v-slide-indicator class="segmented" role="group" aria-label="项目完成状态"><button v-for="option in statusOptions" :key="option.value" :aria-pressed="projectFilter.status === option.value" :class="{ active: projectFilter.status === option.value }" @click="projectFilter.status = option.value">{{ option.value === 'open' ? '进行中' : option.label }}</button></div>
              <FilterSelect v-model="projectFilter.targetDate" label="目标日期" reset="all" title="已逾期指目标日期已过且仍有资料缺口。未来7天为明日至第7天。"><option value="all">目标日期：全部</option><option value="overdue">目标日期：已逾期</option><option value="today">目标日期：今天</option><option value="next7">目标日期：未来7天</option><option value="unset">目标日期：未设置</option></FilterSelect>
              <label v-if="scopedProjects.length > 1 && scopedProjects.some(p => p.targetDate || (p.urgency && p.urgency !== 'none'))" class="date-sort"><select v-model="projectSort" aria-label="项目排序"><option value="default">默认排序</option><option value="ascending">按名称 A–Z</option><option value="descending">按名称 Z–A</option><option value="date">按目标日期排序</option><option value="urgency">按紧急程度排序</option></select></label>
            </FilterSearch>
            <div v-fade-on-change="[projectScope, projectCards, projectSort, projectFilter.status, projectFilter.targetDate, projectFilter.customer, projectFilter.owner].join('|')"
              class="project-list" :class="{ 'project-grid': projectCards }">
              <div v-if="scopedProjects.length || projectFilter.customer || projectFilter.owner" class="project-columns">
                <span><ColumnFilter label="名称" sortable :direction="projectNameDirection" @sort="projectSort = $event ?? 'default'" /></span>
                <span v-for="column in projectColumns" :key="column.label"><ColumnFilter v-bind="column" /></span>
                <template v-if="!projectCards"><span>事项</span><span>进度</span><span>操作</span></template>
              </div>
              <article v-for="{ project, summary, complete, overdue } in projectRows" :key="project.id" :data-flip-key="project.id" class="project-card" :class="{ complete }">
                <button v-if="projectCards" class="project-card-main" @click="openProject(project)">
                  <span class="project-title">
                    <UiIcon :name="complete ? 'check' : 'cube'" class="project-mark" />
                    <span class="project-title-text">
                      <span class="project-list-name"><strong>{{ project.name }}</strong><ProjectUrgency :level="project.urgency" /></span>
                      <span v-if="project.customer" class="project-customer" :title="project.customer">{{ project.customer }}</span>
                    </span>
                  </span>
                  <span class="card-meta">
                    <span class="project-owner"><span class="owner-avatar" aria-hidden="true">{{ project.owner.slice(0, 1) }}</span>{{ project.owner }}</span>
                    <small v-if="project.archivedAt" class="project-date-line" :title="'归档时间 ' + formatTimestamp(project.archivedAt)"><UiIcon name="archive" /><span class="visually-hidden">归档</span>{{ formatDate(localDateInput(new Date(project.archivedAt)), today) }}</small>
                    <small v-else-if="project.targetDate || project.plannedStart" class="project-date-line" :class="{ overdue }">
                      <UiIcon name="event" />{{ project.targetDate ? '目标 ' + formatDate(project.targetDate, today) : '开始 ' + formatDate(project.plannedStart || '', today) }}
                      <span v-if="overdue">已逾期</span>
                    </small>
                  </span>
                  <span class="project-progress">
                    <strong v-if="summary.total"><MotionNumber :value="summary.percent" />%</strong>
                    <small v-if="summary.total">已完成 {{ summary.done }} 项，共 {{ summary.total }} 项</small>
                    <small v-else>暂无待办</small>
                    <AttachmentHealth :count="summary.missingAttachments" />
                    <span class="progress-track"><i :style="{ width: summary.percent + '%' }"></i></span>
                  </span>
                </button>
                <button v-else class="project-card-main" @click="openProject(project)"><span class="project-title"><UiIcon name="cube" class="project-mark" /><span class="project-title-text"><span class="project-list-name"><strong>{{ project.name }}</strong><ProjectUrgency :level="project.urgency" /></span><small v-if="project.archivedAt" class="project-date-line" :title="'归档时间 ' + formatTimestamp(project.archivedAt)"><UiIcon name="archive" /><span class="visually-hidden">归档</span>{{ formatDate(localDateInput(new Date(project.archivedAt)), today) }}</small><small v-else-if="project.targetDate || project.plannedStart" class="project-date-line" :class="{ overdue }">{{ project.targetDate ? '目标 ' + formatDate(project.targetDate, today) : '开始 ' + formatDate(project.plannedStart || '', today) }}{{ overdue ? ' · 已逾期' : '' }}</small></span></span><span class="project-customer" :title="project.customer">{{ project.customer }}</span><span class="project-owner" :title="`负责人：${project.owner}`">{{ project.owner }}</span><span class="project-events" :title="`${project.events.length} 项事项`">{{ project.events.length }}</span><span class="project-progress"><span class="progress-track"><i :style="{ width: `${summary.percent}%` }"></i></span><strong><MotionNumber :value="summary.percent" />%</strong><AttachmentHealth :count="summary.missingAttachments" /></span></button>
                <div class="project-card-footer"><button class="icon-button" aria-label="打开文件夹" title="打开文件夹" :disabled="busy" @click="openProjectFolder(project)"><UiIcon name="project" /></button><ActionMenu :label="`${project.name}操作`" :disabled="busy"><button @click="openProjectModal(project)"><UiIcon name="edit" />编辑项目</button><button v-if="!project.folderExists" @click="relocateProject(project)"><UiIcon name="project" />重新定位</button><button @click="toggleProjectArchive(project)"><UiIcon :name="project.archivedAt ? 'restore' : 'archive'" />{{ project.archivedAt ? '取消归档' : '归档项目' }}</button><hr><button class="danger" @click="deleteProject(project)">{{ retainedOwners.project.has(project.id) ? '移除项目' : '删除项目' }}</button></ActionMenu></div>
                <span v-if="!project.folderExists" class="project-folder-warning"><UiIcon name="warning" />目录不可用<button class="link" @click="relocateProject(project)">重新定位</button></span>
              </article>
              <div v-if="!filteredProjects.length" class="empty"><UiIcon name="cube" class="empty-icon" /><h3>{{ scopedProjects.length ? '没有符合条件的项目' : projectScope === 'archived' ? '暂无已归档项目' : snapshot.projects.length ? '项目均已归档' : '还没有项目' }}</h3></div>
            </div><div class="list-footer">共 {{ filteredProjects.length }} 个项目</div>
            </div>
          </section>

          <section v-else-if="view === 'pending'" key="pending" class="page-section pending-page">
            <div class="page-heading">
              <h1>待处理事项</h1>
              <button v-if="shortcut" class="shortcut-filter" :aria-label="'取消筛选 ' + shortcut.label" @click="shortcut = null">{{ shortcut.label }}<UiIcon name="close" /></button>
            </div>
            <FilterSearch class="filter-bar pending-toolbar pending-filters" v-model="visibleFilter.keyword" label="搜索待处理" placeholder="搜索项目、事项、文件或待办"
              :other-filters="shortcut ? undefined : pendingFilterCount" @reset="clearPendingFilters">
              <select class="pending-group-by" aria-label="分组" :value="pendingGroupBy" @change="setPendingGroupBy(($event.target as HTMLSelectElement).value as PendingGroupBy)">
                <option v-for="(label, key) in groupLabels" :key="key" :value="key">{{ label }}</option>
              </select>
              <ColumnFilter class="pending-more" label="更多筛选" clear-label="清除更多筛选" :active-label="pendingExtraLabel" @clear="clearPendingExtras">
                <div class="pending-extra">
                  <div v-if="groupedFilter" :key="groupedFilter.label"><strong>{{ groupedFilter.label }}</strong>
                    <ColumnOptions :label="groupedFilter.label" :value="groupedFilter.value" :options="groupedFilter.options"
                      :counts="groupedFilter.counts" @select="groupedFilter.onSelect" />
                  </div>
                  <div><strong>客户</strong>
                    <ColumnOptions label="客户" :value="visibleFilter.customer" :options="customerChoices" :counts="() => pendingCounts('customer')" @select="visibleFilter.customer = $event" />
                  </div>
                  <div><strong>紧急程度</strong>
                    <ColumnOptions label="紧急程度" :value="visibleFilter.urgency" :options="urgencyChoices" :searchable="false" :counts="() => pendingCounts('urgency')" @select="selectUrgency" />
                  </div>
                </div>
              </ColumnFilter>
            </FilterSearch>
            <div ref="pendingTable" v-fade-on-change="pendingListKey" class="pending-table" :data-group-by="pendingGroupBy" tabindex="-1"
              :style="pendingWidths.widths.length ? { ...pendingWidths.tableStyle, '--pending-columns': pendingWidths.widths.map(width => width + 'px').join(' ') } : undefined">
              <div class="pending-table-head" :key="pendingGroupBy">
                <div v-for="(key, index) in visibleColumns" :key="key" class="pending-heading-cell">
                  <ColumnFilter v-if="key === 'file'" label="文件" sortable :direction="fileDirection" @sort="fileDirection = $event ?? undefined" />
                  <ColumnFilter v-else v-bind="pendingControls[key]" />
                  <ColumnGrip :layout="pendingWidths" :index="index" :label="pendingHeadings[key]" />
                </div>
              </div>
              <div v-if="!filteredPending.length" class="empty">
                <UiIcon name="clock" class="empty-icon" />
                <h3>{{ pendingFiltersActive ? '没有符合条件的待处理事项' : '暂无待处理事项' }}</h3>
                <button v-if="shortcut" class="button secondary" @click="clearPendingFilters"><span>清除筛选</span></button>
                <button v-else-if="!itemRows.length" class="button secondary accent" @click="go('projects')"><span>查看项目</span><UiIcon name="arrow" /></button>
              </div>
              <section v-for="group in pendingGroups" :key="`${pendingGroupBy}:${group.key}`" class="pending-group"><h2 v-if="pendingGroupBy !== 'none'" class="pending-group-head">
                  <UiIcon v-if="pendingGroupBy === 'project'" name="cube" class="project-mark" />
                  <UiIcon v-else-if="pendingGroupBy === 'event'" name="event" />
                  <button v-if="pendingGroupBy === 'deadline' && group.key" type="button" class="pending-date-link" :data-pending-date="group.key" :aria-label="`在日历查看资料截止：${group.key}`" @click="openPendingCalendar(group.key)">{{ formatDate(group.key, today) }}</button><span v-else>{{ group.label }}</span>
                  <span v-if="group.identifier" class="pending-identifier">Linear · {{ group.identifier }}</span>
                  <span v-if="group.deadlineStatus" class="tag" :class="group.deadlineStatus === '已逾期' ? 'orange' : 'neutral'">{{ group.deadlineStatus }}</span>
                  <span class="visually-hidden">{{ group.rows.length }} 项</span>
                </h2>
                <button v-for="row in group.rows" :key="row.item.id" :data-flip-key="row.item.id" class="pending-row" :title="row.event.name" @click="openPendingFile(row.project, row.event, row.item)"><span class="pending-file" :title="row.item.name"><UiIcon name="file" /><strong>{{ row.item.name }}</strong></span>
                  <span v-if="pendingGroupBy !== 'event'" class="pending-event"><UiIcon name="event" /><span>{{ row.event.name }}<small v-if="linearIdentifierMatched(row.event.linear?.identifier, visibleFilter.keyword)">Linear · {{ row.event.linear?.identifier }}</small></span></span>
                  <span v-if="pendingGroupBy !== 'project'" class="project-title" :title="pendingProjectLabels.get(row.project.id) ?? row.project.name"><UiIcon name="cube" class="project-mark" /><strong>{{ pendingProjectLabels.get(row.project.id) ?? row.project.name }}</strong></span>
                  <FileProgress :item="row.item" />
                  <span v-if="pendingGroupBy !== 'owner'" :title="row.event.owner">{{ row.event.owner || '未填写经办人' }}</span>
                  <span v-if="pendingGroupBy !== 'deadline'" class="pending-deadline" :class="{ overdue: row.event.deadline && row.event.deadline < today && row.gaps.length }">{{ row.event.deadline ? formatDate(row.event.deadline, today) : '未设截止' }}<small v-if="row.event.deadline && row.event.deadline < today && row.gaps.length">已逾期</small></span></button>
              </section>
            </div>
            <div v-if="fileDirection || pendingWidths.widths.length" class="list-footer">
              <button v-if="fileDirection" class="link" @click="fileDirection = undefined"><UiIcon name="refresh" />恢复默认排序</button>
              <button v-if="pendingWidths.widths.length" class="link" @click="pendingWidths.save([])"><UiIcon name="refresh" />恢复默认列宽</button>
            </div>
          </section>

          <CalendarPage v-else-if="view === 'calendar'" ref="calendarPage" key="calendar" v-model="calendarView" :projects="currentProjects" :outputs="snapshot.outputs"
            :today="today" :busy="busy" :toggle-task="toggleTask" @project="openProject" @event="openEvent" @locate="locateCalendarItem" @add-item="addCalendarItem" @add-task="openTaskModal" @schedule="scheduleCalendarEvent" @reschedule="rescheduleCalendarEvent" @create-event="newCalendarEvent" @create-project="openProjectModal()" />
          <RemovedRecords :today="today" :restoring-id="restoringId" v-else-if="view === 'removed'" :key="`removed:${storageLocations.workspace}`" :entries="snapshot.removed ?? []" :busy="busy" @restore="restoreRecord" />
          <section v-else-if="view === 'templates'" key="templates" class="page-section library-page">
            <div class="page-heading"><h1>文件库</h1><div v-if="libraryTab === 'templates'" class="heading-actions"><button class="button secondary" @click="openCategoryModal()"><span>新建分类</span></button><button class="button primary" @click="openTemplateModal()"><UiIcon name="plus" /><span>添加文件模板</span></button></div></div>
            <div class="library-toolbar">
              <FilterSearch v-if="libraryTab === 'drafts'" ref="draftSearchField" class="filter-bar draft-filters"
                v-model="draftSearch" label="搜索草稿" placeholder="搜索项目、事项、文件项或稿件"
                :other-filters="draftProjectId ? 1 : 0" @reset="resetDraftFilters">
                <FilterSelect v-model="draftProjectId" label="草稿项目" reset="">
                  <option value="">全部项目</option>
                  <option v-for="project in draftProjects" :key="project.id" :value="project.id">{{ project.label }}</option>
                </FilterSelect>
              </FilterSearch>
              <FilterSearch v-else-if="libraryTab === 'templates'" class="filter-bar" v-model="librarySearch"
                label="搜索文件模板" placeholder="搜索文件模板" :other-filters="libraryFilterCount" @reset="clearLibraryFilters" />
              <FilterSearch v-else :model-value="outputLibraryFilters.keyword ?? ''" @update:model-value="outputLibraryFilters.keyword = $event" class="filter-bar output-library-filters" label="搜索产出文件"
                placeholder="搜索产出文件、项目或事项" :other-filters="outputFilterCount" @reset="outputLibraryFilters = defaultOutputLibraryFilters()" />
              <ViewTabs v-model="libraryTab" label="文件库视图" panel="library-results" :tabs="libraryTabs" />
            </div>
            <div id="library-results" v-fade-on-change="libraryTab" role="tabpanel" :aria-labelledby="'library-results-' + libraryTab">
              <DraftInbox v-if="libraryTab === 'drafts'" :search="draftSearch" :project-id="draftProjectId"
                :projects="snapshot.projects" :sessions="snapshot.editSessions" :busy="busy" :save="saveDraftFromInbox"
                @clear="resetDraftFilters(); draftSearchField?.focus()" @focus-search="draftSearchField?.focus()"
                @locate="locateDraft" @action="draftInboxAction" />
              <div v-else-if="libraryTab === 'templates'" id="library-panel-templates">
                <div v-fade-on-change="libraryTransition" class="table-wrap">
                  <table class="library-table" :style="templateColumns.tableStyle">
                    <TemplateLibraryHead :layout="templateColumns" v-model:category="libraryCategory" v-model:health="libraryHealth" v-model:order="libraryOrder"
                      :library="library" :selected="selectedCategory" @rename="openCategoryModal" @remove="deleteCategory" />
                    <tbody><tr v-for="file in filteredLibrary" :key="file.id" :data-flip-key="file.id"><td><div class="library-name"><span class="file-tile"><UiIcon name="file" /></span><button class="title-button" :title="file.purpose || file.name" @click="openTemplateModal(file)">{{ file.name }}</button></div></td><td><button type="button" class="tag neutral category-tag" :title="categoryName(file.categoryId)" :aria-label="'只看分类「' + categoryName(file.categoryId) + '」'" @click="libraryCategory = file.categoryId ?? ''">{{ categoryName(file.categoryId) }}</button></td><td><span v-for="asset in file.assets" :key="asset.id" class="library-asset" :aria-label="asset.name" :class="{ 'asset-missing': !asset.exists }" :title="asset.path"><UiIcon name="file" />{{ templateAssetLabel(file.name, asset.name) }}<small v-if="!asset.exists">失效</small></span><span v-if="!file.assets.length" class="muted">未导入</span></td><td><span class="availability" :class="{ ok: templateFileHealth(file) === 'available', warning: ['partial', 'missing'].includes(templateFileHealth(file)) }"><i></i>{{ templateHealthLabels[templateFileHealth(file)] }}</span></td><td><div class="inline-actions"><button class="button secondary small" :disabled="busy || !file.assets.length || file.assets.some(asset => !asset.exists)" @click="exportTemplate(file)"><span>导出</span></button><ActionMenu :label="`${file.name}操作`" :disabled="busy"><button @click="openTemplateModal(file)"><UiIcon name="edit" />编辑模板</button><button @click="importTemplateAssets(file)"><UiIcon name="upload" />导入模板</button><button v-if="file.assets.some(asset => asset.exists)" :disabled="!file.assets.some(asset => asset.exists && isSupportedDocumentName(asset.name))" :title="file.assets.some(asset => asset.exists && isSupportedDocumentName(asset.name)) ? '创建并打开草稿' : '不支持的文件类型请在项目文件夹中编辑'" @click="openTemplateEditModal(file)"><UiIcon name="edit" />用模板新建草稿</button><button v-for="asset in file.assets" :key="asset.id" @click="removeTemplateAsset(asset.id)"><UiIcon name="file" />{{ file.assets.length > 1 ? `移除 ${asset.name}` : '移除模板文件' }}</button><hr><button class="danger" @click="deleteTemplate(file)">删除模板</button></ActionMenu></div></td></tr></tbody>
                  </table>
                </div>
                <div v-if="!filteredLibrary.length" class="empty">
                  <UiIcon name="library" class="empty-icon" /><h3>{{ snapshot.templates.length ? '没有符合条件的模板' : '暂无模板文件' }}</h3>
                </div>
                <div class="list-footer inline-actions">
                  <span aria-live="polite">共 {{ filteredLibrary.length }} 个模板</span>
                  <button v-if="libraryOrder" class="link" @click="libraryOrder = null"><UiIcon name="refresh" />恢复默认排序</button>
                  <button v-if="templateColumns.widths.length" class="link" @click="templateColumns.save([])"><UiIcon name="refresh" />恢复默认列宽</button>
                </div>
              </div>
              <OutputLibraryPanel v-else :workspace="storageLocations.workspace" ref="outputLibraryPanel" @focus-target="outputListFocus = $event" v-model="outputLibraryFilters" v-model:sort="outputSort" v-model:group-by="outputGroupBy" v-model:display-limit="outputDisplayLimit" v-model:selected-ids="outputSelectedIds" :rows="outputLibraryRows" :projects="snapshot.projects" :busy="busy" @open="openOutput" @open-version="openOutputVersion" @edit-new-version="editOutputNewVersion" @locate="locateOutput" @delete="deleteOutputFromLibrary" @remove-output="removeOutput" @rename-output="openOutputName" @export-current="exportOutputVersion" @export-final="exportOutputFinal" @batch-export="openBatchExport" />
            </div>
          </section>

          <section v-else-if="view === 'project' && activeProject" :key="activeProject.id" class="page-section project-detail">
            <div class="detail-heading">
              <div class="page-heading detail-title-row">
                <div class="project-identity">
                  <h1 ref="projectHeading" class="project-heading" tabindex="-1">{{ activeProject.name }}</h1>
                  <span v-if="activeProject.archivedAt" class="tag neutral" :title="'归档时间 ' + formatTimestamp(activeProject.archivedAt)">已归档</span>
                  <ProjectUrgency :level="activeProject.urgency" />
                </div>
                <div class="heading-actions">
                  <button type="button" class="icon-button project-folder" :disabled="busy" aria-label="打开项目文件夹" data-tip="打开项目文件夹" :title="'打开项目文件夹 · ' + activeProject.folder" @click="openProjectFolder(activeProject)">
                    <UiIcon name="project" />
                  </button>
                  <ActionMenu label="项目操作" :disabled="busy"><button @click="openProjectFolder(activeProject)"><UiIcon name="project" />打开文件夹</button><button v-if="!activeProject.archivedAt" @click="openProjectCalendar(activeProject)"><UiIcon name="event" />在日历中查看</button><button @click="showRetainedCopies"><UiIcon name="file" />查看保留稿件</button><button v-if="!activeProject.folderExists" @click="relocateProject(activeProject)">重新定位</button><button @click="toggleProjectArchive(activeProject)"><UiIcon :name="activeProject.archivedAt ? 'restore' : 'archive'" />{{ activeProject.archivedAt ? '取消归档' : '归档项目' }}</button><hr><button class="danger" @click="deleteProject(activeProject)">{{ retainedOwners.project.has(activeProject.id) ? '移除项目' : '删除项目' }}</button></ActionMenu><button class="button secondary" @click="openProjectModal(activeProject)"><UiIcon name="edit" /><span>编辑项目</span></button>
                </div>
              </div>
              <div class="project-metadata">
                <span class="detail-owner">
                  <span class="owner-avatar" aria-hidden="true">{{ activeProject.owner.slice(0, 1) }}</span>
                  <span>负责人 {{ activeProject.owner }}</span>
                </span>
                <button v-if="activeProject.customer" type="button" class="customer-name" :title="'查看客户档案 · ' + activeProject.customer"
                  @click="openCustomer(activeProject.customer)"><NavIcon name="customers" /><span>{{ activeProject.customer }}</span></button>
                <span v-if="activeProject.contact">{{ activeProject.contact }}</span>
                <span v-if="activeProject.plannedStart || activeProject.targetDate" class="project-plan">
                  <UiIcon name="event" />
                  <template v-if="activeProject.plannedStart && activeProject.targetDate">项目计划</template>
                  <template v-else>{{ activeProject.plannedStart ? '开始' : '目标' }}</template>
                  <time v-if="activeProject.plannedStart" :datetime="activeProject.plannedStart" title="计划开始">{{ formatDate(activeProject.plannedStart, today) }}</time>
                  <template v-if="activeProject.plannedStart && activeProject.targetDate">→</template>
                  <time v-if="activeProject.targetDate" :datetime="activeProject.targetDate" title="目标完成">{{ formatDate(activeProject.targetDate, today) }}<span v-if="!activeProject.archivedAt && projectOverdue(activeProject, today, projectSummary(activeProject).hasGaps)" class="overdue"> · 已逾期</span></time>
                </span>
              </div>
              <p v-if="activeProject.note" class="project-note">{{ activeProject.note }}</p>
              <LinearProjectSource ref="projectSource" v-if="activeProject.linear" :key="activeProject.id" :project="activeProject"
                :busy="busy" :run="withBusyFocus" :refresh="() => refresh(false)" />
              <div v-if="activeProject.events.length > 1" class="project-summary">
                <span>待办进度</span>
                <div class="progress-track"><i :style="{ width: `${projectSummary(activeProject).percent}%` }"></i></div>
                <strong><MotionNumber :value="projectSummary(activeProject).percent" />%</strong>
                <AttachmentHealth :count="projectSummary(activeProject).missingAttachments" />
                <span class="project-file-count">{{ projectSummary(activeProject).itemCount }} 个文件</span>
              </div>
            </div>
            <div v-if="!activeProject.folderExists" class="warning-banner"><UiIcon name="warning" /><span>项目目录不可用</span><button class="button secondary small" @click="relocateProject(activeProject)"><span>重新定位</span></button></div>
            <div class="event-list-section" tabindex="-1">
              <div class="filter-bar matter-filters">
                <h2>事项</h2>
                <FilterSearch v-if="activeProject.events.length || matterSearch" ref="matterSearchField" v-model="matterSearch"
                  class="filter-bar" label="搜索项目事项" placeholder="搜索事项、经办人或文件" title="搜索事项、编号、经办人、文件项或待办" />
                <label v-if="activeProject.events.length > 1 && activeProject.events.some(e => e.deadline || effectiveUrgency(e, activeProject!) !== 'none')" class="date-sort">
                  <select v-model="eventDateSort" aria-label="事项排序">
                    <option value="default">默认排序</option>
                    <option value="date">按截止日期排序</option>
                    <option value="urgency">按紧急程度排序</option>
                  </select>
                </label>
                <span v-if="matterSearch.trim()" class="matter-result-count" aria-live="polite">找到 {{ visibleProjectEvents.length }} 项</span>
                <div class="inline-actions">
                  <button v-if="activeProject.linear" type="button" class="button secondary" :disabled="busy" @click="openLinearIssues"><span>Linear 事项</span></button>
                  <button class="button primary" @click="openEventModal(activeProject)"><UiIcon name="plus" /><span>新建事项</span></button>
                </div>
              </div>
              <div v-if="!activeProject.events.length" class="empty compact"><UiIcon name="event" class="empty-icon" /><h3>从第一件事项开始</h3></div>
              <div v-else-if="!visibleProjectEvents.length" class="empty compact"><UiIcon name="search" class="empty-icon" /><h3>没有符合条件的事项</h3><button type="button" class="button secondary" @click="clearMatterSearch"><span>清除搜索</span></button></div>
              <div v-else class="event-cards">
                <article v-for="event in visibleProjectEvents" :key="event.id" :data-flip-key="event.id" class="event-card" tabindex="0" role="button"
                  @click="openEvent(activeProject, event)" @keydown.enter.prevent="openEvent(activeProject, event)" @keydown.space.prevent="openEvent(activeProject, event)">
                  <UiIcon name="event" />
                  <h3>{{ event.name }}</h3>
                  <div class="event-card-meta">
                    <span v-if="event.linear">{{ event.linear.identifier }}</span>
                    <span v-if="event.urgency && event.urgency !== 'inherit'" class="urgency-label" title="事项紧急程度">{{ urgencyText(event.urgency) }}</span>
                    <EventDates :event="event" :today="today" />
                    <span v-if="event.owner">{{ event.owner }}</span>
                    <span>{{ event.items.length }} 个文件</span>
                    <AttachmentHealth :count="eventMissingAttachments(event)" />
                  </div>
                  <FileProgress :event="event" />
                </article>
              </div>
            </div>
          </section>

        </template>
      </main>
      <Transition name="wp-scrim" :css="motionEnabled" @before-leave="inertOnLeave"><div v-if="drawerOpen" class="drawer-scrim" @click="requestCloseDrawer"></div></Transition>
    </section>

    <Transition name="wp-drawer" :css="motionEnabled" @before-leave="inertOnLeave"><div v-if="drawerOpen && drawerProject && activeEvent" ref="drawerCard" class="event-drawer" role="dialog" aria-modal="true" aria-labelledby="event-drawer-title" :aria-hidden="modal ? 'true' : undefined" tabindex="-1" @keydown="handleDrawerKeydown">
      <div class="event-detail">
        <div class="event-actions">
          <div class="drawer-project" :title="drawerProject.name + (drawerProject.customer ? '，客户 ' + drawerProject.customer : '')">
            <UiIcon name="cube" class="project-mark" />
            <span class="column-name">{{ drawerProject.name }}</span>
            <span v-if="drawerProject.archivedAt" class="tag neutral">已归档</span>
          </div>
          <span v-if="drawerUrgency" class="tag" :class="drawerUrgency === 'urgent' ? 'orange' : 'green'"
            :title="!activeEvent.urgency || activeEvent.urgency === 'inherit' ? '紧急程度继承项目' : '事项单独设置的紧急程度'">{{ urgencyText(drawerUrgency) }}</span>
          <button class="icon-button drawer-close" title="关闭（Esc）" aria-label="返回事项" @click="requestCloseDrawer"><UiIcon name="close" /></button>
          <button class="icon-button" title="编辑事项" aria-label="编辑" @click="openEventModal(drawerProject, activeEvent)"><UiIcon name="edit" /></button>
          <ActionMenu label="事项操作" :disabled="busy"><button class="danger" @click="removeEvent(activeEvent)">{{ retainedOwners.event.has(activeEvent.id) ? '移除事项' : '删除事项' }}</button></ActionMenu>
        </div>
        <div class="event-detail-heading">
          <div class="event-title">
            <h2 id="event-drawer-title" :title="activeEvent.name">{{ activeEvent.name }}</h2>
            <div class="drawer-event-meta">
              <span :class="{ overdue: eventOverdue(activeEvent, today) }" :title="eventOverdue(activeEvent, today) ? '资料已逾期' : '资料截止日期'">
                <UiIcon name="event" />
                <time v-if="activeEvent.deadline" :datetime="activeEvent.deadline">{{ formatDate(activeEvent.deadline, today) }}截止</time>
                <template v-else>未设截止</template>
              </span>
              <span role="group" :aria-label="'经办人，' + (activeEvent.owner || '未指派')" :title="'经办人，' + (activeEvent.owner || '未指派')"><UiIcon name="person" /><span class="column-name">{{ activeEvent.owner || '未指派' }}</span></span>
            </div>
          </div>
          <div :key="activeEvent.id" class="event-progress-large"><strong><DoneCheck :done="eventProgress(activeEvent).percent === 100 && !eventPending(activeEvent)" /><MotionNumber :value="eventProgress(activeEvent).percent" />%</strong><div class="progress-track"><i :style="{ width: `${eventProgress(activeEvent).percent}%` }"></i></div><AttachmentHealth :count="eventMissingAttachments(activeEvent)" /></div></div><LinearIssueSource ref="issueSource" v-if="activeEvent.linear" :key="activeEvent.id" :event="activeEvent" :busy="busy" :run="withBusyFocus" :refresh="() => refresh(false)" /><ItemChecklist ref="checklist" @add-item="openItemModal(activeEvent)" :saving-session-id="savingSessionId" :items="activeEvent.items" :retained-item-ids="retainedOwners.item" @remove-output="removeOutput" @rename-output="openOutputName" :busy="busy" :templates="snapshot.templates" :edit-sessions="snapshot.editSessions" :outputs="snapshot.outputs" :editors="editors" @task="toggleTask" @add-task="openTaskModal" @remove-task="removeTask" @edit="item => openItemModal(activeEvent!, item)" @remove="removeItem" @add-attachments="importAttachments" @import-output="importOutput" @import-with-tasks="openOutputTasks" @drop-error="message => showToast(message, 'error')" @open="openAttachment" @open-output="openOutput" @open-output-version="openOutputVersion" @export-output-version="exportOutputVersion" @set-output-final="setOutputFinal" @export-output-final="exportOutputFinal" @restore-output-version="restoreOutputVersion" @relocate="relocateAttachment" @relocate-output-version="relocateOutputVersion" @detach="removeAttachment" @delete-output-version="deleteOutputVersion" @start-template-edit="startTemplateEdit" @start-attachment-edit="startAttachmentEdit" @start-output-edit="startOutputEdit" @reopen-session="reopenEditSession" @open-session-folder="openEditSessionFolder" @refresh-session="refreshEditSession" @commit-session="commitEditSession" @discard-session="discardEditSession" @resolve-output-version="resolveOutputVersion" @update-output-version-label="updateOutputVersionLabel" @reconcile-output-backup="reconcileOutputHistoryFromBackup" />
      </div>
    </div></Transition>

    <Transition name="wp-modal" :css="motionEnabled" @before-leave="inertOnLeave"><div v-if="modal" class="modal-backdrop" :class="{ 'news-backdrop': modal === 'news' || modal === 'license' || modal === 'settings' }" @click.self="requestCloseModal"><section aria-labelledby="modal-title" ref="modalCard" class="modal-card" :class="{ 'linear-issues-modal': modal === 'linearIssues', 'modal-wide': modal === 'event' || modal === 'item', 'news-modal': modal === 'news' || modal === 'license' || modal === 'settings', 'license-modal': modal === 'license', 'settings-modal': modal === 'settings' }" role="dialog" aria-modal="true" tabindex="-1" @keydown="handleModalKeydown">
      <LinearIssues :removed="snapshot.removed ?? []" v-if="modal === 'linearIssues' && activeProject" v-model:dirty="linearDirty" :refresh="refreshImportedMatters" :project="activeProject" :busy="busy" :run="withBusyFocus" @close="requestCloseModal" />
      <template v-else-if="modal === 'batchExport'">
        <div class="modal-heading"><h2 id="modal-title">批量导出产出</h2><button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button></div>
        <template v-if="!batchResults">
          <label class="batch-mode-label">导出版本
            <select v-model="batchMode"><option value="" disabled>请选择版本</option><option value="current">当前版</option><option value="final">已指定最终版</option></select>
          </label>
          <p>已选择 {{ batchRows.length }} 份产出</p>
          <ul class="batch-result-list"><li v-for="row in batchRows" :key="row.id">
            <strong>{{ row.name }}</strong><small>{{ row.projectName }} · {{ row.eventName }}{{ row.disambiguator ? ' · ' + row.disambiguator : '' }}</small>
            <span v-if="batchMode === 'current'">当前 V{{ row.currentVersion }}</span>
            <span v-else-if="batchMode === 'final'">{{ row.final ? '最终版 V' + row.final.version : '未指定最终版' }}</span>
          </li></ul>
          <div class="modal-actions"><button class="button secondary" @click="requestCloseModal"><span>取消</span></button><button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="!batchMode || busy" @click="submitBatchExport"><span :key="String(busy)" class="button-label">{{ busy ? '正在导出…' : '选择文件夹并导出' }}</span></button></div>
        </template>
        <template v-else>
          <p>成功 {{ batchResults.filter(item => !item.error).length }} 份，失败 {{ batchResults.filter(item => item.error).length }} 份</p>
          <ul class="batch-result-list" aria-live="polite"><li v-for="item in batchResults" :key="item.outputId">
            <strong>{{ item.name }}</strong><span :class="{ 'file-warning': item.error }">{{ item.error || item.fileName }}</span>
          </li></ul>
          <div class="modal-actions"><button class="button secondary" @click="requestCloseModal"><span>关闭</span></button></div>
        </template>
      </template>
      <template v-else-if="modal === 'outputTasks'">
        <div class="modal-heading"><h2 id="modal-title">填写版本信息并上传</h2><button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button></div>
        <form @submit.prevent="submitOutputTasks">
          <fieldset class="form-grid" :disabled="busy">
            <label class="full-width">产出归属
              <select v-model="outputTaskForm.outputId">
                <option value="">新增产出文件</option>
                <option v-for="output in outputTaskForm.outputs" :key="output.id" :value="output.id">作为新版本 · {{ output.name }}</option>
              </select>
            </label>
            <label v-if="!outputTaskForm.outputId">显示名称
              <input v-model="outputTaskForm.displayName" maxlength="100" placeholder="留空使用文件名">
            </label>
            <label :class="{ 'full-width': outputTaskForm.outputId }">操作人
              <input v-model="outputTaskForm.operator" maxlength="100" placeholder="选填">
            </label>
            <label class="full-width">版本说明
              <textarea v-model="outputTaskForm.note" rows="2" maxlength="500" placeholder="本次修改了哪些内容"></textarea>
            </label>
            <div v-if="outputTaskForm.tasks.length" class="full-width output-task-options" role="group" aria-label="同时完成的待办">
              <span class="form-label">同时完成的待办</span>
              <label v-for="task in outputTaskForm.tasks" :key="task.id"><input v-model="outputTaskForm.selected" type="checkbox" :value="task.id">{{ task.name }}</label>
            </div>
            <p v-if="outputTaskFile" class="full-width form-help">{{ outputTaskFile.name }}</p>
            <div class="modal-actions full-width">
              <button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button>
              <button type="submit" :class="{ 'is-busy': busy }" class="button primary" :aria-label="outputTaskFile ? '上传文件' : '选择文件并上传'" :aria-busy="busy" :disabled="busy || !uploadReady"><span :key="String(busy)" class="button-label">{{ busy ? '正在上传…' : outputTaskFile ? '上传文件' : '选择文件并上传' }}</span></button>
            </div>
          </fieldset>
        </form>
      </template>
      <RetainedCopies :busy="busy" :run="withBusyFocus" v-else-if="modal === 'retainedCopies' && activeProject" :key="activeProject.id" :project-id="activeProject.id" @close="requestCloseModal" />
      <CustomerForm v-else-if="modal === 'customer'" v-model="customerForm" :editing="Boolean(editingCustomer)" :busy="busy"
        @save="saveCustomer" @close="requestCloseModal" />
      <template v-else-if="modal === 'project'"><div class="modal-heading"><div><h2 id="modal-title">{{ projectForm.id ? '编辑项目' : '新建项目' }}</h2></div><button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button></div><form @submit.prevent="saveProject"><fieldset class="form-grid" :disabled="busy"><label>项目名称<input v-model="projectForm.name" required maxlength="100"></label><CustomerPicker :model-value="projectForm.customer" :directory="directory" @update:model-value="typeCustomer" @choose="chooseCustomer" /><label>负责人<input v-model="projectForm.owner" required maxlength="100"></label><label>联系方式<input v-model="projectForm.contact" maxlength="4000" @input="suggestedContact = false"></label><label>紧急程度<select v-model="projectForm.urgency"><option v-for="level in urgencyLevels" :key="level" :value="level">{{ urgencyLabels[level] }}</option></select></label><label>计划开始<input v-model="projectForm.plannedStart" type="date" max="9999-12-31"></label><label>目标完成<input v-model="projectForm.targetDate" type="date" max="9999-12-31"></label><label class="full-width">项目备注<textarea v-model="projectForm.note" rows="3" maxlength="4000"></textarea></label><div class="full-width folder-picker"><div><span class="form-label">项目存储位置</span><span class="selected-path" :title="storageLocations.project">{{ projectForm.id ? projectForm.directoryPath : storageLocations.project }}</span></div></div><div class="modal-actions"><button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button><button type="submit" class="button primary" :class="{ 'is-busy': busy }" :disabled="busy"><span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : '保存' }}</span></button></div></fieldset></form></template>

      <template v-else-if="modal === 'event'">
        <div class="modal-heading">
          <h2 id="modal-title">{{ calendarReschedule ? (calendarReschedule === 'date' ? '调整事项日期' : '调整资料截止日期') : eventForm.id ? '编辑事项' : '新建事项' }}</h2>
          <button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button>
        </div>
        <form @submit.prevent="saveEvent">
          <fieldset v-if="calendarReschedule" class="form-grid" :disabled="busy">
            <p class="form-help full-width">{{ eventForm.name }}</p>
            <label v-if="calendarReschedule === 'date'" class="full-width">事项日期<input v-model="eventForm.date" type="date" max="9999-12-31" required></label>
            <label v-else class="full-width">资料截止日期<input v-model="eventForm.deadline" type="date" max="9999-12-31" required></label>
            <div class="modal-actions full-width">
              <button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button>
              <button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy"><span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : '确认调整' }}</span></button>
            </div>
          </fieldset>
          <fieldset v-else class="form-grid" :disabled="busy">
            <label v-if="creatingFromCalendar" class="full-width">所属项目
              <select :value="eventForm.projectId" required aria-label="所属项目" @change="chooseEventProject(($event.target as HTMLSelectElement).value)">
                <option value="" disabled>选择项目</option>
                <option v-for="project in currentProjects" :key="project.id" :value="project.id">{{ project.name }} · {{ project.customer }}</option>
              </select>
            </label>
            <label class="full-width">事项名称<input v-model="eventForm.name" required maxlength="100"></label>
            <fieldset v-if="snapshot.templates.length" class="full-width">
              <legend>模板文件（可选）</legend>
              <p v-if="eventForm.id" class="form-help template-help">勾选需要补加的模板。已加入的文件项在事项清单中管理。</p>
              <div class="template-checks">
                <label v-for="file in snapshot.templates" :key="file.id" class="template-check">
                  <input v-model="eventForm.templateIds" type="checkbox" :value="file.id" :disabled="linkedEventTemplates.has(file.id)">
                  <span class="template-icon"><UiIcon name="file" /></span>
                  <span><strong>{{ file.name }}</strong><small v-if="removedEventTemplates.has(file.id)">文件项已移除，可在左侧「已移除」中恢复</small><small v-else-if="file.purpose">{{ file.purpose }}</small></span>
                </label>
              </div>
            </fieldset>
            <label>紧急程度<select v-model="eventForm.urgency"><option value="inherit">继承项目</option><option v-for="level in urgencyLevels" :key="level" :value="level">{{ urgencyLabels[level] }}</option></select></label><label>事项日期（可选）<input v-model="eventForm.date" type="date"></label>
            <label>资料截止日期（可选）<input v-model="eventForm.deadline" type="date" max="9999-12-31"></label><label>经办人（可选）<input v-model="eventForm.owner" maxlength="100" @input="eventOwnerEdited = true"></label>
            <div class="modal-actions full-width">
              <button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button>
              <button type="submit" class="button primary" :class="{ 'is-busy': busy }" :disabled="busy"><span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : eventForm.id ? '保存' : '创建' }}</span></button>
            </div>
          </fieldset>
        </form>
      </template>

      <template v-else-if="modal === 'template'"><div class="modal-heading"><div><h2 id="modal-title">{{ templateForm.id ? '编辑文件模板' : '添加文件模板' }}</h2></div><button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button></div><form @submit.prevent="saveTemplate"><fieldset class="form-grid" :disabled="busy"><p v-if="!templateForm.id" class="full-width muted">待办清单由各事项单独管理。</p><label class="full-width">文件名称<input v-model="templateForm.name" required maxlength="100"></label><label class="full-width">用途说明<textarea v-model="templateForm.purpose" rows="3" maxlength="4000"></textarea></label><label class="full-width">分类<select v-model="templateForm.categoryId"><option value="">未分类</option><option v-for="category in snapshot.categories ?? []" :key="category.id" :value="category.id">{{ category.name }}</option></select></label><div class="modal-actions full-width"><button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button><button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy"><span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : '保存' }}</span></button></div></fieldset></form></template>
      <template v-else-if="modal === 'outputName'">
        <div class="modal-heading">
          <h2 id="modal-title">修改产出显示名称</h2>
          <button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button>
        </div>
        <form @submit.prevent="saveOutputName">
          <fieldset class="form-grid" :disabled="busy">
            <label class="full-width">显示名称<input v-model="outputNameForm.name" required maxlength="100" aria-describedby="output-original"></label>
            <p id="output-original" class="full-width form-help">当前版 V{{ outputNameForm.version }} · {{ outputNameForm.file }}</p>
            <div class="modal-actions full-width">
              <button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button>
              <button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy || !outputNameForm.name.trim() || outputNameForm.name.trim() === outputNameForm.original"><span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : '保存' }}</span></button>
            </div>
          </fieldset>
        </form>
      </template>
      <template v-else-if="modal === 'category'"><div class="modal-heading"><div><h2 id="modal-title">{{ categoryForm.id ? '重命名分类' : '新建分类' }}</h2></div><button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button></div><form @submit.prevent="saveCategory"><fieldset class="form-grid" :disabled="busy"><label class="full-width">分类名称<input v-model="categoryForm.name" required maxlength="100" :aria-invalid="!!categoryError" @input="categoryError = ''"><span v-if="categoryError" class="danger" role="alert">{{ categoryError }}</span></label><div class="modal-actions full-width"><button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button><button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy"><span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : '保存' }}</span></button></div></fieldset></form></template>
      <template v-else-if="modal === 'task'"><div class="modal-heading"><div><h2 id="modal-title">添加待办</h2></div><button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button></div><form @submit.prevent="saveTask"><fieldset class="form-grid" :disabled="busy"><label class="full-width">待办名称<input v-model="taskForm.name" required maxlength="100"></label><div class="modal-actions full-width"><button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button><button type="submit" :class="{ 'is-busy': busy }" class="button primary" :disabled="busy"><span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : '添加' }}</span></button></div></fieldset></form></template>

      <template v-else-if="modal === 'item'"><div class="modal-heading"><div><h2 id="modal-title">{{ itemForm.id ? '编辑文件项' : '添加文件项' }}</h2></div><button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button></div><form @submit.prevent="saveItem"><fieldset class="form-grid" :disabled="busy"><label class="full-width">文件名称<input v-model="itemForm.name" required maxlength="100"></label><label class="full-width">文件说明<textarea v-model="itemForm.note" rows="3" maxlength="4000"></textarea></label><div class="modal-actions"><button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button><button type="submit" class="button primary" :class="{ 'is-busy': busy }" :disabled="busy"><span :key="String(busy)" class="button-label">{{ busy ? '保存中…' : '保存' }}</span></button></div></fieldset></form></template>

      <template v-else-if="modal === 'templateEdit'"><div class="modal-heading"><div><h2 id="modal-title">用模板新建草稿</h2></div><button class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button></div><form @submit.prevent="submitTemplateEditModal"><fieldset class="form-grid" :disabled="busy"><label class="full-width">模板名称<input :value="templateEditForm.templateName" readonly></label><label>项目<select v-model="templateEditForm.projectId" required><option v-for="project in templateProjectOptions" :key="project.id" :value="project.id">{{ project.label }}</option></select></label><label>事项<select v-model="templateEditForm.eventId" required><option v-for="event in templateEditEvents" :key="event.id" :value="event.id">{{ event.name }}{{ event.date ? '（' + event.date + '）' : '' }}</option></select></label><label>编辑器<select v-model="templateEditForm.editorId"><option v-for="editor in availableEditors" :key="editor.id" :value="editor.id">{{ editor.name }}</option></select></label><label>产出文件名<input v-model="templateEditForm.fileName" maxlength="255" placeholder="默认使用模板文件名"></label><p class="full-width form-help">重命名时请保留原扩展名。</p><div class="modal-actions full-width"><button type="button" class="button secondary" @click="requestCloseModal"><span>取消</span></button><button type="submit" class="button primary" :class="{ 'is-busy': busy }" :disabled="busy"><span :key="String(busy)" class="button-label">{{ busy ? '打开中…' : '创建并打开草稿' }}</span></button></div></fieldset></form></template>

      <template v-else-if="modal === 'news'">
        <div class="news-modal-head">
          <div class="news-modal-title">
            <UiIcon name="news" />
            <h2 id="modal-title">更新动态</h2>
          </div>
          <button type="button" class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button>
        </div>
        <div class="news-modal-body">
          <SoftwareUpdate v-if="update && (hasUpdate || update.phase === 'checking' || update.phase === 'error')" compact :state="update" :busy="busy || updating" v-on="updateActions" />
          <section class="news-section" aria-label="项目与下载">
            <div class="news-section-head">
              <h3>项目与下载</h3>
            </div>
            <div class="news-card">
              <div class="news-link-row">
                <div class="news-link-meta">
                  <strong>GitHub 仓库</strong>
                  <span>https://github.com/Vyenkor/WorkPack</span>
                </div>
                <button type="button" class="button secondary small" :disabled="busy" @click="openExternalLink('repo')"><UiIcon name="external" /><span>前往仓库</span></button>
              </div>
              <div class="news-link-row">
                <div class="news-link-meta">
                  <strong>最新版本</strong>
                  <span>https://github.com/Vyenkor/WorkPack/releases/latest</span>
                </div>
                <button type="button" class="button primary small" :disabled="busy" @click="openExternalLink('releases')"><UiIcon name="external" /><span>查看最新版</span></button>
              </div>
            </div>
          </section>
          <ReleaseNotes />
        </div>
      </template>

      <template v-else-if="modal === 'license'">
        <div class="news-modal-head">
          <div class="news-modal-title">
            <UiIcon name="license" />
            <h2 id="modal-title">许可说明</h2>
          </div>
          <button type="button" class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button>
        </div>
        <div class="news-modal-body">
          <LicenseDetails :busy="busy" @open="openExternalLink('license')" />
        </div>
      </template>

      <template v-else-if="modal === 'settings'">
        <div class="news-modal-head settings-modal-head">
          <div class="news-modal-title">
            <UiIcon name="settings" />
            <h2 id="modal-title">设置</h2>
          </div>
          <button type="button" class="modal-close" aria-label="关闭弹窗" @click="requestCloseModal"><UiIcon name="close" /></button>
        </div>
        <div v-slide-indicator class="status-tabs settings-modal-tabs" role="tablist" aria-label="设置分类" @keydown="navigateSettingsTabs">
          <button v-for="tab in settingsTabs" :id="`settings-tab-${tab.id}`" :key="tab.id" type="button" role="tab"
            :aria-controls="`settings-panel-${tab.id}`" :aria-selected="settingsTab === tab.id" :disabled="busy"
            :tabindex="settingsTab === tab.id ? 0 : -1" :class="{ active: settingsTab === tab.id }"
            @click="selectSettingsTab(tab.id)">{{ tab.label }}</button>
        </div>
        <div class="news-modal-body">
          <div v-if="settingsTab === 'storage'" id="settings-panel-storage" role="tabpanel" aria-labelledby="settings-tab-storage" class="settings-panel">
            <div v-if="storageNotice" class="warning-banner" role="status"><UiIcon name="warning" /><span>{{ storageNotice }}</span></div>
            <section class="news-section" aria-label="存储位置">
              <div class="news-card settings-storage-card">
                <div v-for="location in storageKinds" :key="location.key" class="storage-row">
                  <div class="storage-row-head">
                    <h3>{{ location.label }}</h3>
                    <span v-if="unavailableStorage.includes(location.key)" class="availability warning"><i></i>当前不可用</span>
                    <small v-if="location.key === 'project'" id="project-storage-scope" class="muted">仅影响新建项目，已有项目仍在原位置。</small>
                  </div>
                  <div class="storage-control">
                    <div class="path-field">
                      <span :title="storageLocations[location.key]">{{ storageLocations[location.key] }}</span>
                      <button class="icon-button" :aria-label="`复制${location.label}`" :disabled="!storageLocations[location.key]" @click="copyPath(storageLocations[location.key])"><UiIcon :key="String(copiedPath === storageLocations[location.key])" class="icon-swap" :name="copiedPath === storageLocations[location.key] ? 'check' : 'copy'" /></button>
                    </div>
                    <button class="button secondary" :disabled="busy" :aria-describedby="location.key === 'project' ? 'project-storage-scope' : undefined"
                      @click="chooseStorage(location.key)"><span>更改位置</span></button>
                  </div>
                </div>
              </div>
            </section>
            <WorkspaceBackup :busy="busy" :copied="copiedPath" :run="withBusyFocus" @copy="copyPath" @switched="emit('workspaceChanged', $event)" />
            <div class="migration-notice"><UiIcon name="info" /><details><summary>工作空间数据迁移会保留原数据。如何迁回原目录？</summary><p>迁回前，请先备份并移走原目录中的 workpack-v3.sqlite 及同名的 -wal、-shm、-journal 文件。</p></details></div>
          </div>
          <div v-else-if="settingsTab === 'updates'" id="settings-panel-updates" role="tabpanel" aria-labelledby="settings-tab-updates" class="settings-panel">
            <SoftwareUpdate v-if="update" :state="update" :busy="busy || updating" v-on="updateActions" />
          </div>
          <div v-else-if="settingsTab === 'linear'" id="settings-panel-linear" role="tabpanel" aria-labelledby="settings-tab-linear" class="settings-panel">
            <LinearSettings :removed="snapshot.removed ?? []" v-model:dirty="linearDirty" :projects="snapshot.projects" :busy="busy" :run="withBusyFocus" :open-local="openLocalLinearProject" />
          </div>
          <div v-else-if="settingsTab === 'interface'" id="settings-panel-interface" role="tabpanel" aria-labelledby="settings-tab-interface" class="settings-panel">
            <section class="news-section" aria-label="界面动效">
              <div class="news-section-head"><h3>界面动效</h3></div>
              <div class="news-card motion-setting-row">
                <div v-slide-indicator class="segmented" role="group" aria-label="界面动效"><button v-for="option in motionOptions" :key="option.value" type="button" :aria-pressed="motionPreference === option.value" :class="{ active: motionPreference === option.value }" @click="setMotionPreference(option.value)">{{ option.label }}</button></div>
                <p v-if="motionPreference === 'off'">界面直接切换，所有动效已关闭。</p>
                <p v-else-if="reducedMotion">{{ motionPreference === 'system' ? '系统已开启减少动态效果。' : '' }}仅保留淡入淡出，侧栏和选中标记不会滑动。</p>
                <p v-else>侧栏展开和收起时平滑移动，选中标记会滑到新选项。</p>
              </div>
            </section>
          </div>
          <div v-else id="settings-panel-editors" role="tabpanel" aria-labelledby="settings-tab-editors" class="settings-panel">
            <section class="news-section" aria-label="默认文档编辑器">
              <div class="news-section-head editor-settings-header">
                <h3>默认文档编辑器</h3>
                <button class="button secondary" :disabled="busy" @click="loadEditors(true)"><span>重新检测</span></button>
              </div>
              <div class="news-card editor-list" role="radiogroup" aria-label="选择默认文档编辑器">
                <div v-for="editor in sortedEditors" :key="editor.id" class="editor-option" :class="{ selected: editorPreference.preferredEditorId === editor.id, unavailable: !editor.available }">
                  <label class="editor-option-select">
                    <input type="radio" name="preferred-editor" :value="editor.id" :checked="editorPreference.preferredEditorId === editor.id" :disabled="busy || !editor.available" @change="selectPreferredEditor(editor.id)">
                    <div class="editor-option-title">
                      <strong>{{ editor.name }}</strong>
                      <span class="availability" :class="{ ok: editor.available, warning: !editor.available }"><i></i>{{ editor.kind === 'system' ? '按文件类型打开' : editor.available ? '可用' : '未检测到' }}</span>
                    </div>
                  </label>
                  <button
                    v-if="editor.available && editor.executablePath"
                    type="button"
                    class="link editor-option-folder"
                    :title="editor.executablePath"
                    :disabled="busy"
                    @click="openEditorFolder(editor.id)"
                  ><UiIcon name="project" />打开所在文件夹</button>
                </div>
              </div>
            </section>
            <section class="news-section" aria-label="自定义编辑器">
              <div class="news-section-head">
                <h3>自定义编辑器</h3>
              </div>
              <div class="news-card editor-custom-row">
                <div class="storage-control">
                  <div class="path-field">
                    <span :class="{ 'is-placeholder': !editorPreference.customEditorPath }" :title="editorPreference.customEditorPath || '未选择编辑器程序'">{{ editorPreference.customEditorPath || '未选择编辑器程序' }}</span>
                    <button v-if="editorPreference.customEditorPath" class="icon-button" aria-label="复制自定义编辑器路径" @click="copyPath(editorPreference.customEditorPath)"><UiIcon :key="String(copiedPath === editorPreference.customEditorPath)" class="icon-swap" :name="copiedPath === editorPreference.customEditorPath ? 'check' : 'copy'" /></button>
                  </div>
                  <button class="button secondary" :disabled="busy" @click="chooseCustomEditor"><span>选择程序</span></button>
                  <button v-if="editorPreference.customEditorPath" class="button secondary" :disabled="busy" @click="clearCustomEditor"><span>移除</span></button>
                </div>
              </div>
            </section>
            <div class="migration-notice"><UiIcon name="info" /><div><strong>用模板编辑</strong><p>WorkPack 会在项目中创建草稿。编辑后点击「保存到项目」，将草稿保存为项目产出。</p></div></div>
          </div>
        </div>
      </template>
      <div ref="modalFeedback" class="modal-feedback"></div>
    </section></div></Transition>
    <ActionConfirmation ref="confirmation" />
    <footer class="app-footer" aria-hidden="true"><span class="footer-emblem"><img :src="workpackLogo" width="433" height="120" alt=""></span></footer>
    <Teleport :to="modalFeedback ?? 'body'" :disabled="!modalFeedback || toast.tone !== 'error'">
      <Transition name="wp-toast" :css="motionEnabled" @before-leave="inertOnLeave"><div v-if="toast.visible" class="toast" :class="toast.tone" :role="toast.tone === 'error' ? 'alert' : 'status'">
        <UiIcon :name="toast.tone === 'success' ? 'check' : 'error'" />
        <span class="toast-message">{{ toast.message }}</span>
        <button v-if="toast.tone === 'error'" class="toast-close" aria-label="关闭错误提示" @click="dismissError"><UiIcon name="close" /></button>
      </div></Transition>
    </Teleport>
  </div>
</template>
