import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { request as httpRequest, createServer, type ClientRequest, type IncomingMessage, type RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, onTestFinished, test, vi } from 'vitest'
import { NodeHttpExecutor } from 'builder-util'
import { configureRequestOptions, configureRequestUrl, isLoopbackHostname, type DownloadOptions } from 'builder-util-runtime'
import { NsisUpdater } from 'electron-updater'
import { build } from '../package.json'
import { SoftwareUpdates } from '../src/main/software-update'
import type { UpdateState } from '../src/shared/software-update'

const originalPublicKey = build.updateManifest.publicKey

class LoopbackNodeHttpExecutor extends NodeHttpExecutor {
  override createRequest(options: RequestOptions, callback: (response: IncomingMessage) => void): ClientRequest {
    const hostname = options.hostname ?? options.host
    if (typeof hostname !== 'string' || !isLoopbackHostname(hostname)) throw new Error('The updater smoke transport only allows loopback requests')
    if (options.protocol === 'http:') return httpRequest(options, callback)
    if (options.protocol === 'https:') return httpsRequest(options, callback)
    throw new Error('The updater smoke transport only allows HTTP(S) loopback requests')
  }

  async download(url: URL, destination: string, options: DownloadOptions): Promise<string> {
    return await options.cancellationToken.createPromise((resolve, reject, onCancel) => {
      const requestOptions: RequestOptions & { ownHeaders?: DownloadOptions['ownHeaders']; redirect: 'manual' } = {
        headers: options.headers ?? undefined,
        ownHeaders: options.ownHeaders,
        redirect: 'manual'
      }
      configureRequestUrl(url, requestOptions)
      configureRequestOptions(requestOptions)
      this.doDownload(requestOptions, {
        destination,
        options,
        onCancel,
        callback: error => error == null ? resolve(destination) : reject(error),
        responseHandler: null
      }, 0)
    })
  }
}

async function signedFeed(options: { tamperManifest?: boolean; servedInstaller?: Buffer } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-update-smoke-'))
  onTestFinished(() => {
    build.updateManifest.publicKey = originalPublicKey
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
  })
  const installerName = 'WorkPack-0.7.7-Setup.exe'
  const installerPath = path.join(directory, installerName)
  const installer = Buffer.from('local test installer bytes; never executed')
  const servedInstaller = options.servedInstaller ?? installer
  if (servedInstaller.byteLength !== installer.byteLength) throw new Error('The smoke test installer mutation must keep the declared size')
  fs.writeFileSync(installerPath, installer)

  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const publicKeyText = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const privateKeyPath = path.join(directory, 'test-update-signing-key.pem')
  fs.writeFileSync(privateKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  build.updateManifest.publicKey = publicKeyText

  const sha512 = createHash('sha512').update(installer).digest('base64')
  const manifestPath = path.join(directory, 'latest.yml')
  fs.writeFileSync(manifestPath, [
    'version: 0.7.7',
    'files:',
    `  - url: ${installerName}`,
    `    sha512: ${sha512}`,
    `    size: ${installer.byteLength}`,
    'releaseDate: "2026-12-26T00:00:00.000Z"',
    ''
  ].join('\n'))
  const signingConfig = path.join(directory, 'signing-config.json')
  fs.writeFileSync(signingConfig, JSON.stringify({
    win: { updateManifest: { publicKey: publicKeyText, signingKeyFile: privateKeyPath } }
  }))
  const builderCli = path.resolve('node_modules/electron-builder/cli.js')
  const sign = (verify = false) => execFileSync('node', [builderCli, 'sign-update-manifest', '--config', signingConfig,
    ...(verify ? ['--verify'] : []), manifestPath], { cwd: process.cwd(), stdio: 'pipe' })
  sign()
  sign(true)

  let manifest = fs.readFileSync(manifestPath)
  if (options.tamperManifest) {
    const unsignedText = manifest.toString('utf8').replace(/^version: 0\.7\.7$/m, 'version: 0.7.8')
    if (unsignedText === manifest.toString('utf8')) throw new Error('Could not tamper with the signed fixture manifest')
    manifest = Buffer.from(unsignedText)
  }
  const requested: string[] = []
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    requested.push(pathname)
    if (pathname === '/latest.yml' || pathname === '/latest-linux.yml') {
      response.writeHead(200, { 'content-type': 'text/yaml', 'content-length': manifest.byteLength })
      response.end(manifest)
    } else if (pathname === '/' + installerName) {
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': installer.byteLength })
      response.end(servedInstaller)
    } else {
      response.writeHead(404)
      response.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Loopback update server did not get a TCP port')
  const feedUrl = `http://127.0.0.1:${address.port}/`
  const appUpdateConfigPath = path.join(directory, 'app-update.yml')
  fs.writeFileSync(appUpdateConfigPath, `provider: generic\nurl: ${feedUrl}\nupdaterCacheDirName: workpack-updater\nverifyUpdateCodeSignature: false\n`)
  const app = {
    version: '0.7.6', name: 'WorkPack', isPackaged: true, appUpdateConfigPath,
    userDataPath: path.join(directory, 'user-data'), baseCachePath: path.join(directory, 'cache'),
    whenReady: async () => undefined, relaunch: () => undefined, quit: () => undefined,
    onQuit: () => undefined
  } satisfies NonNullable<ConstructorParameters<typeof NsisUpdater>[1]>
  const driver = new NsisUpdater(null, app)
  // Supplying an AppAdapter leaves electron-updater's default Electron transport unset. This adapter
  // invokes the same builder-util-runtime doDownload pipeline, including DigestTransform, and only allows loopback.
  Object.defineProperty(driver, 'httpExecutor', { configurable: true, writable: true, value: new LoopbackNodeHttpExecutor() })
  driver.setFeedURL({ provider: 'generic', url: feedUrl })
  vi.spyOn(driver, 'quitAndInstall').mockImplementation(() => undefined)
  let downloadedFile: string | undefined
  const actualDownload = driver.downloadUpdate.bind(driver)
  vi.spyOn(driver, 'downloadUpdate').mockImplementation(async () => {
    const result = await actualDownload()
    downloadedFile = result.updateFile
    return result
  })
  const states: UpdateState[] = []
  const updates = new SoftwareUpdates('0.7.6', directory, driver, state => states.push(state))
  return {
    driver,
    updates,
    states,
    requested,
    get downloadedFile() { return downloadedFile }
  }
}

describe('offline updater smoke', () => {
  test('a signed and unchanged update reaches the install handoff without running an installer', async () => {
    const { updates, driver } = await signedFeed()
    await updates.check()
    expect(updates.state.phase).toBe('ready')
    expect(driver.quitAndInstall).not.toHaveBeenCalled()
    await updates.install(true)
    expect(driver.quitAndInstall).toHaveBeenCalledExactlyOnceWith({ isSilent: true, isForceRunAfter: true })
  }, 30000)

  test('real NsisUpdater and SoftwareUpdates recheck the downloaded file before installation', async () => {
    const fixture = await signedFeed()
    await fixture.updates.check()
    expect(fixture.updates.state).toMatchObject({ phase: 'ready', progress: 100, nextVersion: '0.7.7' })
    expect(fixture.states.some(state => state.progress === 100)).toBe(true)
    expect(fixture.requested).toContain('/WorkPack-0.7.7-Setup.exe')
    expect(fixture.requested.every(url => url.startsWith('/'))).toBe(true)
    expect(fixture.downloadedFile).toBeTruthy()
    expect(fs.readFileSync(fixture.downloadedFile!)).toEqual(Buffer.from('local test installer bytes; never executed'))
    fs.appendFileSync(fixture.downloadedFile!, 'changed before install')
    await fixture.updates.install(true)
    expect(fixture.updates.state.message).toContain('安装包校验失败')
    expect(fixture.driver.quitAndInstall).not.toHaveBeenCalled()
  }, 30000)

  test('real updater rejects same-size installer tampering in the download digest pipeline', async () => {
    const tamperedInstaller = Buffer.from('local test installer bytes; NEVER executed')
    const fixture = await signedFeed({ servedInstaller: tamperedInstaller })
    await fixture.updates.check()
    expect(fixture.updates.state.phase).toBe('error')
    expect(fixture.updates.state.message).toContain('下载或校验更新失败')
    expect(fixture.requested).toContain('/WorkPack-0.7.7-Setup.exe')
    expect(fixture.updates.state.phase).not.toBe('ready')
    expect(fixture.driver.quitAndInstall).not.toHaveBeenCalled()
  }, 30000)

  test('real updater rejects a modified builder-signed manifest before requesting installer bytes', async () => {
    const fixture = await signedFeed({ tamperManifest: true })
    await fixture.updates.check()
    expect(fixture.updates.state.phase).toBe('error')
    expect(fixture.updates.state.message).toContain('签名校验失败')
    expect(fixture.requested).not.toContain('/WorkPack-0.7.7-Setup.exe')
  }, 30000)
})
