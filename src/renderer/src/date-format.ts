import { localDateInput } from '../../shared/model'

export function formatDate(date: string, today?: string) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!parts) return date
  const year = parts[1] === today?.slice(0, 4) ? '' : `${Number(parts[1])}年`
  return `${year}${Number(parts[2])}月${Number(parts[3])}日`
}

export function formatTimestamp(timestamp?: string | number) {
  if (!timestamp) return '—'
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return '—'
  return `${localDateInput(date)} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
