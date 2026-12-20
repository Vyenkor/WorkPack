import { expect, it } from 'vitest'
import type { BusinessEvent, Project } from '../src/shared/model'
import { calendarTaskPreview, indexCalendar } from '../src/renderer/src/calendar'

const event = (): BusinessEvent => ({ id: 'e', projectId: 'p', name: '验收', date: '2026-12-20', deadline: '', owner: '',
  templateId: '', templateIds: [], items: [] })
const project = (e: BusinessEvent): Project => ({ id: 'p', name: '项目', customer: '', contact: '', owner: '', note: '',
  folder: '', folderExists: true, events: [e] })

it('限量展示实际缺口，优先匹配搜索并区分空事项和完成事项', () => {
  const e = event()
  const entry = () => indexCalendar([project(e)], '2026-12-20', '', false).days.get(e.date)![0]
  const preview = (query = '') => calendarTaskPreview(entry(), '2026-12-21', query)
  expect(preview()).toEqual({ cell: '尚未添加文件项', lines: ['尚未添加文件项'] })
  e.deadline = e.date
  expect(preview().cell).toBe('已过截止日，尚未添加文件项')
  e.items = Array.from({ length: 4 }, (_, n) => ({ id: `i${n}`, eventId: 'e', name: `文件${n}`, note: '', templateId: null,
    tasks: Array.from({ length: 3 }, (_, t) => ({ id: `t${n}-${t}`, itemId: `i${n}`, name: `签字${t}`, position: t + 1, done: false })),
    attachments: n === 3 ? [{ id: 'a', itemId: 'i3', name: '旧附件', path: '', exists: false, createdAt: '' }] : [] }))
  expect(preview().lines).toEqual(['文件0 · 待签字0、待签字1 等 3 项', '文件1 · 待签字0、待签字1 等 3 项'])
  expect(preview('文件3').lines[0]).toContain('文件3')
  expect(preview().cell).toBe('待签字0')
  expect(preview('签字2').cell).toBe('待签字2')
  expect(preview('签字2').lines[0]).toContain('待签字2')
  e.items[3].tasks[0].name = '核对回执'
  expect(preview('文件3').cell).toBe('待核对回执')
  expect(preview('验收 核对回执').lines[0]).toContain('文件3 · 待核对回执')
  e.items.forEach(item => item.tasks.forEach(task => { task.done = true }))
  expect(preview().lines).toEqual(['文件3 · 附件失效'])
  e.items[3].attachments[0].exists = true
  expect(preview().lines).toEqual([])
  expect(preview().cell).toBe('')
})
