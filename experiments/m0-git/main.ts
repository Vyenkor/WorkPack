import { app } from 'electron'
import { lstatSync, mkdirSync, promises as fs, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { z } from 'zod'
import { ManagedGit } from '../../src/main/git-output-store'
import { OutputRecoveryProbe, type Checkpoint } from './recovery'

const id = z.string().uuid()
const project = z.object({ id, directory: z.string().min(1) })
const inputFile = z.object({ operationId: id, source: z.string().min(1) })
const request = z.discriminatedUnion('action', [
  z.object({ action: z.literal('diagnostics') }),
  z.object({ action: z.literal('recover'), project }),
  z.object({ action: z.literal('save'), project, operationId: id, outputId: id, source: z.string().min(1),
    stopAt: z.enum(['before-publish', 'after-publish', 'after-record']).optional() }),
  z.object({ action: z.literal('save-pair'), project, outputId: id, inputs: z.tuple([inputFile, inputFile]) }),
  z.object({ action: z.literal('export'), project, outputId: id, version: z.number().int().positive(), target: z.string().min(1) })
])

async function fixtureFile(root: string, name: string, kind: 'file' | 'directory' | 'new-file') {
  const parts = name.split(/[/\\]/)
  if (path.isAbsolute(name) || parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
    throw new Error('实验文件必须位于测试工作空间内')
  }
  let parent = root
  for (const part of parts.slice(0, -1)) {
    parent = path.join(parent, part)
    if (!(await fs.lstat(parent)).isDirectory()) throw new Error('实验路径必须使用普通目录')
  }
  const target = path.join(parent, parts.at(-1)!)
  if (kind !== 'new-file') {
    const stat = await fs.lstat(target)
    if (kind === 'file' ? !stat.isFile() : !stat.isDirectory()) throw new Error('实验文件或目录无效')
  }
  return target
}

async function run(workspace: string) {
  const root = realpathSync(workspace)
  const marker = path.join(root, '.workpack-m0-fixture')
  if (!lstatSync(marker).isFile() || readFileSync(marker, 'utf8').trim() !== 'workpack-m0-output-probe-v1') {
    throw new Error('实验工作空间标记无效')
  }
  const profile = path.join(root, 'electron-profile')
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  app.disableHardwareAcceleration()
  if (!app.requestSingleInstanceLock()) throw new Error('此实验工作空间正在使用')
  await app.whenReady()

  const started = performance.now()
  const git = new ManagedGit(path.join(process.resourcesPath, 'mingit', 'cmd', 'git.exe'))
  let probe: OutputRecoveryProbe | undefined
  let reply: { ok: boolean; result?: unknown; error?: string }
  try {
    const filename = await fixtureFile(root, 'request.json', 'file')
    const input = request.parse(JSON.parse(await fs.readFile(filename, 'utf8')))
    if (input.action === 'diagnostics') {
      reply = { ok: true, result: { resourcesPath: process.resourcesPath, ...await git.diagnostics(root) } }
    } else {
      const scope = { id: input.project.id, directory: await fixtureFile(root, input.project.directory, 'directory') }
      await fs.mkdir(path.join(root, 'staging'), { recursive: true })
      await fixtureFile(root, 'staging', 'directory')
      probe = new OutputRecoveryProbe(root, git)
      if (input.action === 'save') {
        const source = await fixtureFile(root, input.source, 'file')
        const checkpoint: Checkpoint | undefined = input.stopAt ? async phase => {
          if (input.stopAt !== phase) return
          await fs.writeFile(path.join(root, 'checkpoint.json'), JSON.stringify({ phase, pid: process.pid }), { flag: 'wx' })
          await new Promise<never>(() => { setInterval(() => {}, 1000) })
        } : undefined
        reply = { ok: true, result: await probe.save(scope, { ...input, source }, checkpoint) }
      } else if (input.action === 'save-pair') {
        const inputs = await Promise.all(input.inputs.map(async value => ({ ...value, outputId: input.outputId,
          source: await fixtureFile(root, value.source, 'file') })))
        const saved = await Promise.allSettled(inputs.map(value => probe!.save(scope, value)))
        reply = { ok: true, result: saved.map(value => {
          if (value.status === 'rejected') throw value.reason
          return value.value
        }) }
      } else if (input.action === 'export') {
        const target = await fixtureFile(root, input.target, 'new-file')
        reply = { ok: true, result: await probe.export(scope, input.outputId, input.version, target) }
      } else {
        await probe.recover(scope)
        reply = { ok: true, result: probe.status(scope) }
      }
    }
  } catch (error) {
    reply = { ok: false, error: error instanceof Error ? error.message : String(error) }
  } finally { probe?.close() }

  const temporary = path.join(root, 'reply.tmp')
  await fs.writeFile(temporary, JSON.stringify({ ...reply, elapsedMs: performance.now() - started,
    peakProcessKiB: process.resourceUsage().maxRSS }), { flag: 'wx' })
  await fs.rename(temporary, path.join(root, 'reply.json'))
  app.exit(reply.ok ? 0 : 1)
}

const workspace = process.argv.find(argument => argument.startsWith('--m0-workspace='))?.slice('--m0-workspace='.length)
if (!workspace || !path.isAbsolute(workspace)) app.exit(2)
else void run(workspace).catch(error => { console.error(error); app.exit(2) })
