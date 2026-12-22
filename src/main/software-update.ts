import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { AppUpdater } from 'electron-updater'
import { z } from 'zod'
import { build } from '../../package.json'
import { defaultUpdatePreferences, type UpdateState } from '../shared/software-update'

const preferencesSchema = z.object({
  checkOnStartup: z.boolean(), autoDownload: z.boolean(), installOnQuit: z.boolean(), allowPrerelease: z.boolean()
}).strict()

type Driver = Pick<AppUpdater, 'allowPrerelease' | 'allowDowngrade' | 'autoDownload' | 'autoInstallEvent' |
  'crossOriginHeaders' | 'updateManifestPublicKey' | 'disableWebInstaller' | 'on' | 'checkForUpdates' |
  'downloadUpdate' | 'quitAndInstall'>

function readPreferences(file: string) {
  try { return preferencesSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8'))) }
  catch { return { ...defaultUpdatePreferences } }
}

function releaseText(notes: string | null | undefined) {
  // GitHub may supply HTML from its feed. Only plain text reaches the renderer.
  return notes?.slice(0, 16000).replace(/<\/?(?:li|p|br|h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000)
}

export class SoftwareUpdates {
  private readonly file: string
  private downloaded?: { file: string; sha512: string }
  private checksum?: string
  private current: UpdateState

  constructor(version: string, directory: string, private driver: Driver | null, private notify: (state: UpdateState) => void) {
    this.file = path.join(directory, 'software-update.json')
    this.current = { version, preferences: readPreferences(this.file), phase: driver ? 'idle' : 'disabled' }
    if (!driver) {
      this.current.message = '请在已安装的 Windows 版 WorkPack 中检查更新。'
      return
    }
    // Require the key pinned in the app even if the local provider configuration loses its key.
    driver.updateManifestPublicKey = build.updateManifest.publicKey
    driver.crossOriginHeaders = () => []
    driver.autoDownload = false
    driver.autoInstallEvent = 'manual'
    driver.disableWebInstaller = true
    driver.allowDowngrade = false
    driver.on('download-progress', ({ percent }) => {
      if (this.current.phase !== 'downloading' || !Number.isFinite(percent)) return
      const progress = Math.max(0, Math.min(100, Math.floor(percent)))
      if (progress !== this.current.progress) this.set({ ...this.current, progress })
    })
    // Check and download also reject their promises. Installation reports errors only by event.
    driver.on('error', () => {
      if (this.current.phase === 'installing') this.fail('无法启动安装程序，请重新检查更新。')
    })
  }

  get state() { return this.current }

  private set(state: UpdateState) {
    this.current = state
    this.notify(state)
  }

  private phase(phase: UpdateState['phase'], fields: Partial<UpdateState> = {}) {
    const { version, preferences } = this.current
    this.set({ version, preferences, phase, ...fields })
  }

  private fail(message: string) {
    this.downloaded = undefined
    this.checksum = undefined
    this.phase('error', { message })
  }

  savePreferences(value: unknown) {
    const preferences = preferencesSchema.parse(value)
    const changed = preferences.allowPrerelease !== this.current.preferences.allowPrerelease
    if (!this.driver || this.current.phase === 'installing' ||
        (changed && ['checking', 'downloading'].includes(this.current.phase))) {
      throw new Error('当前无法切换更新设置，请稍后重试。')
    }
    try {
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(preferences), { mode: 0o600 })
      fs.renameSync(this.file + '.tmp', this.file)
    } catch { throw new Error('无法保存软件更新设置，请检查磁盘空间和写入权限。') }
    if (changed) {
      // Switching back to stable must also cancel a pending preview install on exit.
      this.downloaded = undefined
      this.checksum = undefined
      this.phase('idle', { preferences })
    } else {
      this.set({ ...this.current, preferences })
      if (this.current.phase === 'available' && preferences.autoDownload) void this.download()
    }
  }

  async check(startup = false) {
    if (!this.driver || (startup && (!this.current.preferences.checkOnStartup || this.current.phase !== 'idle'))) return
    if (!['idle', 'current', 'available', 'error'].includes(this.current.phase)) return
    this.checksum = undefined
    this.phase('checking')
    this.driver.allowPrerelease = this.current.preferences.allowPrerelease
    try {
      const result = await this.driver.checkForUpdates()
      if (!result) return this.fail('无法检查更新，请稍后重试。')
      if (!result.isUpdateAvailable) return this.phase('current')
      // The driver authenticates the manifest before resolving checkForUpdates.
      const info = result.updateInfo
      const installer = info.files.find(file => file.url === 'WorkPack-' + info.version + '-Setup.exe')
      if (!installer?.sha512 || info.files.length !== 1 || (!this.current.preferences.allowPrerelease && info.version.includes('-'))) {
        return this.fail('更新清单与当前版本不兼容，已停止下载。')
      }
      this.checksum = installer.sha512
      this.phase('available', { nextVersion: info.version, notes: releaseText(typeof info.releaseNotes === 'string' ? info.releaseNotes : '') })
      if (this.current.preferences.autoDownload) await this.download()
    } catch (error) {
      const code = (error as { code?: string })?.code ?? ''
      this.fail(/SIGNATURE|PUBLIC_KEY|MANIFEST/.test(code)
        ? '更新清单签名校验失败，已停止更新。'
        : '暂时无法从 GitHub 获取更新，请检查网络后重试。')
    }
  }

  async download() {
    if (!this.driver || this.current.phase !== 'available' || !this.checksum) return
    this.set({ ...this.current, phase: 'downloading', progress: 0 })
    try {
      const { updateFile } = await this.driver.downloadUpdate()
      this.downloaded = { file: updateFile, sha512: this.checksum }
      this.set({ ...this.current, phase: 'ready', progress: 100 })
    } catch { this.fail('下载或校验更新失败，请检查网络和磁盘空间后重试。') }
  }

  async install(restart: boolean) {
    if (!this.driver || this.current.phase !== 'ready' || !this.downloaded) return
    if (!restart && !this.current.preferences.installOnQuit) return
    this.set({ ...this.current, phase: 'installing' })
    try {
      // The user can defer installation. Re-check the cached installer immediately before launching it.
      const hash = createHash('sha512')
      for await (const chunk of fs.createReadStream(this.downloaded.file)) hash.update(chunk)
      if (hash.digest('base64') !== this.downloaded.sha512) return this.fail('安装包校验失败，请重新下载更新。')
      this.driver.quitAndInstall({ isSilent: true, isForceRunAfter: restart })
    } catch { this.fail('无法读取或启动安装包，请重新检查更新。') }
  }
}
