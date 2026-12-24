import { expect, type Page } from '@playwright/test'

export async function answerConfirmation(page: Page, accept = true) {
  const dialog = page.getByRole('alertdialog')
  const cancel = dialog.getByRole('button', { name: '取消', exact: true })
  await expect(cancel).toBeFocused()
  const message = await dialog.locator('#confirm-message').innerText()
  await (accept ? dialog.locator('button.primary') : cancel).click()
  await expect(dialog).toHaveCount(0)
  return message
}
