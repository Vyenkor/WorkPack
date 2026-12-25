import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { ESLint } from 'eslint'
import { expect, it } from 'vitest'

const yaml = createRequire(import.meta.url)('js-yaml')

it('Codeac 启用代码、重复和依赖检查，默认只报告问题', () => {
  const config = yaml.load(readFileSync('.codeac.yml', 'utf8'))
  expect(config.thresholds).toBeUndefined()
  expect(config.tools).toMatchObject({
    eslint: { enabled: true, version: Number(ESLint.version.split('.')[0]) },
    jscpd: { enabled: true },
    osvScanner: { enabled: true },
    tslint: { enabled: false }
  })
})

it('重复代码检测可容纳主进程服务源码，并跳过工作资料', () => {
  const config = JSON.parse(readFileSync('.jscpd.json', 'utf8'))
  const service = readFileSync('src/main/service.ts', 'utf8')
  expect(config.maxLines).toBeGreaterThanOrEqual(service.split('\n').length)
  const [, amount, unit] = /^(\d+)(kb|mb)$/.exec(config.maxSize) ?? []
  const maxBytes = Number(amount) * (unit === 'mb' ? 1_000_000 : 1_000)
  expect(maxBytes).toBeGreaterThanOrEqual(Buffer.byteLength(service))
  expect(config.ignore).toContain('**/Agent/**')
})

it('ESLint 检查 TypeScript、Vue 脚本和模板，忽略打包产物', async () => {
  const eslint = new ESLint()
  const script = 'const code: string = "1"; eval(code)'
  const [ts] = await eslint.lintText(script, { filePath: 'src/main/example.ts' })
  const [vue] = await eslint.lintText(
    `<script setup lang="ts">${script}</script>
     <template><div v-for="item in [1, 2]">{{ item }}</div></template>`,
    { filePath: 'src/renderer/src/ExamplePanel.vue' }
  )
  expect(ts.messages.map(m => m.ruleId)).toContain('no-eval')
  expect(vue.messages.map(m => m.ruleId)).toEqual(expect.arrayContaining(['no-eval', 'vue/require-v-for-key']))
  expect(await eslint.isPathIgnored('out/main/index.js')).toBe(true)
})
