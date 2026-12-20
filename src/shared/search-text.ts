export function normalizeSearchText(text: string) {
  return text.normalize('NFKC').toLowerCase()
}

export function searchTerms(query: string) {
  return normalizeSearchText(query).trim().split(/\s+/u).filter(Boolean)
}
