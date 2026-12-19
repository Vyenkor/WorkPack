import { safeFileName } from './service'

export const maxIndexBytes = 64 * 1024 * 1024

export function portablePath(value: string) {
  const parts = value.split('/')
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || /^\.git$/i.test(part) || /^(?:conin\$|conout\$|com[¹²³]|lpt[¹²³])(?:\.|$)/i.test(part)) {
      throw new Error(`备份中有不安全的文件路径，请核对文件名。\n${value}`)
    }
    safeFileName(part)
  }
  return parts
}

/** A backup must use the same names on both sides of a Windows restore. */
export function validateBackupPaths(paths: Iterable<string>) {
  const names = new Set<string>()
  for (const relative of paths) {
    portablePath(relative)
    const name = relative.normalize('NFC').toLowerCase()
    if (names.has(name)) throw new Error(`备份中有重名文件，请核对文件名。\n${relative}`)
    names.add(name)
  }
}
