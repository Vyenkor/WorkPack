import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import vue from 'eslint-plugin-vue'
import globals from 'globals'
import ts from 'typescript-eslint'
import vueParser from 'vue-eslint-parser'

export default defineConfig([
  globalIgnores([
    '**/Agent/**', '**/.workpack-test/**', '**/out/**', '**/release/**',
    '**/coverage/**', '**/test-results/**'
  ]),
  {
    files: ['**/*.{js,cjs,mjs,ts,mts,cts,tsx,vue}'],
    extends: [js.configs.recommended],
    rules: {
      complexity: ['warn', 20],
      'no-eval': 'error',
      'no-implied-eval': 'error'
    }
  },
  {
    files: ['*.mjs', 'scripts/**/*.{js,cjs,mjs}'],
    languageOptions: { globals: globals.node }
  },
  {
    files: ['demo/**/*.js', 'scripts/capture-readme.cjs'],
    languageOptions: { globals: globals.browser }
  },
  {
    files: ['**/*.{ts,mts,cts,tsx,vue}'],
    extends: [ts.configs.recommended]
  },
  {
    files: ['tests/**/*.spec.ts'],
    // Playwright uses destructured fixtures and loads the Electron executable via require.
    rules: {
      'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }],
      '@typescript-eslint/no-require-imports': ['error', { allow: ['^electron$'] }]
    }
  },
  {
    files: ['**/*.vue'],
    extends: [vue.configs['flat/essential']],
    languageOptions: {
      parser: vueParser,
      parserOptions: { parser: ts.parser },
      globals: globals.browser
    }
  }
])
