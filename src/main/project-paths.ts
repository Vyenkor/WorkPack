import fs from 'node:fs'
import path from 'node:path'

function leavesRoot(rel: string) {
  return rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)
}
export function descendant(root: string, relative: string, area: string) {
  const target = path.resolve(root, relative)
  const rel = path.relative(root, target)
  if (path.isAbsolute(relative) || !rel || leavesRoot(rel)) throw new Error(`文件路径超出${area}目录`)
  return target
}
export function inside(root: string, relative: string, area = '项目'): string {
  const target = descendant(root, relative, area)
  // Walk down from the root so trailing separators cannot send us past it.
  let check = root
  for (const part of path.relative(root, target).split(path.sep)) {
    check = path.join(check, part)
    const stat = fs.lstatSync(check, { throwIfNoEntry: false })
    if (!stat) break
    if (stat.isSymbolicLink()) throw new Error(`${area}内包含符号链接，请使用普通文件夹`)
  }
  return target
}
export function isSameOrInside(child: string, parent: string) {
  return !leavesRoot(path.relative(parent, child))
}
export function sameEntry(a: string, b: string) {
  try {
    const left = fs.statSync(a, { bigint: true }), right = fs.statSync(b, { bigint: true })
    return left.dev === right.dev && left.ino === right.ino
  } catch { return false }
}
export function folderPresent(file: string) { try { return fs.statSync(file).isDirectory() } catch { return false } }
export function directoryIdentity(file: string) {
  try {
    const stat = fs.lstatSync(file, { bigint: true })
    return stat.isDirectory() && stat.ino ? `${stat.dev}:${stat.ino}:${stat.birthtimeNs}` : null
  } catch { return null }
}
export function projectMarkerId(marker: string, maxSize = Infinity): unknown {
  try {
    const stat = fs.lstatSync(marker)
    if (stat.isFile() && stat.size <= maxSize) return JSON.parse(fs.readFileSync(marker, 'utf8'))?.id
  } catch { /* Missing, unreadable or invalid marker. */ }
}
export function matchesProjectMarker(folder: string, projectId: string) {
  return projectMarkerId(inside(folder, '.workpack-project.json')) === projectId
}
