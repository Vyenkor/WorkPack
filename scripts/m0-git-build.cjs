const fs = require('node:fs')
const path = require('node:path')
const { build, Platform, Arch } = require('electron-builder')
const { listPackage } = require('@electron/asar')
const manifest = require('../package.json')

const { extractMinGit, sha256, command, version, url, expected } = require('./mingit.cjs')
const work = path.resolve('.workpack-test', 'm0-git')
const cache = path.join(work, 'cache')
const delivery = path.resolve('Agent/Codex/artifacts/M0_Git')
const entry = path.join(work, 'probe', 'main.cjs')

function stageApp(directory) {
  const { name, version, description, author, license, dependencies } = manifest
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({
    name, version, description, author, license, dependencies, main: 'main.cjs'
  }))
  fs.copyFileSync('package-lock.json', path.join(directory, 'package-lock.json'))
  fs.copyFileSync(entry, path.join(directory, 'main.cjs'))
  if (!process.env.npm_execpath) throw new Error('Run the installer build via npm run dist:m0-git')
  command(process.execPath, [process.env.npm_execpath, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], directory)
  const binary = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node'
  fs.mkdirSync(path.join(directory, path.dirname(binary)), { recursive: true })
  fs.copyFileSync(binary, path.join(directory, binary))
}

async function makeInstaller(directory, mingit, variant) {
  const output = path.join(work, variant)
  const name = `WorkPack-M0-Git-${manifest.version}-Setup.exe`
  const nsis = { ...manifest.build.nsis, createDesktopShortcut: false, createStartMenuShortcut: false, shortcutName: 'WorkPack M0 Git' }
  delete nsis.include
  await build({
    targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), publish: 'never',
    config: {
      ...manifest.build, appId: 'com.workpack.m0git', productName: 'WorkPack M0 Git',
      directories: { ...manifest.build.directories, app: directory, output },
      fileOptions: {
        ...manifest.build.fileOptions,
        files: ['main.cjs', 'package.json', '!node_modules/better-sqlite3/{deps,src}/**'],
        extraResources: mingit ? [{ from: mingit, to: 'mingit' }] : []
      },
      electronDist: path.resolve('node_modules/electron/dist'), npmRebuild: false,
      nsis, artifactName: name
    }
  })
  const archive = path.join(output, 'win-unpacked', 'resources', 'app.asar')
  const entries = listPackage(archive).map(file => file.replace(/^[/\\]/, '').split(/[/\\]/)[0])
  if (!entries.includes('main.cjs') || entries.some(file => !['main.cjs', 'package.json', 'node_modules'].includes(file))) {
    throw new Error('Unexpected files in the probe archive')
  }
  return path.join(output, name)
}

async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Use Windows x64 to build the M0 installer')
  const mingit = await extractMinGit()
  const directory = fs.mkdtempSync(path.join(cache, 'app-'))
  try {
    const { build: vite } = await import('vite')
    await vite({ configFile: false, build: { ssr: path.resolve('experiments/m0-git/main.ts'), outDir: path.dirname(entry),
      target: 'node22', rollupOptions: { external: ['electron', 'better-sqlite3'], output: { format: 'cjs', entryFileNames: 'main.cjs' } } } })
    stageApp(directory)
    const installer = await makeInstaller(directory, mingit, 'with-mingit')
    const baseline = await makeInstaller(directory, null, 'without-mingit')
    const installerBytes = fs.statSync(installer).size, baselineBytes = fs.statSync(baseline).size
    if (baselineBytes >= installerBytes) throw new Error('MinGit installer footprint measurement is invalid')
    fs.mkdirSync(delivery, { recursive: true })
    const target = path.join(delivery, path.basename(installer))
    fs.copyFileSync(installer, target)
    const evidence = { mingit: { version, url, archiveSha256: expected }, installer: path.basename(target),
      installerSha256: await sha256(target), installerBytes, baselineBytes, addedInstallerBytes: installerBytes - baselineBytes,
      electron: require('electron/package.json').version }
    fs.writeFileSync(path.join(delivery, 'build.json'), JSON.stringify(evidence, null, 2) + '\n')
    console.log(evidence)
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
    fs.rmSync(mingit, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
