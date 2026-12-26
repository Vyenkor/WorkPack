import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('调整列宽时移开键盘焦点再按 Esc 能取消，切换分组不会沿用拖动中的列宽', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-columns-'))
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: path.join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: /待处理/ }).click()
    const grip = page.getByRole('separator', { name: '文件列宽', exact: true })
    const group = page.getByRole('combobox', { name: '分组' })
    const reset = page.getByRole('button', { name: '恢复默认列宽' })
    const width = () => grip.evaluate(el => el.parentElement!.offsetWidth)
    const opacity = () => grip.evaluate(el => Number(getComputedStyle(el, '::after').opacity))
    async function drag() {
      const box = (await grip.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + 48, box.y + box.height / 2)
    }

    const initial = await width()
    await drag()
    await expect.poll(width).toBe(initial + 48)
    await expect.poll(opacity).toBe(1)
    await page.keyboard.press('Tab')
    await expect(grip).not.toBeFocused()
    await expect.poll(opacity).toBe(0)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect.poll(width).toBe(initial)
    await expect(reset).toHaveCount(0)

    await grip.press('Shift+ArrowRight')
    const saved = initial + 32
    await expect.poll(width).toBe(saved)
    await drag()
    await expect.poll(width).toBe(saved + 48)
    await group.selectOption('none')
    await expect(page.locator('.pending-table')).toHaveAttribute('data-group-by', 'none')
    await page.mouse.up()
    await expect(reset).toHaveCount(0)
    await group.selectOption('project')
    await expect.poll(width).toBe(saved)

    // The browser can retarget the release before the grip ever gets pointer capture.
    await grip.evaluate(el => {
      const cell = el.parentElement!
      cell.addEventListener('pointerdown', event => cell.setPointerCapture(event.pointerId), { once: true })
    })
    await drag()
    await expect(grip).toHaveAttribute('data-dragging', '')
    await expect.poll(width).toBe(saved + 48)
    await page.mouse.up()
    await expect(grip).not.toHaveAttribute('data-dragging')
    await expect.poll(width).toBe(saved + 48)
    await grip.press('ArrowLeft')
    await expect.poll(width).toBe(saved + 40)

    // The grip can also lose capture after it has received a move with the button down.
    await drag()
    await expect.poll(width).toBe(saved + 88)
    await grip.evaluate(el => {
      el.addEventListener('pointermove', event => {
        el.parentElement!.setPointerCapture((event as PointerEvent).pointerId)
      }, { once: true })
      el.addEventListener('lostpointercapture', () => el.setAttribute('data-test-lost-capture', ''), { once: true })
    })
    const moved = (await grip.boundingBox())!
    await page.mouse.move(moved.x + moved.width / 2 + 8, moved.y + moved.height / 2)
    await page.mouse.move(moved.x + moved.width / 2 + 16, moved.y + moved.height / 2)
    await expect(grip).toHaveAttribute('data-test-lost-capture', '')
    await expect(grip).toHaveAttribute('data-dragging', '')
    await expect.poll(width).toBe(saved + 104)
    await page.mouse.up()
    await expect(grip).not.toHaveAttribute('data-dragging')
    await expect.poll(width).toBe(saved + 104)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
