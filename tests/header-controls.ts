import type { Page } from '@playwright/test'

export function header(page: Page, label: string) {
  return page.locator(`.column-trigger[aria-label^="${label}"]`)
}

export async function chooseColumn(page: Page, label: string, option: string | RegExp) {
  await header(page, label).click()
  await page.locator('.action-menu-panel:not([inert])').getByRole('button', { name: option, exact: true }).click()
}

export async function setStatus(page: Page, status: '全部' | '未完成' | '已完成') {
  const current = await header(page, '待办状态').innerText()
  if (current.trim() === (status === '全部' ? '待办状态' : status)) return
  if (status === '全部') await page.getByRole('button', { name: '清除待办状态筛选' }).click()
  else await chooseColumn(page, '待办状态', status)
}

export async function setGroup(page: Page, value: 'none' | 'project' | 'event' | 'owner' | 'deadline') {
  await page.locator('.pending-group-by').selectOption(value)
}
