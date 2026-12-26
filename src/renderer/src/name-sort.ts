export type NameDirection = 'ascending' | 'descending'

const names = new Intl.Collator('zh-CN-u-co-pinyin', { numeric: true, sensitivity: 'base' })

export function compareNames(a: string, b: string, direction: NameDirection = 'ascending') {
  return direction === 'ascending' ? names.compare(a, b) : names.compare(b, a)
}
