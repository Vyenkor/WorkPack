import fs from 'node:fs/promises'
import path from 'node:path'

type SpaceReader = (location: string) => Promise<bigint | undefined>

/** Query the filesystem containing the destination, including destinations not yet created. */
export const availableOutputSpace: SpaceReader = async location => {
  let current = path.resolve(location)
  for (;;) {
    try {
      const stat = await fs.statfs(current, { bigint: true })
      return stat.bsize * stat.bavail
    } catch (error) {
      const parent = path.dirname(current)
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === current) return undefined
      current = parent
    }
  }
}

function spaceText(bytes: bigint) {
  const mib = 1024n * 1024n
  return bytes >= mib ? `${bytes} B（约 ${(Number(bytes) / Number(mib)).toFixed(2)} MiB）` : `${bytes} B`
}

class OutputSpaceError extends Error {}

function diskFull(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as NodeJS.ErrnoException
  return ['ENOSPC', 'EDQUOT', 'SQLITE_FULL'].includes(e.code ?? '') ||
    /ENOSPC|EDQUOT|SQLITE_FULL|no space left on device|disk quota exceeded|not enough space on the disk|there is not enough space|database or disk is full/i.test(e.message ?? '') ||
    (e.cause !== error && Boolean(e.cause) && diskFull(e.cause))
}

function spaceMessage(location: string, available: bigint | undefined, required?: bigint) {
  const free = available === undefined ? '可用容量无法读取' : `可用容量 ${spaceText(available)}`
  const needed = required === undefined
    ? '请清理此位置的磁盘空间或增加配额后重试。'
    : `本次写入至少需要 ${spaceText(required)}${available !== undefined && required > available
      ? `，还需释放至少 ${spaceText(required - available)}` : '，请检查剩余空间及磁盘配额'}。`
  return `存储空间不足或磁盘配额已满。写入位置为 ${location}。${free}。${needed}`
}

/** Only known, uncompressed file copies are checked in advance. Git growth is checked on write. */
export async function checkOutputSpace(location: string, required: bigint, read: SpaceReader = availableOutputSpace) {
  const available = await read(location).catch(() => undefined)
  if (available !== undefined && available < required) {
    throw new OutputSpaceError(spaceMessage(location, available, required))
  }
}

export async function outputWriteFailure(error: unknown, location: string, required?: bigint | { source: string }, read: SpaceReader = availableOutputSpace): Promise<never> {
  if (error instanceof OutputSpaceError || !diskFull(error)) throw error
  // Only inspect a staged export after a real capacity error. Successful
  // exports, name collisions and permission errors need no extra disk reads.
  const bytes = typeof required === 'object'
    ? await fs.stat(required.source, { bigint: true }).then(stat => stat.size, () => undefined)
    : required
  const current = await read(location).catch(() => undefined)
  throw new OutputSpaceError(spaceMessage(location, current, bytes), { cause: error })
}

export async function withOutputSpace<T>(
  location: string, required: bigint | undefined, action: () => T | Promise<T>, read: SpaceReader = availableOutputSpace
): Promise<T> {
  if (required !== undefined) await checkOutputSpace(location, required, read)
  try { return await action() }
  catch (error) { return outputWriteFailure(error, location, required, read) }
}

/** Cleanup after a save must not turn a committed version into a failed save. */
export function reportOutputCleanupFailure(location: string, error: unknown) {
  console.warn(`产出临时文件清理失败，请检查：${location}`, error)
}
