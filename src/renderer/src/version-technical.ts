import type { OutputVersion } from '../../shared/model'

export type VersionTechnical = Pick<OutputVersion, 'fileName' | 'originalName' | 'gitCommit' | 'sha256'>

export function versionTechnicalFields(version: VersionTechnical) {
  const commit = version.gitCommit?.trim() ?? ''
  const digest = version.sha256?.trim() ?? ''
  const validCommit = /^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(commit)
  const validDigest = /^[a-f\d]{64}$/i.test(digest)
  return {
    name: version.originalName || version.fileName || '未记录',
    storedName: version.fileName && version.originalName && version.fileName !== version.originalName ? version.fileName : '',
    commit: validCommit ? commit : '',
    commitStatus: commit ? '记录待核对' : '无 Git 提交记录',
    digest: validDigest ? digest : '',
    digestStatus: digest ? '记录待核对' : '未记录摘要'
  }
}
