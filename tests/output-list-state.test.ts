import { expect, it, vi } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WorkPackService } from '../src/main/service'
import * as digests from '../src/main/file-digest'

it('reads each listed file once and refreshes changed, missing and linked paths', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-output-list-state-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  try {
    const projectId = service.saveProject({ name: '项目', customer: '中心', owner: '负责人', contact: '', note: '' })
    const eventId = service.createLibraryEvent({ projectId, templateIds: [], name: '验收' })
    service.saveItem({ eventId, name: '签字回执', note: '' })
    const itemId = service.snapshot().projects[0].events[0].items[0].id
    const file = path.join(root, '回执.docx')
    fs.writeFileSync(file, 'original')
    const sha256 = createHash('sha256').update('original').digest('hex')
    const outputId = randomUUID()
    const copy = service.recordOutput(file, { projectId, itemId, outputId, version: 1, sha256, imported: true })
    const folder = service.projectPath(projectId)
    const target = path.join(folder, copy.path)
    const read = () => service.listOutputs()[0]
    const stat = vi.spyOn(fs, 'statSync')
    const lstat = vi.spyOn(fs, 'lstatSync')
    const exists = vi.spyOn(fs, 'existsSync')
    try {
      const output = read()
      expect(output.exists && output.versions[0].exists).toBe(true)
      const lookedUp = [...stat.mock.calls, ...lstat.mock.calls, ...exists.mock.calls].filter(([name]) => name === target)
      expect(lookedUp).toHaveLength(1)
    } finally { stat.mockRestore(); lstat.mockRestore(); exists.mockRestore() }
    fs.writeFileSync(target, 'external changes')
    expect((await service.checkLibraryOutputContents({ outputIds: [outputId], historyId: null }))[0].contentMismatch).toBe(true)
    expect(read().versions[0].contentMismatch).toBe(true)
    fs.unlinkSync(target)
    expect(read()).toMatchObject({ exists: false, contentMismatch: false })
    fs.copyFileSync(file, target)
    expect((await service.checkEventOutputContents(eventId))[0].contentMismatch).toBe(false)
    // Keep all fixtures inside the temporary directory, including the junction target.
    const parent = path.dirname(target)
    const outside = path.join(root, 'moved')
    fs.renameSync(parent, outside)
    fs.symlinkSync(outside, parent, 'junction')
    try {
      expect(read().exists).toBe(false)
      expect(read().versions[0].exists).toBe(false)
    } finally { fs.unlinkSync(parent) }
    fs.renameSync(outside, parent)
    expect(read().exists).toBe(true)
    const update = service.db.prepare('UPDATE outputs SET path=? WHERE id=?')
    update.run(path.relative(folder, file), outputId)
    expect(read().exists).toBe(false)
    update.run(target, outputId)
    expect(read().exists).toBe(false)
  } finally {
    service.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

it('shares one file check across snapshot attachments, outputs and versions only for that read', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-snapshot-files-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  try {
    const projectId = service.saveProject({ name: '项目', customer: '中心', owner: '负责人', contact: '', note: '' })
    const eventId = service.createLibraryEvent({ projectId, name: '验收' })
    service.saveItem({ eventId, name: '签字回执', note: '' })
    const item = service.snapshot().projects[0].events[0].items[0]
    const file = path.join(root, '回执.docx')
    fs.writeFileSync(file, 'original')
    const sha256 = createHash('sha256').update('original').digest('hex')
    const copy = service.recordOutput(file, {
      projectId, itemId: item.id, outputId: randomUUID(), version: 1, sha256, imported: true, completePrepTask: true
    })
    const target = path.join(service.projectPath(projectId), copy.path)
    const check = (available: boolean, checkedPath = target) => {
      const lstat = vi.spyOn(fs, 'lstatSync')
      try {
        const { projects, outputs } = service.snapshot()
        const current = projects[0].events[0].items[0]
        expect(current.attachments[0].exists).toBe(available)
        expect(current.tasks[0].done).toBe(available)
        expect(outputs[0].exists).toBe(available)
        expect(outputs[0].versions[0].exists).toBe(available)
        expect(lstat.mock.calls.filter(([file]) => file === checkedPath)).toHaveLength(1)
      } finally { lstat.mockRestore() }
    }
    check(true)
    fs.unlinkSync(target)
    check(false)
    fs.copyFileSync(file, target)
    check(true)
    const parent = path.dirname(target)
    const moved = path.join(root, 'moved')
    fs.renameSync(parent, moved)
    fs.symlinkSync(moved, parent, 'junction')
    try { check(false, parent) } finally { fs.unlinkSync(parent) }
    fs.renameSync(moved, parent)
    check(true)
  } finally {
    service.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

it('checks displayed current files and only the expanded local history, then cancels a superseded query', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-content-scope-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  try {
    const projectId = service.saveProject({ name: '项目', customer: '客户', owner: '经办人', contact: '', note: '' })
    const eventId = service.createLibraryEvent({ projectId, name: '签收' })
    service.saveItem({ eventId, name: '清单', note: '' })
    const itemId = service.snapshot().projects[0].events[0].items[0].id
    const save = (outputId: string, version: number) => {
      const source = path.join(root, outputId + '-V' + version + '.pdf')
      fs.writeFileSync(source, '原件')
      const sha256 = createHash('sha256').update('原件').digest('hex')
      const saved = service.recordOutput(source, { projectId, itemId, outputId, version, sha256, imported: true })
      return path.join(service.projectPath(projectId), saved.path)
    }
    const a = randomUUID(), b = randomUUID()
    const earlier = save(a, 1), current = save(a, 2), hidden = save(b, 1)
    fs.writeFileSync(earlier, '外部修改')
    fs.writeFileSync(hidden, '另一个外部修改')
    const streams = vi.spyOn(fs, 'createReadStream')
    try {
      const scope = { outputIds: [a], historyId: null }
      const listed = await service.checkLibraryOutputContents(scope)
      expect(listed.map(row => row.id)).toEqual([a])
      expect(streams.mock.calls.map(([file]) => file)).toEqual([current])
      expect(listed[0].contentMismatch).toBe(false)
      expect(listed[0].versions[0].contentMismatch).toBe(false)
      const expanded = await service.checkLibraryOutputContents({ ...scope, historyId: a })
      expect(expanded[0].versions[0].contentMismatch).toBe(true)
      expect(streams.mock.calls.map(([file]) => file)).toEqual([current, earlier])
      const cancelled = service.checkLibraryOutputContents({ outputIds: [b], historyId: null })
      expect(await service.checkLibraryOutputContents({ outputIds: [], historyId: null })).toEqual([])
      expect(await cancelled).toEqual([])
      const next = await service.checkLibraryOutputContents({ outputIds: [b, b], historyId: null })
      expect(next).toHaveLength(1)
      expect(next[0]).toMatchObject({ id: b, contentMismatch: true })
      expect((await service.checkEventOutputContents(eventId)).map(row => row.id)).toEqual([a, b])
    } finally { streams.mockRestore() }
  } finally {
    service.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

it.each(['library', 'drawer', 'busy', 'cancel', 'removed', 'junction'])('rechecks a file saved during its background read: %s', async mode => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-live-output-'))
  const projectRoot = path.join(root, 'projects')
  fs.mkdirSync(projectRoot)
  const service = new WorkPackService(path.join(root, 'data'), undefined, { projectRoot })
  try {
    const projectId = service.saveProject({ name: '项目', customer: '客户', owner: '负责人', contact: '', note: '' })
    const eventId = service.createLibraryEvent({ projectId, name: '验收' })
    service.saveItem({ eventId, name: '清单', note: '' })
    const itemId = service.snapshot().projects[0].events[0].items[0].id
    const file = path.join(root, '原件.docx'), id = randomUUID()
    fs.writeFileSync(file, '项目原件')
    const sha256 = await digests.fileDigest(file)
    const copy = service.recordOutput(file, { projectId, itemId, outputId: id, version: 1, sha256, imported: true })
    const target = path.join(service.projectPath(projectId), copy.path)
    const check = () => mode === 'drawer' ? service.checkEventOutputContents(eventId)
      : service.checkLibraryOutputContents({ outputIds: [id], historyId: null })
    const read = digests.fileDigest
    let writes = 0
    const digest = vi.spyOn(digests, 'fileDigest').mockImplementation(async (name, signal) => {
      const result = await read(name, signal)
      if (!writes || (mode === 'busy' && writes < 3)) {
        if (mode === 'removed') fs.unlinkSync(target)
        else if (mode === 'junction') {
          const folder = path.dirname(target), external = path.join(root, '移走的目录')
          fs.renameSync(folder, external)
          fs.appendFileSync(path.join(external, path.basename(target)), '新增')
          fs.symlinkSync(external, folder, 'junction')
        } else fs.appendFileSync(target, '新增')
        writes++
        if (mode === 'cancel') await service.checkEventOutputContents(null)
      }
      return result
    })
    const outputs = await check()
    if (mode === 'cancel') {
      expect(outputs).toEqual([])
      expect(digest).toHaveBeenCalledTimes(1)
      return
    }
    if (mode === 'removed' || mode === 'junction') {
      expect(outputs[0]).toMatchObject({ exists: false, contentMismatch: false })
      expect(digest).toHaveBeenCalledTimes(1)
      return
    }
    if (mode === 'busy') {
      expect(digest).toHaveBeenCalledTimes(2)
      expect(outputs[0].contentMismatch).toBe(false)
      digest.mockRestore()
      expect((await check())[0].contentMismatch).toBe(true)
      return
    }
    expect(outputs[0]).toMatchObject({ contentMismatch: true, versions: [{ contentMismatch: true }] })
    const exists = vi.spyOn(fs, 'existsSync')
    expect((await check())[0].contentMismatch).toBe(true)
    expect(digest).toHaveBeenCalledTimes(2)
    expect(exists.mock.calls.some(([name]) => name === target)).toBe(false)
  } finally {
    vi.restoreAllMocks()
    service.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
