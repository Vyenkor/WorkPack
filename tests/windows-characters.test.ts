import { expect, it } from 'vitest'
import { hasInvalidWindowsCharacter, replaceInvalidWindowsCharacters } from '../src/main/windows-characters'
import { outputExportName } from '../src/main/output-export-name'
import { safeFileName } from '../src/main/service'

it('rejects forbidden file characters on input and substitutes one underscore in export components', () => {
  for (const character of [...Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)), ...'<>:"/\\|?*']) {
    const text = '甲' + character + '乙'
    expect(hasInvalidWindowsCharacter(text)).toBe(true)
    expect(replaceInvalidWindowsCharacters(text)).toBe('甲_乙')
    expect(() => safeFileName(text + '.docx')).toThrow('特殊字符')
    expect(outputExportName(text, text, '原件.docx', 2)).toBe('WP_甲_乙_甲_乙_原件_V2.docx')
  }
})

it('keeps Unicode, internal spaces, DEL and C1 characters under the existing filename rules', () => {
  const text = '😀 甲：乙\u007f\u0085e\u0301'
  expect(hasInvalidWindowsCharacter(text)).toBe(false)
  expect(replaceInvalidWindowsCharacters(text)).toBe(text)
  expect(safeFileName(text + '.docx')).toBe(text + '.docx')
  expect(outputExportName(text, '交付', '原件.docx', 2)).toBe('WP_' + text + '_交付_原件_V2.docx')
})
