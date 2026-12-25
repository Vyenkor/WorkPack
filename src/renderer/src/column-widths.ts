import { computed, reactive, shallowRef, watch } from 'vue'

const minimums = {
  templates: [108, 80, 96, 88, 112],
  outputs: [144, 72, 52, 52, 76, 76, 84, 124]
}
export const maxColumnWidth = 10000

export function useColumnWidths(view: keyof typeof minimums, workspace: () => string) {
  const key = computed(() => 'workpack.columns.v1:' + view + ':' + workspace().toLowerCase())
  const widths = shallowRef<number[]>([])
  watch(key, value => {
    widths.value = []
    try {
      const saved = JSON.parse(localStorage.getItem(value) ?? 'null')
      if (Array.isArray(saved) && saved.length === minimums[view].length &&
          saved.every((w, i) => Number.isFinite(w) && w >= minimums[view][i] - 1 && w <= maxColumnWidth)) widths.value = saved
    } catch { /* 无法读取偏好时沿用响应式布局。 */ }
  }, { immediate: true })

  function save(next: number[]) {
    widths.value = next
    try {
      if (next.length) localStorage.setItem(key.value, JSON.stringify(next))
      else localStorage.removeItem(key.value)
    } catch { /* 存储不可用时仍可在当前页面调整。 */ }
  }

  return reactive({
    widths, minimums: minimums[view], save,
    columnStyle: (index: number) => widths.value.length ? { width: widths.value[index] + 'px' } : undefined,
    // 固定整表宽度，避免浏览器把缩短一列腾出的空间平摊给其他列。
    tableStyle: computed(() => widths.value.length
      ? { width: widths.value.reduce((sum, w) => sum + w, 0) + 'px', minWidth: '0' }
      : undefined)
  })
}

export type ColumnWidths = ReturnType<typeof useColumnWidths>
