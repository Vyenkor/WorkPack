import fs from 'node:fs'
import path from 'node:path'

// A sync client can move a temporary directory and put another one at its old path.
// The contents change throughout the job, so compare directory identity, not timestamps of writes.
export function createWorkspaceStage(parent: string, kind: 'backup' | 'restore') {
  const root = fs.mkdtempSync(path.join(parent, `.workpack-${kind}-`))
  const created = fs.lstatSync(root, { bigint: true })
  const inputs = path.join(root, '.restore-data')
  let inputDirectory: fs.BigIntStats | undefined

  function check(directory: string, expected?: fs.BigIntStats) {
    const current = fs.lstatSync(directory, { bigint: true, throwIfNoEntry: false })
    if (!expected && !current) return
    if (!current?.isDirectory() || !expected?.ino || current.dev !== expected.dev ||
      current.ino !== expected.ino || current.birthtimeNs !== expected.birthtimeNs) {
      throw new Error(`临时目录已变化，请检查存储位置。\n${directory}`)
    }
  }

  function verify() {
    check(root, created)
    if (kind === 'restore') check(inputs, inputDirectory)
  }

  return {
    root, verify,
    createInputs() {
      verify()
      fs.mkdirSync(inputs)
      inputDirectory = fs.lstatSync(inputs, { bigint: true })
      return inputs
    },
    async removeInputs() {
      verify()
      await fs.promises.rm(inputs, { recursive: true, maxRetries: 3 })
      inputDirectory = undefined
    },
    async rollback(error: unknown, verifyContents?: () => void): Promise<never> {
      try {
        verify()
        verifyContents?.()
        await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 3 })
      } catch (cleanupError) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new AggregateError([error, cleanupError], `${reason}；临时目录未能安全清理，请检查。\n${root}`, { cause: cleanupError })
      }
      throw error
    }
  }
}
