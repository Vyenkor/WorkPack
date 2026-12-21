import { readFileSync } from 'node:fs'
import { data, Evaluator, Lexer, Parser } from '@actions/expressions'
import { expect, test } from 'vitest'
import { parse } from 'yaml'

const workflow = parse(readFileSync('.github/workflows/vibe-review.yml', 'utf8'))
const { tokens } = new Lexer(workflow.jobs.review.if).lex()
const condition = new Parser(tokens, ['github'], []).parse()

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
