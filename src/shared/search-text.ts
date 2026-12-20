export function normalizeSearchText(text: string) {
  return text.normalize('NFKC').toLowerCase()
}

export function searchTerms(query: string) {
  return normalizeSearchText(query).trim().split(/\s+/u).filter(Boolean)
}

/** Each term must occur in the same record, but may come from a different field. */
export function matchesSearchTerms(fields: readonly (string | null | undefined)[], terms: readonly string[]) {
  if (!terms.length) return true
  const text = normalizeSearchText(fields.join(' '))
  return terms.every(term => text.includes(term))
}
