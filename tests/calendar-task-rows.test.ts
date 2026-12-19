import { expect, it } from 'vitest'
import { calendarTaskRows } from '../src/renderer/src/calendar'
import type { DocumentTask } from '../src/shared/model'

const task = (name: string, position: number): DocumentTask => ({
  name, position, id: String(position), itemId: 'report', done: false
})

it('preserves preparation, original order and task identity while prioritizing all matching terms', () => {
  const tasks = [task('准备文件', 0), task('归档', 1), task('客户确认', 2), task('客户签字Ａ', 3), task('客户签字Ｂ', 4)]
  expect(calendarTaskRows({ tasks }, '   ')).toBe(tasks)
  expect(calendarTaskRows({ tasks }, '项目 签字a 客户 客户')).toEqual([tasks[0], tasks[3], tasks[2], tasks[4], tasks[1]])
  expect(calendarTaskRows({ tasks }, '签字').map(row => row.id)).toEqual(['0', '3', '4', '1', '2'])
  expect(tasks.map(row => row.id)).toEqual(['0', '1', '2', '3', '4'])
  expect(calendarTaskRows({ tasks }, '归档')[1]).toBe(tasks[1])
})

it('finds the last task in a long checklist without duplicating or losing rows', () => {
  const tasks = Array.from({ length: 1001 }, (_, i) => task(i ? '核对清单 ' + i : '准备文件', i))
  const sorted = calendarTaskRows({ tasks }, '核对清单 １０００')
  expect(sorted[1]).toBe(tasks.at(-1))
  expect(new Set(sorted).size).toBe(tasks.length)
  expect(sorted.slice(2)).toEqual(tasks.slice(1, -1))
})
