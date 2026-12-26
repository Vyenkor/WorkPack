import { computed, reactive, shallowRef, watch } from 'vue'

const minimums = {
  templates: [108, 80, 96, 88, 112],
  outputs: [144, 90, 90, 104, 108, 124],
  pending: [132, 100, 100, 116, 80, 108]
}
export const maxColumnWidth = 10000

export function useColumnWidths(view: keyof typeof minimums, workspace: () => string, hiddenIndex: () => number = () => -1) {
  const limits = computed(() => minimums[view].filter((_, i) => i !== hiddenIndex()))
  const key = computed(() => 'workpack.columns.v1:' + view + ':' + workspace().toLowerCase() + (view === 'pending' ? ':' + hiddenIndex() : ''))
  const savedWidths = shallowRef<number[]>([])
  const previewWidths = shallowRef<number[]>()
  const widths = computed(() => previewWidths.value ?? savedWidths.value)
  watch(key, value => {
    previewWidths.value = undefined
    savedWidths.value = []
    try {
      const saved = JSON.parse(localStorage.getItem(value) ?? 'null')
      if (Array.isArray(saved) && saved.length === limits.value.length &&
          saved.every((w, i) => Number.isFinite(w) && w >= limits.value[i] - 1 && w <= maxColumnWidth)) savedWidths.value = saved
    } catch { /* 无法读取偏好时沿用响应式布局。 */ }
  }, { immediate: true })

  // A grip can unmount after a different grouping has already loaded its saved widths.
  function preview(next?: number[]) {
    previewWidths.value = next
  }
  function save(next: number[]) {
    savedWidths.value = next
    previewWidths.value = undefined
    try {
      if (next.length) localStorage.setItem(key.value, JSON.stringify(next))
      else localStorage.removeItem(key.value)
    } catch { /* 存储不可用时仍可在当前页面调整。 */ }
  }

  return reactive({
    widths, minimums: limits, preview, save,
    columnStyle: (index: number) => widths.value.length ? { width: widths.value[index] + 'px' } : undefined,
    // 固定整表宽度，避免浏览器把缩短一列腾出的空间平摊给其他列。
    tableStyle: computed(() => widths.value.length
      ? { width: widths.value.reduce((sum, w) => sum + w, 0) + 'px', minWidth: '0' }
      : undefined)
  })
}

export type ColumnWidths = ReturnType<typeof useColumnWidths>
