// Capture real Electron screens with disposable example data.
const { _electron, expect } = require('@playwright/test')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const repo = path.resolve(__dirname, '..')
const artifactBase = path.join(repo, 'Agent', 'Codex', 'artifacts')
const output = path.join(repo, 'docs', 'assets')
const xml = value => value.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char])

// Minimal, valid DOCX fixtures, rather than renamed text files.
function zip(entries) {
  const local = [], central = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const filename = Buffer.from(name)
    const source = Buffer.from(content)
    const data = zlib.deflateRawSync(source)
    const crc = zlib.crc32(source)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(8, 8)
    header.writeUInt32LE(crc, 14); header.writeUInt32LE(data.length, 18); header.writeUInt32LE(source.length, 22); header.writeUInt16LE(filename.length, 26)
    const directory = Buffer.alloc(46)
    directory.writeUInt32LE(0x02014b50, 0); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(8, 10)
    directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(data.length, 20); directory.writeUInt32LE(source.length, 24); directory.writeUInt16LE(filename.length, 28); directory.writeUInt32LE(offset, 42)
    local.push(header, filename, data); central.push(directory, filename)
    offset += header.length + filename.length + data.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10)
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}

const templates = [
  { name: '合同签署确认单', category: '交付资料', purpose: '记录合同资料复核与签署情况' },
  { name: '设备交付清单', category: '交付资料', purpose: '核对设备、附件及随附资料' },
  { name: '到货验收记录', category: '验收资料', purpose: '记录到货检查及验收结论' },
  { name: '培训签到表', category: '培训资料', purpose: '记录培训参与人员及完成情况' },
  { name: '项目归档清单', category: '交付资料', purpose: '检查项目资料是否齐全' }
]
function writeDocument(file, template) {
  fs.writeFileSync(file, zip({
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${xml(template.name)}</w:t></w:r></w:p><w:p><w:r><w:t>WorkPack 演示资料 · 2026年12月13日</w:t></w:r></w:p><w:p><w:r><w:t>${xml(template.purpose)}</w:t></w:r></w:p></w:body></w:document>`
  }))
}

async function saveOutputs(page, examples) {
  // Write valid drafts locally instead of launching the user's configured editor.
  await application.evaluate(({ shell }) => {
    Object.defineProperty(shell, 'openPath', { configurable: true, value: async () => '' })
  })
  const { projects } = await page.evaluate(() => window.workpack.snapshot())
  for (const example of examples) {
    const project = projects.find(entry => entry.name === example.name)
    const template = templates[example.files[0]]
    const item = project.events[0].items.find(entry => entry.name === template.name)
    const fileName = example.customer + ' · ' + template.name + '.docx'
    let outputId
    for (let version = 1; version <= example.versions; version++) {
      const draft = await page.evaluate(({ itemId, outputId, fileName }) => outputId
        ? window.workpack.startOutputEdit({ outputId, editorId: 'system' })
        : window.workpack.startTemplateEdit({ itemId, fileName, editorId: 'system' }),
      { itemId: item.id, outputId, fileName })
      writeDocument(draft.draftFullPath, { name: template.name, purpose: example.event + ' · 第 ' + version + ' 版' })
      // Leave the final revision of the first project visible for the draft screenshot.
      if (example === examples[0] && version === example.versions) {
        await page.evaluate(id => window.workpack.refreshEditSession(id), draft.id)
        break
      }
      await page.evaluate(sessionId => window.workpack.commitEditSession({ sessionId }), draft.id)
      const saved = await page.evaluate(async id => (await window.workpack.snapshot()).outputs.find(row => row.itemId === id), item.id)
      expect(saved.currentVersion).toBe(version)
      outputId = saved.id
    }
  }
}

let application
async function picker(file) {
  await application.evaluate(({ dialog }, file) => {
    Object.defineProperty(dialog, 'showOpenDialog', { configurable: true, value: async () => ({ canceled: false, filePaths: [file] }) })
  }, file)
}

// Reuse the offline test data. No Linear credentials or network requests are needed.
async function previewLinear(page) {
  const { identity, exampleProject, pageOf } = require('../tests/linear-fixtures.ts')
  const customer = { id: 'school', name: '青禾培训中心', archivedAt: null }
  const customers = pageOf([{ project: { id: exampleProject.id }, customer }])
  await application.evaluate(({ net, dialog }, { identity, projects, customers }) => {
    Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async () => ({ response: 1 }) })
    Object.defineProperty(net, 'fetch', { configurable: true, value: async (_url, init) => {
      const { query } = JSON.parse(init.body)
      const respond = data => Response.json({ data: { ...identity, ...data } })
      if (query.startsWith('query WorkPackIdentity')) return respond({})
      if (query.startsWith('query WorkPackProjects')) return respond({ projects })
      if (query.startsWith('query WorkPackProjectCustomers')) return respond({ customerNeeds: customers })
      throw new Error('Unexpected Linear request')
    } })
  }, { identity, projects: pageOf([exampleProject]), customers })
  await page.evaluate(() => window.workpack.connectLinear({ key: 'synthetic-preview-key', remember: false }))
  await page.getByRole('tab', { name: 'Linear' }).click()
  await page.getByRole('button', { name: '查看项目' }).click()
  const panel = page.getByRole('region', { name: 'Linear 项目' })
  await panel.getByRole('button', { name: /培训室改造/ }).click()
  await expect(panel).toContainText(customer.name)
}

async function capture(fixture) {
  const projects = path.join(fixture, 'projects')
  const originals = path.join(fixture, 'originals')
  for (const folder of [projects, originals]) fs.mkdirSync(folder)
  for (const template of templates) writeDocument(path.join(originals, template.name + '.docx'), template)
  const env = { ...process.env, WORKPACK_TEST_DATA: path.join(fixture, 'data') }
  delete env.ELECTRON_RUN_AS_NODE
  application = await _electron.launch({ executablePath: require('electron'), args: ['.'], cwd: repo, env })
  const page = await application.firstWindow()
  const screenshots = []
  const shot = async (name, target = page) => {
    await page.mouse.move(1, 1)
    await page.evaluate(async () => { await document.fonts.ready })
    await target.screenshot({ path: path.join(output, name), scale: 'css' })
    screenshots.push(name)
  }
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900))
  await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeVisible()
  await picker(projects)
  await page.evaluate(() => window.workpack.chooseStorageLocation('project'))
  for (const category of ['交付资料', '验收资料', '培训资料']) await page.evaluate(name => window.workpack.saveLibraryCategory({ name }), category)
  for (const template of templates) {
    const id = await page.evaluate(async template => {
      const category = (await window.workpack.snapshot()).categories.find(category => category.name === template.category)
      await window.workpack.saveLibraryFile({ name: template.name, purpose: template.purpose, categoryId: category.id })
      return (await window.workpack.snapshot()).templates.find(file => file.name === template.name).id
    }, template)
    await picker(path.join(originals, template.name + '.docx'))
    await page.evaluate(id => window.workpack.importLibraryFile(id), id)
  }
  // Keep the calendar on the same week as the workbench, including at month boundaries.
  const now = new Date()
  const day = offset => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
  }
  const examples = [
    { name: '云岚科技 · 设备交付', customer: '云岚科技', owner: '林舟', note: '设备资料已齐，等待客户签收。', event: '设备出库与交付', date: day(0), deadline: day(2), urgency: 'high', versions: 3, files: [1, 0, 4], done: [2, 3, 1] },
    { name: '青禾实验室 · 工作站验收', customer: '青禾实验室', owner: '陈星', note: '按验收清单逐项准备现场资料。', event: '现场验收资料', date: day(1), deadline: day(4), versions: 2, files: [2, 1], done: [1, 3] },
    { name: '启辰教育 · 培训交付', customer: '启辰教育', owner: '周宁', note: '培训及资料交接已完成。', event: '培训与归档', date: day(-2), versions: 1, files: [3, 4], done: [4, 4] },
    { name: '星河制造 · 售后维护', customer: '星河制造', owner: '林舟', note: '整理点检记录与维护交接资料。', event: '季度点检资料', date: day(-1), deadline: day(1), versions: 1, files: [4, 2], done: [2, 1] }
  ]
  await page.evaluate(async ({ examples, templates }) => {
    const library = (await window.workpack.snapshot()).templates
    for (const example of examples) {
      const projectId = await window.workpack.saveProject({ name: example.name, customer: example.customer, owner: example.owner, contact: '', note: example.note })
      const eventId = await window.workpack.createLibraryEvent({ projectId, templateIds: example.files.map(index => library.find(file => file.name === templates[index].name).id), name: example.event, date: example.date, deadline: example.deadline, urgency: example.urgency, owner: example.owner })
      const items = (await window.workpack.snapshot()).projects.find(project => project.id === projectId).events.find(event => event.id === eventId).items
      for (const item of items) {
        for (const name of ['资料复核', '签字确认', '归档']) await window.workpack.saveDocumentTask({ itemId: item.id, name })
      }
    }
  }, { examples, templates })
  await saveOutputs(page, examples)
  const snapshot = await page.evaluate(() => window.workpack.snapshot())
  for (const example of examples) {
    const project = snapshot.projects.find(project => project.name === example.name)
    for (const item of project.events[0].items) {
      const index = example.files.findIndex(index => templates[index].name === item.name)
      const done = example.done[index]
      if (done && !item.attachments.length) {
        const file = path.join(originals, example.customer + ' · ' + item.name + '.docx')
        writeDocument(file, { name: item.name, purpose: example.event })
        await picker(file)
        await page.evaluate(id => window.workpack.importAttachments(id), item.id)
      }
      for (const task of item.tasks.slice(0, done)) {
        await page.evaluate(id => window.workpack.setDocumentTaskDone({ id, done: true }), task.id)
      }
    }
  }
  await page.evaluate(async () => {
    const { projects, outputs } = await window.workpack.snapshot()
    const project = projects.find(p => p.customer === '青禾实验室')
    const item = project.events[0].items.find(i => i.name === '设备交付清单')
    await window.workpack.startTemplateEdit({ itemId: item.id, fileName: '青禾实验室 · 设备交付清单.docx', editorId: 'system' })
    const delivery = projects.find(p => p.customer === '云岚科技')
    const version = outputs.find(o => o.projectId === delivery.id).versions.find(v => v.version === 2)
    await window.workpack.setOutputFinal({ outputId: version.outputId, versionId: version.id, expectedFinalId: null })
  })
  await page.reload()
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator('.home-project')).toHaveCount(examples.length)
  await expect(page.locator('.home-project').filter({ hasText: '启辰教育' }).locator('.progress-ring.complete')).toHaveText('100%')
  await expect(page.locator('.activity-row')).toHaveCount(6)
  await expect(page.locator('.overview-total')).toHaveText('共 7 份待处理文件')
  await expect(page.locator('.home-project').filter({ hasText: '云岚科技' }).locator('.progress-arc')).toHaveAttribute('stroke-dashoffset', '50')
  await expect(page.locator('.nav-count').first()).toBeVisible()
  await shot('workbench.png')
  const nav = name => page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true })
  await nav('日历').click()
  await page.locator('.calendar-day[data-date="' + day(0) + '"]').click()
  await expect(page.getByRole('complementary', { name: '日历清单' })).toContainText('设备出库与交付')
  await shot('calendar.png')
  await page.getByRole('button', { name: '周视图', exact: true }).click()
  await shot('calendar-week.png')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: /^草稿箱，/ }).click()
  await expect(page.locator('.draft-row')).toHaveCount(2)
  await shot('draft-inbox.png')
  await nav('项目').click()
  await expect(page.locator('.project-card')).toHaveCount(4)
  await shot('projects.png')
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name: '搜索项目或任意内容' }).fill('云岚 清单')
  await expect(page.getByRole('option').first()).toBeVisible()
  await expect(page.getByRole('listbox', { name: '搜索结果' }).locator('mark').first()).toBeVisible()
  await shot('global-search.png')
  await page.getByRole('combobox', { name: '搜索项目或任意内容' }).clear()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /云岚科技 · 设备交付/ }).first().click()
  await page.locator('.event-card').first().click()
  await expect(page.locator('.event-drawer .document-card')).toHaveCount(3)
  const banner = page.locator('.edit-session-banner')
  await expect(banner).toContainText('草稿已修改')
  await shot('project-drawer.png')
  await banner.getByRole('button', { name: '保存到项目' }).click()
  await expect(banner).toHaveCount(0, { timeout: 15000 })
  await expect(page.locator('.document-attachment', { hasText: 'Version 3' })).toBeVisible()
  await expect(page.getByText('已保存为项目产出', { exact: true })).toHaveCount(0)
  await page.locator('.event-drawer').evaluate(el => { el.scrollTop = 50 })
  const version = page.locator('.document-attachment', { hasText: 'Version 1' })
  await version.getByRole('button', { name: /版本操作$/ }).click()
  await expect(version.getByRole('button', { name: '导出此版本' })).toBeVisible()
  await shot('output-versions.png')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await nav('待处理').click()
  await expect(page.locator('.pending-row')).toHaveCount(9)
  await shot('pending.png')
  await nav('文件库').click()
  await page.getByRole('tab', { name: '模板文件' }).click()
  await expect(page.locator('.library-table tbody tr')).toHaveCount(5)
  await shot('library.png')
  await page.getByRole('tab', { name: '产出文件' }).click()
  await expect(page.locator('.output-library-table tbody tr')).toHaveCount(examples.length)
  const delivery = page.locator('.output-library-table tbody tr').filter({ hasText: '云岚科技' })
  await page.locator('.output-library-table .column-trigger').filter({ hasText: '更新时间' }).click()
  await expect(page.getByLabel('更新开始日期')).toBeVisible()
  await shot('output-timeline.png')
  await page.keyboard.press('Escape')
  await delivery.getByRole('button', { name: /操作$/ }).click()
  await page.getByRole('button', { name: '修改显示名称' }).click()
  const rename = page.getByRole('dialog', { name: '修改产出显示名称' })
  await expect(rename.getByRole('textbox', { name: '显示名称' })).toBeVisible()
  await shot('output-display-name.png')
  await rename.getByRole('button', { name: '取消' }).click()
  await expect(rename).toBeHidden()
  await delivery.getByRole('button', { name: /版本历史/ }).click()
  await expect(page.getByRole('region', { name: /的版本历史/ })).toContainText('最终版')
  await shot('output-library.png')
  await page.evaluate(async () => {
    const api = window.workpack
    const { projects } = await api.snapshot()
    const training = projects.find(p => p.customer === '启辰教育')
    await api.setProjectArchived({ projectId: training.id, archived: true })
    await api.saveCustomer({ name: '云岚科技', previousName: '云岚科技', contact: '王工 · 交付组', note: '每批交付后核对签收回执' })
  })
  await page.reload()
  await nav('项目').click()
  await page.getByRole('tab', { name: '已归档' }).click()
  await expect(page.locator('.project-card')).toContainText('启辰教育')
  await shot('project-archive.png')
  await nav('客户档案').click()
  await page.getByRole('button', { name: '查看客户档案：云岚科技' }).click()
  await page.getByRole('tab', { name: '资料' }).click()
  await expect(page.locator('.customer-materials')).toContainText('最终版 V2')
  await shot('customer-profile.png')
  // Remove sample records, after all other project screenshots.
  await page.evaluate(async () => {
    const { projects } = await window.workpack.snapshot()
    const training = projects.find(p => p.customer === '启辰教育')
    const maintenance = projects.find(p => p.customer === '星河制造')
    await window.workpack.removeRecord({ kind: 'event', targetId: training.events[0].id })
    await window.workpack.removeRecord({ kind: 'item', targetId: maintenance.events[0].items[0].id })
  })
  await page.reload()
  await nav('已移除').click()
  await expect(page.locator('[data-removed-id]')).toHaveCount(2)
  await shot('removed.png')
  await page.getByRole('button', { name: '我的工作空间' }).click()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  // Capture only the backup controls so machine-specific storage paths stay private.
  await shot('backup.png', page.getByRole('region', { name: '工作空间备份' }))
  await previewLinear(page)
  await shot('linear.png')
  await socialPreview(fixture)
  screenshots.push('social-preview.png')
  expect(errors).toEqual([])
  return { projects: 4, events: 4, templates: 5, items: 9, screenshots }
}

// Render a separate share card with the actual workbench, without changing the app page.
async function socialPreview(fixture) {
  const { pathToFileURL } = require('node:url')
  const html = path.join(fixture, 'preview.html')
  const logo = pathToFileURL(path.join(repo, 'src/renderer/src/assets/workpack-logo.png'))
  const screen = pathToFileURL(path.join(output, 'workbench.png'))
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8">
    <style>
      body { margin:0; width:1280px; height:640px; overflow:hidden; background:#ededee; color:#212124; font-family:"Microsoft YaHei",sans-serif }
      header { height:168px; margin:0 72px; display:flex; align-items:center; justify-content:space-between }
      header img { width:306px }
      h1 { font-size:32px; font-weight:600; letter-spacing:1px }
      main { margin:auto; width:1136px; border:1px solid #d6d6d8; border-radius:18px; overflow:hidden; box-shadow:0 20px 52px #0002 }
      main img { display:block; width:100% }
    </style>
    <header><img src="${logo}"><h1>跟进项目排期，管理文件版本与交付</h1></header>
    <main><img src="${screen}"></main>`)
  const [preview] = await Promise.all([
    application.waitForEvent('window'),
    application.evaluate(({ BrowserWindow }, file) => {
      const card = new BrowserWindow({ width: 1280, height: 640, useContentSize: true, frame: false, skipTaskbar: true })
      return card.loadFile(file)
    }, html)
  ])
  await withCleanup(async () => {
    await preview.evaluate(() => Promise.all(Array.from(document.images, img => img.decode())))
    await preview.screenshot({
      path: path.join(output, 'social-preview.png'), scale: 'css',
      clip: { x: 0, y: 0, width: 1280, height: 640 }
    })
  }, () => preview.close())
  // Convert the final PNG, including the canvas background and antialiased text.
  execFileSync(process.execPath, [path.join(__dirname, 'sync-brand-assets.cjs'), '--preview-only'], { windowsHide: true })
}

// Attempt every cleanup step, even if an earlier step or the capture itself failed.
async function withCleanup(run, ...steps) {
  const errors = []
  try { await run() }
  catch (error) { errors.push(error) }
  finally {
    for (const step of steps) {
      try { await step() }
      catch (error) { errors.push(error) }
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length) throw new AggregateError(errors, 'README capture encountered multiple failures', { cause: errors[0] })
}

async function main() {
  fs.mkdirSync(artifactBase, { recursive: true })
  const base = fs.realpathSync(artifactBase)
  const fixture = fs.mkdtempSync(path.join(base, 'readme-fixtures-'))
  let created
  await withCleanup(async () => {
    created = fs.lstatSync(fixture, { bigint: true })
    console.log(JSON.stringify(await capture(fixture)))
  }, async () => {
    if (application) await application.close()
  }, () => {
    const resolved = fs.realpathSync(fixture)
    const relative = path.relative(base, resolved)
    const current = fs.lstatSync(fixture, { bigint: true })
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !relative.startsWith('readme-fixtures-') ||
      relative !== path.basename(fixture) || !current.isDirectory() || !created?.ino || current.dev !== created.dev ||
      current.ino !== created.ino || current.birthtimeNs !== created.birthtimeNs) {
      throw new Error(`Refusing to clean an unexpected fixture path: ${fixture}`)
    }
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 })
    console.log('Temporary example projects, database and files removed.')
  })
}

main().catch(error => { console.error(error); process.exitCode = 1 })
