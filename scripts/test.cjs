const { spawnSync } = require('node:child_process')
const electron = require('electron')
const findPython = require('./find-python.cjs')

const vitest = spawnSync(electron, ['node_modules/vitest/vitest.mjs', 'run', '--dir', 'tests', 'tests/service.test.ts', 'tests/dates.test.ts', 'tests/calendar.test.ts', 'tests/calendar-search.test.ts', 'tests/agenda.test.ts', 'tests/global-search.test.ts', 'tests/urgency.test.ts', 'tests/pending-filter.test.ts', 'tests/library.test.ts', 'tests/storage.test.ts', 'tests/issue-regressions.test.ts', 'tests/editor-detector.test.ts', 'tests/edit-session.test.ts'], {
  stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})
if (vitest.status !== 0) process.exit(vitest.status ?? 1)

const python = findPython()
if (!python) {
  console.error('未找到 Python 3.9 或更高版本，无法运行 tests/test_*.py。请安装 Python 3.9+ 后重试。')
  process.exit(1)
}
const [command, ...args] = python
const unittest = spawnSync(command, [...args, '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py'], { stdio: 'inherit' })
process.exit(unittest.status ?? 1)
