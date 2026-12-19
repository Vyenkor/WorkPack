import path from 'node:path'
import { maxFileName, safeFileName } from './service'

function shorten(value: string, limit: number) {
  const safe = value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim()
  let text = ''
  for (const character of safe) {
    if (text.length + character.length > limit) break
    text += character
  }
  return text.replace(/[. ]+$/, '') || '_'
}

/** A suggested name shared by single and batch exports. Leave room for collision numbers. */
export function outputExportName(project: string, event: string, original: string, version: number) {
  const { name, ext } = path.parse(original)
  const prefix = `WP_${shorten(project, 55)}_${shorten(event, 55)}_`
  const suffix = `_V${version}${ext}`
  const room = maxFileName - prefix.length - suffix.length - 8
  if (room < 1) throw new Error('文件扩展名过长，无法生成导出文件名。')
  return safeFileName(`${prefix}${shorten(name, room)}${suffix}`)
}
