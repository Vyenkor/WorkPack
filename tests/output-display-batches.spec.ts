import { _electron, expect, test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('产出按批显示并保留完整分组、筛选与批量选择范围', async ({}, info) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-output-batches-'))
  const data = path.join(root, 'data')
  const app = await _electron.launch({ executablePath: require('electron'), args: ['.'],
    env: { ...process.env, WORKPACK_TEST_DATA: data } })
  try {
    const page = await app.firstWindow()
    const fixture = await page.evaluate(async () => {
      const api = window.workpack
      const projectId = await api.saveProject({ name: '批次项目', customer: '客户', owner: '负责人', contact: '', note: '' })
      const items: { eventId: string; itemId: string }[] = []
      for (const name of ['交付甲', '交付乙']) {
        const eventId = await api.createLibraryEvent({ projectId, name })
        await api.saveItem({ eventId, name: '文件项', note: '' })
        const project = (await api.snapshot()).projects.find(p => p.id === projectId)!
        items.push({ eventId, itemId: project.events.find(e => e.id === eventId)!.items[0].id })
      }
      const project = (await api.snapshot()).projects.find(p => p.id === projectId)!
      return { projectId, folder: project.folder, items }
    })
    // Seed isolated records directly so this display test does not run a Git commit per row.
    await app.evaluate((_, { fixture, data }) => {
      const moduleApi = process.getBuiltinModule('module')
      const load = moduleApi.createRequire(process.cwd() + '/package.json')
      const Database = load('better-sqlite3')
      const fs = process.getBuiltinModule('fs')
      const path = process.getBuiltinModule('path')
      const crypto = process.getBuiltinModule('crypto')
      const db = new Database(path.join(data, 'workpack-v3.sqlite'))
      try {
        const insert = db.prepare(`INSERT INTO outputs (id,project_id,event_id,item_id,name,file_name,path,sha256,current_version,source_kind,source_id,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,1,'import',?,?,?)`)
        const version = db.prepare(`INSERT INTO output_versions (id,output_id,version,file_name,path,sha256,created_at,source) VALUES (?,?,1,?,?,?,?,'recorded')`)
        const hash = crypto.createHash('sha256').update('内容').digest('hex')
        const now = new Date().toISOString()
        db.transaction(() => {
          for (let i = 0; i < 180; i++) {
            const item = fixture.items[i % 2]
            const id = crypto.randomUUID(), name = `产出 ${String(i).padStart(3, '0')}`, file = name + '.docx'
            fs.writeFileSync(path.join(fixture.folder, file), '内容')
            insert.run(id, fixture.projectId, item.eventId, item.itemId, name, file, file, hash, crypto.randomUUID(), now, now)
            version.run(crypto.randomUUID(), id, file, file, hash, now)
          }
        })()
      } finally { db.close() }
    }, { fixture, data })
    await page.reload()
    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '文件库' }).click()
    const start = Date.now()
    await page.getByRole('tab', { name: '产出文件' }).click()
    const panel = page.getByRole('tabpanel', { name: '产出文件' })
    const rows = panel.locator('.output-row-check')
    await expect(rows).toHaveCount(30)
    await expect(panel.getByRole('checkbox', { name: '全选当前结果（共 180 份）', exact: true })).toBeVisible()
    console.info(`180 份产出，首批渲染 ${await rows.count()} 行，打开至断言 ${Date.now() - start}ms`)
    await panel.getByRole('group', { name: '产出分组' }).getByRole('button', { name: '事项' }).click()
    await expect(panel.locator('th[scope="rowgroup"]')).toHaveCount(1)
    await expect(panel.locator('th[scope="rowgroup"]')).toContainText('90 份')
    const more = panel.getByRole('button', { name: /显示更多/ })
    await more.press('Enter')
    await expect(rows).toHaveCount(60)
    await expect(rows.nth(30)).toBeFocused()
    await panel.getByRole('checkbox', { name: '全选当前结果' }).check()
    await expect(panel.getByText('已选 180 份')).toBeVisible()
    await panel.getByRole('button', { name: '批量导出' }).click()
    const dialog = page.getByRole('dialog', { name: '批量导出产出' })
    await expect(dialog.getByText('已选择 180 份产出')).toBeVisible()
    await expect(dialog.locator('li')).toHaveCount(180)
    await dialog.getByRole('button', { name: '取消' }).click()
    await rows.nth(45).focus()
    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('button', { name: '工作台' }).click()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(rows).toHaveCount(60)
    await expect(rows.nth(45)).toBeFocused()
    await expect(rows.nth(45)).toBeInViewport()
    await expect(panel.getByText('已选 180 份')).toBeVisible()
    const search = panel.getByRole('searchbox', { name: '搜索产出文件' })
    await search.fill('产出 17')
    // “产出”和“17”分别匹配，除了 170 至 179，也包括 017 和 117。
    const expectedFiles = [17, 117, ...Array.from({ length: 10 }, (_, i) => 170 + i)]
      .map(n => `WP_批次项目_${n % 2 ? '交付乙' : '交付甲'}_产出 ${String(n).padStart(3, '0')}_V1.docx`).sort()
    await expect(rows).toHaveCount(expectedFiles.length)
    await expect(panel.getByRole('checkbox', { name: '全选当前结果', exact: true })).toBeChecked()
    await expect(panel.getByText('已选 12 份')).toBeVisible()
    await panel.getByRole('button', { name: '批量导出' }).click()
    await dialog.getByRole('combobox', { name: '导出版本' }).selectOption('current')
    const destination = path.join(root, 'exports')
    fs.mkdirSync(destination)
    await app.evaluate(({ dialog }, folder) => {
      Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) })
    }, destination)
    await dialog.getByRole('button', { name: '选择文件夹并导出' }).click()
    await expect(dialog.getByText('成功 12 份，失败 0 份')).toBeVisible()
    expect(fs.readdirSync(destination).sort()).toEqual(expectedFiles)
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await panel.getByRole('button', { name: '清除搜索' }).click()
    await expect(rows).toHaveCount(30)
    await expect(panel.getByText('已选 12 份')).toBeVisible()
    await expect(panel.locator('th[scope="rowgroup"]')).toContainText('90 份')
    for (const [width, height] of [[1050, 700], [1280, 800], [1600, 1000]]) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size as [number, number]), [width, height])
      await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
      await page.screenshot({ path: info.outputPath(`output-batches-${width}.png`), scale: 'css' })
    }
    // The next tab visit should check the new first page, leaving the last file for a later filter.
    await page.getByRole('tab', { name: '模板文件' }).click()
    for (const n of ['000', '179']) fs.writeFileSync(path.join(fixture.folder, '产出 ' + n + '.docx'), '外部修改')
    await page.getByRole('tab', { name: '产出文件' }).click()
    const warning = panel.getByText('内容不一致，请先恢复正确版本')
    await expect(warning).toHaveCount(1)
    await expect(panel.getByRole('button', { name: '产出 000', exact: true })).toBeDisabled()
    const mismatches = () => page.evaluate(async () => (await window.workpack.snapshot()).outputs
      .filter(output => output.contentMismatch).map(output => output.name))
    expect(await mismatches()).toEqual(['产出 000'])
    await search.fill('产出 179')
    await expect(rows).toHaveCount(1)
    await expect(panel.getByRole('button', { name: '产出 179', exact: true })).toBeDisabled()
    await expect(warning).toHaveCount(1)
    expect(await mismatches()).toEqual(['产出 000', '产出 179'])
    fs.writeFileSync(path.join(fixture.folder, '产出 179.docx'), '内容')
    await search.fill('没有匹配')
    await expect(rows).toHaveCount(0)
    await search.fill('产出 179')
    await expect(panel.getByRole('button', { name: '产出 179', exact: true })).toBeEnabled()
    await expect(warning).toHaveCount(0)
  } finally {
    await app.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
