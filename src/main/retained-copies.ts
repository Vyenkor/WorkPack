import fs from 'node:fs'
import path from 'node:path'
import { inside } from './service'
import { isEditorLockFileName } from './draft-files'

const sessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function excluded(name: string) {
  return name.startsWith('.') || isEditorLockFileName(name) || /(?:\.tmp|\.temp|\.lock)$/i.test(name)
}

export function listRetainedCopies(root: string, activeIds: ReadonlySet<string>) {
  const editing = inside(root, path.join('.workpack', 'editing'))
  let entries: fs.Dirent[]
  try { entries = fs.readdirSync(editing, { withFileTypes: true }) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new Error('无法读取保留稿件目录，请检查项目文件夹。')
  }
  const found: { relative: string; name: string }[] = []
  function walk(directory: string, prefix: string) {
    let children: fs.Dirent[]
    try { children = fs.readdirSync(directory, { withFileTypes: true }) }
    catch { throw new Error('无法读取保留稿件目录，请检查项目文件夹。') }
    for (const child of children) {
      if (excluded(child.name) || child.isSymbolicLink()) continue
      const relative = prefix + '/' + child.name
      const full = path.join(directory, child.name)
      let stat: fs.Stats
      try { stat = fs.lstatSync(full) }
      catch { throw new Error('无法读取保留稿件目录，请检查项目文件夹。') }
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) walk(full, relative)
      else if (stat.isFile()) found.push({ relative, name: child.name })
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory() && sessionId.test(entry.name) && !activeIds.has(entry.name.toLowerCase())) {
      walk(inside(editing, entry.name), entry.name)
    }
  }
  return found.sort((a, b) => a.relative.localeCompare(b.relative, 'zh-CN'))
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
