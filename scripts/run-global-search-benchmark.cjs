// Run with Node 26. Pass a Git revision to measure the original search implementation.
const { execFileSync, spawnSync } = require('node:child_process')
const { mkdirSync } = require('node:fs')
const { build } = require('esbuild')

async function runGlobalSearchBenchmark() {
  const revision = process.argv[2]
  if (revision && !/^[0-9a-f]{7,40}$/i.test(revision)) throw new Error('Git revision must contain 7 to 40 hexadecimal characters.')
  const original = revision ? execFileSync('git', ['show', `${revision}:src/shared/global-search.ts`], { encoding: 'utf8' }) : null
  mkdirSync('.workpack-test', { recursive: true })
  await build({
    entryPoints: ['scripts/global-search-benchmark.ts'], bundle: true, platform: 'node', format: 'cjs',
    outfile: '.workpack-test/global-search-benchmark.cjs',
    plugins: original ? [{
      name: 'baseline-search',
      setup(builder) {
        builder.onResolve({ filter: /src\/shared\/global-search$/ }, () => ({ path: 'baseline', namespace: 'baseline' }))
        builder.onLoad({ filter: /.*/, namespace: 'baseline' }, () => ({
          contents: original.includes('export function createGlobalSearchIndex(') ? original :
            original + '\nexport function createGlobalSearchIndex(projects, outputs) { return query => globalSearchResults(projects, query, outputs) }',
          loader: 'ts'
        }))
      }
    }] : []
  })
  const result = spawnSync(process.execPath, ['.workpack-test/global-search-benchmark.cjs'], { stdio: 'inherit' })
  process.exitCode = result.status ?? 1
}
runGlobalSearchBenchmark().catch(error => { console.error(error); process.exitCode = 1 })
