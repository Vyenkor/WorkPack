import { nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { LinearMissingSource } from '../../shared/linear'

export interface SourceTools {
  busy: boolean
  run: (action: () => Promise<void>) => Promise<void>
  refresh: () => Promise<void>
}

type Missing = LinearMissingSource | { state: 'transferred'; project: string | null }

/** Reading a saved link stays local. Only the explicit preview button contacts Linear. */
export function useLinearSource<S, D extends { state: 'ready'; ticket: string }>(
  props: SourceTools,
  options: {
    kind: '项目' | '事项'
    record: () => { id: string }
    load: (id: string) => Promise<S>
    read: (id: string) => Promise<D | Missing>
    discard: (ticket: string) => Promise<void>
  }
) {
  const draft = shallowRef<D>()
  const opened = ref(false)
  const source = shallowRef<S>()
  const reading = ref(false)
  const previewButton = ref<HTMLButtonElement>()
  const error = ref('')
  const feedback = ref('')
  const failure = ref('')
  let cancelled = false

  function discard(ticket: string) {
    return options.discard(ticket).catch(() => {})
  }

  onBeforeUnmount(() => {
    cancelled = true
    if (draft.value) void discard(draft.value.ticket)
  })

  watch([opened, options.record], async ([open, record], _, onCleanup) => {
    if (!open) return
    let stale = false
    onCleanup(() => { stale = true })
    error.value = ''
    try {
      const value = await options.load(record.id)
      if (!stale) source.value = value
    } catch {
      if (!stale) {
        source.value = undefined
        error.value = '无法读取本地保存的来源信息。'
      }
    }
  })

  async function preview() {
    if (props.busy || reading.value) return
    failure.value = ''
    feedback.value = ''
    await props.run(async () => {
      cancelled = false
      reading.value = true
      try {
        const result = await options.read(options.record().id)
        if (cancelled) {
          if (result.state === 'ready') await discard(result.ticket)
          failure.value = '已取消 Linear 请求。'
        } else if (result.state === 'ready') draft.value = result
        else if (result.state === 'transferred') {
          feedback.value = result.project
            ? `待核对归属。来源已转到「${result.project}」，本地事项和文件保留在原项目。`
            : '待核对归属。来源已离开原项目，本地事项和文件保留在原项目。'
        } else {
          const status = { archived: '来源已归档', deleted: '来源已移至回收站', unavailable: '暂时无法访问来源' }
          feedback.value = status[result.state] + `。本地${options.kind}和文件已保留。`
        }
      } catch (reason) {
        failure.value = reason instanceof Error ? reason.message : '读取失败，请稍后重试。'
      } finally { reading.value = false }
    })
    if (!draft.value) previewButton.value?.focus({ preventScroll: true })
  }

  async function cancelReading() {
    cancelled = true
    try { await window.workpack.cancelLinearRead() }
    catch { failure.value = '取消读取失败，请稍后重试。' }
  }

  async function cancel() {
    if (draft.value) void discard(draft.value.ticket)
    draft.value = undefined
    failure.value = ''
    await nextTick()
    previewButton.value?.focus()
  }

  async function apply(save: (value: D) => Promise<string>) {
    const value = draft.value
    if (props.busy || !value) return
    failure.value = ''
    await props.run(async () => {
      try {
        feedback.value = await save(value)
        draft.value = undefined
        await props.refresh()
      } catch (reason) {
        failure.value = reason instanceof Error ? reason.message : '更新失败，请重新预览。'
      }
    })
    if (!draft.value) previewButton.value?.focus({ preventScroll: true })
  }

  return { draft, opened, source, reading, previewButton, error, feedback, failure, preview, cancelReading, cancel, apply }
}
