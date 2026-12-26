import fs from 'node:fs'

// Keep the persisted fingerprint format compatible with existing recovery journals.
export function fingerprintOf(stat: fs.BigIntStats) {
  return stat.isFile() ? `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}` : null
}

export function fileFingerprint(file: string): string | null {
  try { return fingerprintOf(fs.statSync(file, { bigint: true })) }
  catch { return null }
}
