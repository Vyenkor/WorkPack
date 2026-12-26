import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import zlib from 'node:zlib'
import { inspect } from 'node:util'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const script = fs.readFileSync('scripts/capture-readme.cjs', 'utf8')
let root: string, artifacts: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-readme-'))
  artifacts = path.join(root, 'Agent', 'Codex', 'artifacts')
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

// Run the CLI against a disposable repository. No real browser, application or assets.
async function run(failure: 'setup' | 'close' | 'remove' | 'replace' | 'junction') {
  const process = { env: {}, exitCode: 0 }
  const errors = vi.fn()
  const disk = {
    ...fs,
    mkdirSync(dir: string, options?: fs.MakeDirectoryOptions) {
      if (failure === 'setup' && path.basename(dir) === 'originals') throw new Error('setup failed')
      return fs.mkdirSync(dir, options)
    },
    rmSync(dir: string, options: fs.RmOptions) {
      if (failure === 'remove') throw new Error('remove failed')
      fs.rmSync(dir, options)
    }
  }
  const close = vi.fn(async () => {
    if (failure === 'close' || failure === 'remove') throw new Error('close failed')
    const fixture = path.join(artifacts, fs.readdirSync(artifacts)[0])
    fs.renameSync(fixture, path.join(root, 'moved'))
    const replacement = failure === 'junction' ? path.join(artifacts, 'readme-fixtures-other') : fixture
    fs.mkdirSync(replacement)
    fs.writeFileSync(path.join(replacement, 'keep'), 'other')
    if (failure === 'junction') fs.symlinkSync(replacement, fixture, 'junction')
  })
  const app = { close, firstWindow: async () => { throw new Error('capture failed') } }
  const modules: Record<string, unknown> = {
    'node:fs': disk, 'node:path': path, 'node:zlib': zlib, 'node:child_process': {},
    electron: 'fake', '@playwright/test': { _electron: { launch: async () => app } }
  }
  await vm.runInNewContext(script, {
    __dirname: path.join(root, 'scripts'), process, Buffer, console: { log: vi.fn(), error: errors },
    require: (name: string) => modules[name]
  })
  expect(process.exitCode).toBe(1)
  expect(close).toHaveBeenCalledTimes(failure === 'setup' ? 0 : 1)
  return inspect(errors.mock.calls, { depth: 8 })
}

it('cleans partially initialized fixtures', async () => {
  expect(await run('setup')).toContain('setup failed')
  expect(fs.readdirSync(artifacts)).toEqual([])
})

it.each(['close', 'remove'] as const)('reports capture and cleanup failures together: %s', async failure => {
  const message = await run(failure)
  expect(message).toContain('capture failed')
  expect(message).toContain('close failed')
  if (failure === 'remove') expect(message).toContain('remove failed')
  else expect(fs.readdirSync(artifacts)).toEqual([])
})

it.each(['replace', 'junction'] as const)('refuses to delete a substituted fixture: %s', async failure => {
  const message = await run(failure)
  expect(message).toContain('capture failed')
  expect(message).toContain('Refusing')
  const replacement = fs.readdirSync(artifacts)[0]
  expect(fs.readFileSync(path.join(artifacts, replacement, 'keep'), 'utf8')).toBe('other')
})
