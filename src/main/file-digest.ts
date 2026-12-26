import fs from 'node:fs'
import { createHash } from 'node:crypto'

// SQLite transactions and startup recovery must finish synchronously. Bound the
// read buffer even when the original and its replacement are both large files.
export function fileDigestSync(file: string): string {
  const hash = createHash('sha256')
  const fd = fs.openSync(file, 'r')
  try {
    const chunk = Buffer.allocUnsafe(Math.min(1 << 20, Math.max(4096, fs.fstatSync(fd).size)))
    let count: number
    while ((count = fs.readSync(fd, chunk)) > 0) hash.update(chunk.subarray(0, count))
    return hash.digest('hex')
  } finally { fs.closeSync(fd) }
}

export async function fileDigest(file: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20, signal })) hash.update(chunk as Buffer)
  return hash.digest('hex')
}
