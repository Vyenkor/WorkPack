export const sidebarLabels = {
  home: '工作台', projects: '项目', pending: '待处理', calendar: '日历',
  drafts: '草稿箱', templates: '文件库', customers: '客户档案', removed: '已移除'
} as const
export type SidebarPage = keyof typeof sidebarLabels
export const defaultOrder = Object.keys(sidebarLabels) as SidebarPage[]

export function readOrder(raw: string | null): SidebarPage[] {
  if (!raw) return defaultOrder
  try {
    const ids: unknown = JSON.parse(raw)
    if (Array.isArray(ids)) {
      // Keep known entries in order and append any pages introduced by an update.
      const known = ids.filter((id): id is SidebarPage => defaultOrder.includes(id))
      return [...new Set([...known, ...defaultOrder])]
    }
  } catch { /* Ignore corrupted preferences. */ }
  return defaultOrder
}

export function movePage(order: SidebarPage[], from: number, to: number) {
  if (from === to || !order[from] || !order[to]) return order
  const next = order.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
