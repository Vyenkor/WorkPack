import fs from 'node:fs'
import path from 'node:path'

export function isEditorLockFileName(entryName: string): boolean {
  return /^(?:~\$|\.~|\.~lock\.)/i.test(entryName)
}

export function extraDraftFiles(directory: string, trackedName: string): string[] {
  const found: string[] = []
  const walk = (currentDir: string, prefix: string) => {
    let entries: string[]
    try { entries = fs.readdirSync(currentDir) } catch { return }
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry)
      let stat: fs.Stats
      try { stat = fs.lstatSync(fullPath) } catch { continue }
      if (stat.isSymbolicLink()) continue
      const relative = prefix ? `${prefix}/${entry}` : entry
      if (stat.isDirectory()) {
        walk(fullPath, relative)
      } else if (
        stat.isFile() &&
        relative !== trackedName &&
        !isEditorLockFileName(entry) &&
        !/\.tmp$/i.test(entry)
      ) {
        found.push(relative)
      }
    }
  }
  walk(directory, '')
  return found.sort((a, b) => a.localeCompare(b, 'zh-CN'))
}
