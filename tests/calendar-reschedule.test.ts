import { expect, it } from 'vitest'
import { calendarRescheduleInput } from '../src/renderer/src/calendar'
import type { BusinessEvent } from '../src/shared/model'

const event: BusinessEvent = {
  id: 'event', projectId: 'project', name: '验收', owner: '王工', urgency: 'high',
  date: '2026-12-20', deadline: '2026-12-20', templateId: 'template', templateIds: ['template'], items: [],
  linear: { externalId: 'issue', identifier: 'WP-21' }
}

it('同日双类型仅调整所选日期，保留其他事项字段', () => {
  const base = { id: 'event', projectId: 'project', name: '验收', owner: '王工', urgency: 'high' }
  expect(calendarRescheduleInput(event, 'date', '2027-01-03'))
    .toEqual({ ...base, date: '2027-01-03', deadline: '2026-12-20' })
  expect(calendarRescheduleInput(event, 'deadline', '2027-02-01'))
    .toEqual({ ...base, date: '2026-12-20', deadline: '2027-02-01' })
  expect(event.date).toBe('2026-12-20')
  expect(event.deadline).toBe('2026-12-20')
})
