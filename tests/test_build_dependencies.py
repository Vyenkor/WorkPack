"""Exercise packaging APIs affected by builder dependency upgrades."""
from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]


class BuildDependenciesTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node.js is needed for builder integration")
    def test_patched_build_dependencies_can_extract_headers(self):
        result = subprocess.run(["node", "-e", r"""
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { createRequire } = require('node:module')
const os = require('node:os')
const path = require('node:path')
const fromBuilder = createRequire(require.resolve('app-builder-lib'))
const fromRebuild = createRequire(require.resolve('@electron/rebuild'))
const fromGyp = createRequire(fromRebuild.resolve('node-gyp'))
const semver = fromBuilder('semver')
const tar = fromGyp('tar')
const gyp = fromRebuild('node-gyp')()
assert.ok(semver.gte(gyp.version, '13.2.0'))
assert.ok(semver.gte(fromBuilder('semver/package.json').version, '7.8.6'))
assert.ok(semver.gte(fromGyp('tar/package.json').version, '8.1.9'))

// Use the same streaming extraction options as node-gyp's header download.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-headers-'))
;(async () => {
  try {
    fs.mkdirSync(path.join(root, 'headers'))
    fs.writeFileSync(path.join(root, 'headers', 'node.h'), 'header')
    fs.writeFileSync(path.join(root, 'headers', 'extra.txt'), 'ignored')
    const input = tar.create({ cwd: root, gzip: true }, ['headers/node.h', 'headers/extra.txt'])
    await tar.extract({ input, cwd: root, strip: 1, filter: file => file.endsWith('.h') })
    assert.equal(fs.readFileSync(path.join(root, 'node.h'), 'utf8'), 'header')
    assert.equal(fs.existsSync(path.join(root, 'extra.txt')), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})().catch(error => { console.error(error); process.exitCode = 1 })
"""], cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    @unittest.skipUnless(shutil.which("node"), "Node.js is needed for builder integration")
    def test_packaging_filters_and_asar_keep_their_compatible_glob_apis(self):
        result = subprocess.run(["node", "-e", r"""
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workpack-builder-'))
;(async () => {
  try {
    const [{ FileMatcher }, { minimatch }, asar] = await Promise.all([
      import('app-builder-lib/internal'),
      import('minimatch'),
      import('@electron/asar')
    ])
    assert.equal(minimatch('目录/模板.txt', '*.txt', { matchBase: true }), true)
    assert.equal(minimatch('目录/模板.exe', '*.txt', { matchBase: true }), false)
    const patterns = require('./package.json').build.fileOptions.files
    const matcher = new FileMatcher(root, root, value => value, patterns)
    const filter = matcher.createFilter()
    const file = { isDirectory: () => false }
    assert.equal(filter(path.join(root, 'out/renderer/index.html'), file), true)
    assert.equal(filter(path.join(root, 'package.json'), file), true)
    assert.equal(filter(path.join(root, 'Agent/Codex/UI改版交接说明.md'), file), false)
    assert.equal(filter(path.join(root, 'demo/index.html'), file), false)
    assert.equal(filter(path.join(root, 'node_modules/better-sqlite3/src/better_sqlite3.cpp'), file), false)
    const source = path.join(root, 'input')
    fs.mkdirSync(source)
    fs.writeFileSync(path.join(source, '中文.txt'), 'file content')
    const archive = path.join(root, 'test.asar')
    await asar.createPackage(source, archive)
    assert.equal(asar.extractFile(archive, '中文.txt').toString(), 'file content')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})().catch(error => { console.error(error); process.exitCode = 1 })
"""], cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
