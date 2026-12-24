import { expect, test } from 'vitest'
import { formatDate } from '../src/renderer/src/date-format'

test('项目卡片和详情只省略当年的年份，跨年后重新判断', () => {
  expect(formatDate('2026-12-23', '2026-12-31')).toBe('12月23日')
  expect(formatDate('2026-12-23', '2027-01-01')).toBe('2026年12月23日')
  expect(formatDate('2027-01-01', '2026-12-31')).toBe('2027年1月1日')
  expect(formatDate('2026-12-23')).toBe('2026年12月23日')
  expect(formatDate('', '2026-12-31')).toBe('')
})
