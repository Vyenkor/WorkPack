import { afterEach, expect, test, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from '../package.json'
import { SoftwareUpdates } from '../src/main/software-update'
import { defaultUpdatePreferences as defaults, type UpdateState } from '../src/shared/software-update'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-update-'))
  dirs.push(dir)
  const file = path.join(dir, 'setup.exe')
  fs.writeFileSync(file, 'fixture')
  const info = {
    version: '1.0.0', releaseNotes: '<p>更新说明</p>',
    files: [{ url: 'WorkPack-1.0.0-Setup.exe', sha512: createHash('sha512').update('fixture').digest('base64') }]
  }
  const driver = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(async () => ({ isUpdateAvailable: true, updateInfo: info })),
    downloadUpdate: vi.fn(async () => {
      driver.emit('download-progress', { percent: 46.8 })
      return { updateFile: file }
    }),
    quitAndInstall: vi.fn()
  })
  const states: UpdateState[] = []
  const updates = new SoftwareUpdates('0.9.0', dir, driver as unknown as ConstructorParameters<typeof SoftwareUpdates>[2], s => states.push(s))
  return { dir, file, driver, updates, states, info }
}

test('one startup check downloads a verified update and waits for explicit restart', async () => {
  const { driver, updates, states } = setup()
  await Promise.all([updates.check(true), updates.check(), updates.download()])
  expect(driver.checkForUpdates).toHaveBeenCalledOnce()
  expect(driver.downloadUpdate).toHaveBeenCalledOnce()
  expect(driver).toMatchObject({ updateManifestPublicKey: build.updateManifest.publicKey, allowDowngrade: false,
    autoInstallEvent: 'manual', autoDownload: false, allowPrerelease: false, disableWebInstaller: true })
  expect(states.some(s => s.progress === 46)).toBe(true)
  expect(updates.state).toMatchObject({ phase: 'ready', progress: 100, notes: '更新说明' })
  await updates.install(false)
  expect(driver.quitAndInstall).not.toHaveBeenCalled()
  await Promise.all([updates.install(true), updates.install(true)])
  expect(driver.quitAndInstall).toHaveBeenCalledOnce()
  expect(driver.quitAndInstall).toHaveBeenCalledWith({ isSilent: true, isForceRunAfter: true })
  driver.emit('error', new Error('failed to launch'))
  expect(updates.state.phase).toBe('error')
})

test('rejects a cached installer modified after download, then permits a fresh check', async () => {
  const { file, driver, updates, info } = setup()
  await updates.check()
  fs.appendFileSync(file, 'modified')
  await updates.install(true)
  expect(driver.quitAndInstall).not.toHaveBeenCalled()
  expect(updates.state.message).toContain('校验失败')
  driver.checkForUpdates.mockResolvedValueOnce({ isUpdateAvailable: false, updateInfo: info })
  await updates.check()
  expect(updates.state.phase).toBe('current')
})

test('preferences persist, manual downloads and opt-in exit installation stay independent', async () => {
  const { updates, driver, dir } = setup()
  const prefs = { ...defaults, checkOnStartup: false, autoDownload: false, installOnQuit: true, allowPrerelease: true }
  expect(() => updates.savePreferences({ ...prefs, feed: 'untrusted' })).toThrow()
  updates.savePreferences(prefs)
  const disabled = new SoftwareUpdates('0.9.0', dir, null, vi.fn())
  expect(disabled.state).toMatchObject({ phase: 'disabled', preferences: prefs })
  await updates.check(true)
  expect(driver.checkForUpdates).not.toHaveBeenCalled()
  await updates.check()
  expect(updates.state.phase).toBe('available')
  expect(driver).toMatchObject({ allowPrerelease: true })
  expect(driver.downloadUpdate).not.toHaveBeenCalled()
  await updates.download()
  await updates.install(false)
  expect(driver.quitAndInstall).toHaveBeenCalledWith({ isSilent: true, isForceRunAfter: false })
})

test('leaving the preview channel cancels a ready install even when exit installation is on', async () => {
  const { driver, updates, info } = setup()
  info.version = '1.0.0-beta.1'
  info.files[0].url = 'WorkPack-1.0.0-beta.1-Setup.exe'
  updates.savePreferences({ ...defaults, allowPrerelease: true, installOnQuit: true })
  const checking = updates.check()
  expect(() => updates.savePreferences(defaults)).toThrow()
  await checking
  expect(updates.state.phase).toBe('ready')
  updates.savePreferences({ ...defaults, installOnQuit: true })
  expect(updates.state.phase).toBe('idle')
  await updates.install(false)
  await updates.install(true)
  expect(driver.quitAndInstall).not.toHaveBeenCalled()
})

test('a missing signature, wrong installer or unexpected preview never starts a download', async () => {
  const { driver, updates, info } = setup()
  driver.checkForUpdates.mockRejectedValueOnce({ code: 'ERR_UPDATER_MANIFEST_NOT_SIGNED' })
  await updates.check()
  expect(updates.state.message).toContain('签名')
  info.files[0].url = 'Other.exe'
  await updates.check()
  expect(updates.state.phase).toBe('error')
  info.version = '1.0.0-beta.1'
  info.files[0].url = 'WorkPack-1.0.0-beta.1-Setup.exe'
  await updates.check()
  expect(updates.state.phase).toBe('error')
  expect(driver.downloadUpdate).not.toHaveBeenCalled()
})
