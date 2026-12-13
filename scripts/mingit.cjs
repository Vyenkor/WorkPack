const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const version = '2.56.1.2'
const asset = `MinGit-${version}-64-bit.zip`
const url = `https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/${asset}`
const expected = 'e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28'
const work = path.resolve('.workpack-test', 'm0-git')
const cache = path.join(work, 'cache')

function command(program, args, cwd = process.cwd()) {
  const result = spawnSync(program, args, { cwd, stdio: 'inherit', windowsHide: true, timeout: 300_000 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${program} failed with ${result.status}`)
}

async function sha256(filename) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk)
  return hash.digest('hex')
}

async function extractMinGit() {
  fs.mkdirSync(cache, { recursive: true })
  const archive = process.env.WORKPACK_MINGIT_ARCHIVE ? path.resolve(process.env.WORKPACK_MINGIT_ARCHIVE) : path.join(cache, asset)
  if (!fs.existsSync(archive) && !process.env.WORKPACK_MINGIT_ARCHIVE) {
    const partial = `${archive}.${process.pid}.download`
    try {
      command('curl.exe', ['--fail', '--location', '--retry', '2', '--silent', '--show-error', '--output', partial, url])
      if (await sha256(partial) !== expected) throw new Error('MinGit download SHA-256 mismatch')
      fs.renameSync(partial, archive)
    } finally { fs.rmSync(partial, { force: true }) }
  }
  if (await sha256(archive) !== expected) throw new Error(`MinGit archive SHA-256 mismatch: ${archive}`)
  const extracted = fs.mkdtempSync(path.join(cache, 'mingit-'))
  command('tar.exe', ['-xf', archive, '-C', extracted])
  if (!fs.existsSync(path.join(extracted, 'cmd', 'git.exe'))) throw new Error('MinGit executable is missing from the verified archive')
  return extracted
}

module.exports = { extractMinGit, sha256, command, version, url, expected }

async function ensureRuntime() {
  const target = path.resolve('.workpack-test', 'runtime', 'mingit')
  const stamp = JSON.stringify({ version, sha256: expected })
  function ready() {
    try {
      return fs.readFileSync(path.join(target, '.workpack-mingit.json'), 'utf8') === stamp &&
        fs.statSync(path.join(target, 'cmd', 'git.exe')).isFile()
    } catch { return false }
  }
  if (ready()) return
  const directory = await extractMinGit()
  try {
    fs.writeFileSync(path.join(directory, '.workpack-mingit.json'), stamp)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    // A concurrent dev, test or build may have finished while we extracted.
    if (fs.existsSync(target)) {
      if (ready()) return
      fs.rmSync(target, { recursive: true, force: true })
    }
    try {
      fs.renameSync(directory, target)
    } catch (error) { if (!ready()) throw error }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

if (require.main === module && process.platform === 'win32') {
  ensureRuntime().catch(error => { console.error(error); process.exitCode = 1 })
}
