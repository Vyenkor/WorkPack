import fs from 'node:fs'
import path from 'node:path'
import { inside } from './service'
import { isEditorLockFileName } from './draft-files'
import type { RetainedCopy } from '../shared/model'

const sessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function excluded(name: string) {
  return name.startsWith('.') || isEditorLockFileName(name) || /(?:\.tmp|\.temp|\.lock)$/i.test(name)
}

export async function listRetainedCopies(root: string, activeIds: ReadonlySet<string>): Promise<RetainedCopy[]> {
  const editing = inside(root, path.join('.workpack', 'editing'))
  const found: RetainedCopy[] = []
  async function walk(directory: string, prefix: string) {
    const children = await fs.promises.readdir(directory, { withFileTypes: true })
    for (const child of children) {
      if (excluded(child.name) || child.isSymbolicLink()) continue
      if (!prefix && (!child.isDirectory() || !sessionId.test(child.name) || activeIds.has(child.name.toLowerCase()))) continue
      const relative = prefix ? prefix + '/' + child.name : child.name
      const full = path.join(directory, child.name)
      try {
        const stat = await fs.promises.lstat(full)
        if (stat.isDirectory()) await walk(full, relative)
        else if (stat.isFile() && prefix) found.push({ relative, name: child.name, bytes: stat.size, modifiedAt: stat.mtimeMs })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
  }
  try { await walk(editing, '') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new Error('无法读取保留稿件目录，请检查项目文件夹。', { cause: error })
  }
  return found.sort((a, b) => b.modifiedAt - a.modifiedAt || a.relative.localeCompare(b.relative, 'zh-CN'))
}

export function retainedCopyFolder(root: string, activeIds: ReadonlySet<string>, relative: string) {
  const parts = relative.split('/')
  if (parts.length < 2 || !sessionId.test(parts[0]) || activeIds.has(parts[0].toLowerCase()) ||
      parts.some(part => !part || part === '.' || part === '..' || part.includes('\\') || part.includes(':') || excluded(part))) {
    throw new Error('稿件位置无效。')
  }
  const editing = inside(root, path.join('.workpack', 'editing'))
  const file = inside(editing, parts.join(path.sep))
  let stat: fs.Stats
  try { stat = fs.lstatSync(file) } catch { throw new Error('找不到保留稿件，请刷新列表。') }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('稿件位置无效。')
  return path.dirname(file)
}
