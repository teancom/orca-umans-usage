/** "18.20", "18" for whole dollars. */
export function formatMoney(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const rounded = Math.round(value * 100) / 100
  if (Object.is(rounded, -0)) return '0'
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2)
}

/** "100", "42.5" — up to two decimals, no forced padding. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return String(Math.round(value * 100) / 100)
}

/**
 * "42%", and one decimal below 1% so a nearly empty (or barely used) budget
 * never reads as a flat 0%: "0.4%".
 */
export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0%'
  if (value > 0 && value < 1) return `${Math.round(value * 10) / 10}%`
  return `${Math.round(value)}%`
}

/** "just now", "2m ago", "3h ago", "5d ago". */
export function formatRelative(timestamp: number, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000))
  if (seconds < 45) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

/** "in 45s", "in 11m", "in 3h", "in 2d"; null when the time is unknown or already past. */
export function formatIn(at: number | null, now: number = Date.now()): string | null {
  if (at === null) return null
  const seconds = Math.round((at - now) / 1000)
  if (seconds <= 0) return null
  if (seconds < 90) return `in ${seconds}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 90) return `in ${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 36) return `in ${hours}h`
  return `in ${Math.round(hours / 24)}d`
}
