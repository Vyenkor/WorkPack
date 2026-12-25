// 菜单打开后才统计，避免每次搜索都为所有列遍历数据。
export function columnCounts<T>(rows: readonly T[], key: (row: T) => string | undefined) {
  const counts = new Map<string, number>([['', rows.length]])
  for (const row of rows) {
    const value = key(row)
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return counts
}
