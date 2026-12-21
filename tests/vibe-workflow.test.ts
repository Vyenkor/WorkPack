import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { data, Evaluator, Lexer, Parser } from '@actions/expressions'
import { expect, test } from 'vitest'
import { parse } from 'yaml'

const workflow = parse(readFileSync('.github/workflows/vibe-review.yml', 'utf8'))
const { tokens } = new Lexer(workflow.jobs.review.if).lex()
const condition = new Parser(tokens, ['github'], []).parse()

test('the reviewer installs hash-checked wheels before receiving the API key', () => {
  const steps = workflow.jobs.review.steps
  const ids = steps.map((step: { id?: string }) => step.id)
  const requirements = steps[ids.indexOf('requirements')]
  const install = steps[ids.indexOf('install')]
  const review = steps[ids.indexOf('review')]
  expect(steps.indexOf(requirements)).toBeLessThan(steps.indexOf(install))
  expect(steps.indexOf(install)).toBeLessThan(steps.indexOf(review))
  expect(requirements.run).toContain('test "$(git hash-object "$RUNNER_TEMP/vibe-requirements.txt")" = "$REQUIREMENTS_BLOB"')
  expect(install.if).toBe(review.if)
  expect(install.env).toBeUndefined()
  expect(install.run).toContain('--only-binary :all: --require-hashes')
  expect(install.run).toContain('--default-index https://pypi.org/simple')
  expect(install.run).toContain('--constraint "$RUNNER_TEMP/vibe-requirements.txt" mistral-vibe==3.2.7')
  expect(install.run).not.toMatch(/\s(?:-r|--requirement)(?:\s|=)/)
  expect(steps.filter((step: { env?: Record<string, string> }) => step.env?.MISTRAL_API_KEY)).toEqual([review])
})

test.each([
  ['pull_request_target', 'refs/heads/main', false, true],
  ['pull_request_target', 'refs/pull/123/merge', false, true],
  ['pull_request', 'refs/pull/123/merge', false, false],
  ['workflow_dispatch', 'refs/heads/main', false, true],
  ['workflow_dispatch', 'refs/heads/other', false, false],
  ['push', 'refs/heads/chore/vibe-pr-review', false, true],
  ['push', 'refs/heads/chore/vibe-pr-review', true, false],
  ['push', 'refs/heads/main', true, false],
  ['push', 'refs/heads/other', false, false]
] as const)('review job for %s on %s (deleted=%s)', (eventName, ref, deleted, expected) => {
  const github = { event_name: eventName, ref, event: { deleted } }
  const context = JSON.parse(JSON.stringify({ github }), data.reviver)
  const result = new Evaluator(condition, context).evaluate()
  expect(result).toEqual(new data.BooleanData(expected))
})

test.each([
  ['success', 'success'],
  ['success', 'failure'],
  ['success', 'skipped'],
  ['failure', 'skipped']
])('publish receives prepare=%s and review=%s from the actual workflow steps', (prepare, review) => {
  const phase = (name: string) => workflow.jobs.review.steps.find(
    (step: { run?: string }) => step.run?.trim().endsWith(`vibe_review.py" ${name}`)
  )
  const steps = { [phase('prepare').id]: { outcome: prepare }, [phase('review').id]: { outcome: review } }
  const context = JSON.parse(JSON.stringify({ steps }), data.reviver)
  const binding = (name: string) => {
    const expression = phase('publish').env[name].match(/^\$\{\{(.+)\}\}$/)[1].trim()
    const parsed = new Parser(new Lexer(expression).lex().tokens, ['steps'], []).parse()
    return new Evaluator(parsed, context).evaluate().coerceString()
  }
  expect(binding('PREPARE_OUTCOME')).toBe(prepare)
  expect(binding('REVIEW_OUTCOME')).toBe(review)
})

function runStep(id: string, env: Record<string, string>) {
  const step = workflow.jobs.review.steps.find((item: { id: string }) => item.id === id)
  expect(step.shell).toBe('bash')
  const bash = process.platform === 'win32'
    ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim(), '../../../bin/bash.exe')
    : 'bash'
  const mock = `
    gh() {
      case "$2" in
        */pulls/193) echo abc ;;
        */statuses/abc) echo status >&2; return 1 ;;
        */comments'?'*) echo 42 ;;
        */issues/comments/42) echo update >&2 ;;
        *) exit 12 ;;
      esac
    }
  `
  return spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail'], {
    input: mock + step.run, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'example/demo', ...env }
  })
}

test('invalid PR numbers fail before the script download', () => {
  expect(workflow.on.workflow_dispatch.inputs.pr_number.type).toBe('number')
  for (const number of ['0', '1.5', 'bad']) {
    const result = runStep('validate', { PR_NUMBER: number })
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('::error::')
  }
})

test('script download failure reports on the current PR and never writes to a newer revision', () => {
  const stale = runStep('report_failure', { PR_NUMBER: '193', PR_HEAD: 'old' })
  expect(stale.status).toBe(1)
  expect(stale.stdout).toContain('::error::')
  expect(stale.stderr).toBe('')
  const current = runStep('report_failure', { PR_NUMBER: '193', PR_HEAD: '' })
  expect(current.status).toBe(0)
  expect(current.stdout).toContain('::warning::')
  expect(current.stderr.trim().split(/\r?\n/)).toEqual(['status', 'update'])
})
