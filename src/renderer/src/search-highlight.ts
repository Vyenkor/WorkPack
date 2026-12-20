import { normalizeSearchText } from '../../shared/search-text'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function highlightSearchText(text: string, terms: readonly string[]) {
  const folded = normalizeSearchText(text)
  const hits = new Uint8Array(folded.length)
  for (const term of terms) {
    if (!term) continue
    for (let i = folded.indexOf(term); i !== -1; i = folded.indexOf(term, i + 1)) {
      hits.fill(1, i, i + term.length)
    }
  }
  if (!hits.includes(1)) return [{ text, matched: false }]

  // NFKC can expand a ligature or combine several characters. Keep each original grapheme intact.
  const parts: { text: string; matched: boolean }[] = []
  let offset = 0
  for (const { segment } of graphemes.segment(text)) {
    const end = offset + normalizeSearchText(segment).length
    const matched = hits.subarray(offset, end).includes(1)
    const last = parts.at(-1)
    if (last?.matched === matched) last.text += segment
    else parts.push({ text: segment, matched })
    offset = end
  }
  return parts
}
