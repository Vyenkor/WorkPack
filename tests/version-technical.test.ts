import { expect, it } from 'vitest'
import { versionTechnicalFields } from '../src/renderer/src/version-technical'

it('shows recorded identifiers and distinguishes missing or invalid legacy values', () => {
  const commit = 'a'.repeat(40), digest = 'b'.repeat(64)
  expect(versionTechnicalFields({ fileName: '保存.docx', originalName: '原稿.docx', gitCommit: commit, sha256: digest }))
    .toMatchObject({ name: '原稿.docx', storedName: '保存.docx', commit, digest })
  expect(versionTechnicalFields({ fileName: '旧稿.docx', sha256: '' }))
    .toMatchObject({ name: '旧稿.docx', storedName: '', commit: '', commitStatus: '无 Git 提交记录', digest: '', digestStatus: '未记录摘要' })
  expect(versionTechnicalFields({ fileName: '旧稿.docx', gitCommit: 'abc', sha256: 'bad' }))
    .toMatchObject({ commit: '', commitStatus: '记录待核对', digest: '', digestStatus: '记录待核对' })
  expect(versionTechnicalFields({ fileName: '稿.docx', gitCommit: 'c'.repeat(64), sha256: digest }).commit).toHaveLength(64)
})
