import path from 'node:path'
import { maxFileName, safeFileName } from './service'
import { replaceInvalidWindowsCharacters } from './windows-characters'

function shorten(value: string, limit: number, measure: (text: string) => number) {
  const safe = replaceInvalidWindowsCharacters(value).trim()
  let text = '', size = 0
  for (const character of safe) {
    size += measure(character)
    if (size > limit) break
    text += character
  }
  return text.replace(/[. ]+$/, '') || '_'
}

/** A suggested name shared by single and batch exports. Leave room for collision numbers. */
export const exportNameLimit = maxFileName - 8
export function outputExportName(project: string, event: string, original: string, version: number, limitBy: 'utf16' | 'utf8' = 'utf16') {
  const measure = (text: string) => limitBy === 'utf8' ? Buffer.byteLength(text) : text.length
  const { name, ext } = path.parse(original)
  const prefix = `WP_${shorten(project, 55, measure)}_${shorten(event, 55, measure)}_`
  const suffix = `_V${version}${ext}`
  const room = exportNameLimit - measure(prefix) - measure(suffix)
  if (room < 1) throw new Error('文件扩展名过长，无法生成导出文件名。')
  return safeFileName(`${prefix}${shorten(name, room, measure)}${suffix}`)
}
