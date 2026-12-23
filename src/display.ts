import { formatIn, formatMoney, formatNumber, formatPercent, formatRelative } from './format.ts'
import type { KeySource, PluginSettings, RefreshButtonPaint, RequestWindow, Snapshot, StatusBarPaint, Tone } from './protocol.ts'

/** Orca's limit for status bar tooltips. */
const MAX_TOOLTIP_LENGTH = 256

export function unconfiguredPaint(): StatusBarPaint {
  return {
    text: 'Umans · set key',
    tone: 'neutral',
    tooltip:
      'Add your Umans API key in Settings → Plugins → Umans Usage, or connect Umans in OpenCode so the key can be borrowed.'
  }
}

export function initialPaint(hasApiKey: boolean): StatusBarPaint {
  return hasApiKey
    ? { text: 'Umans …', tone: 'neutral', tooltip: 'Fetching Umans usage…' }
    : unconfiguredPaint()
}

export function refreshButtonPaint(refreshing: boolean): RefreshButtonPaint {
  return refreshing
    ? { tone: 'accent', tooltip: 'Refreshing Umans usage…' }
    : { tone: 'neutral', tooltip: 'Refresh Umans usage' }
}

/**
 * Picks what the status bar shows for the latest fetch attempt.
 * `lastGood` (the newest ok snapshot, from cache or this session) keeps the
 * bar useful while the API is failing. `keySource` only labels the tooltip.
 */
export function paintFor(
  settings: PluginSettings,
  snapshot: Snapshot,
  lastGood: Snapshot | null,
  keySource: KeySource = 'setting'
): StatusBarPaint {
  if (settings.apiKey === '') return unconfiguredPaint()
  if (snapshot.ok) return paintUsage(settings, snapshot, keySource)
  if (lastGood !== null && lastGood.ok) {
    const base = paintUsage(settings, lastGood, keySource)
    return {
      ...base,
      tooltip: limitTooltip(`${base.tooltip}\n⚠ ${snapshot.error || 'Request failed'} · updated ${formatRelative(lastGood.fetchedAt)}`)
    }
  }
  return {
    text: 'Umans · offline',
    tone: 'warning',
    tooltip: `${snapshot.error || 'Request failed'}\nClick to retry.`
  }
}

function paintUsage(settings: PluginSettings, snapshot: Snapshot, keySource: KeySource): StatusBarPaint {
  const tooltip = limitTooltip(`${tooltipFor(snapshot, keySource)}\nUpdated ${formatRelative(snapshot.fetchedAt)}`)
  if (snapshot.balanceUsd !== null && snapshot.balanceUsd <= 0) {
    return { text: 'Umans · no credit', tone: 'danger', tooltip }
  }
  if (burstExhausted(snapshot.requests)) {
    return { text: 'Umans · limited', tone: 'danger', tooltip }
  }
  const percent = usedPercent(snapshot.requests)
  return { text: statusText(settings, snapshot, percent), tone: toneFor(percent, snapshot), tooltip }
}

/** Effective requests against the soft cap, 0–100; null when either is unknown. */
function usedPercent(requests: RequestWindow | null): number | null {
  if (requests === null || requests.used === null || requests.limit === null || requests.limit <= 0) return null
  return Math.max(0, Math.min(100, (requests.used / requests.limit) * 100))
}

/** Raw requests have reached the burst ceiling: Umans now answers 429. */
function burstExhausted(requests: RequestWindow | null): boolean {
  return (
    requests !== null &&
    requests.rawUsed !== null &&
    requests.hardCap !== null &&
    requests.hardCap > 0 &&
    requests.rawUsed >= requests.hardCap
  )
}

function toneFor(percent: number | null, snapshot: Snapshot): Tone {
  if (percent !== null && percent >= 90) return 'danger'
  if (percent !== null && percent >= 75) return 'warning'
  // Being slowed down is worth noticing even with headroom left.
  if (snapshot.throttle !== null) return 'warning'
  return 'neutral'
}

function statusText(settings: PluginSettings, snapshot: Snapshot, percent: number | null): string {
  const parts: string[] = []
  if (settings.display !== 'balance' && percent !== null) parts.push(formatPercent(percent))
  if (settings.display !== 'requests' && snapshot.balanceUsd !== null) parts.push(`$${formatMoney(snapshot.balanceUsd)}`)
  return parts.length > 0 ? `Umans ${parts.join(' · ')}` : 'Umans'
}

function tooltipFor(snapshot: Snapshot, keySource: KeySource): string {
  const headingParts = ['Umans']
  if (snapshot.planName !== null) headingParts.push(snapshot.planName)
  if (keySource === 'opencode') headingParts.push('key from OpenCode')
  const lines = [headingParts.join(' · ')]

  const requests = snapshot.requests
  if (requests !== null) {
    lines.push(requestsLine(requests))
    // Raw requests only matter once they pass the soft cap and head for the burst ceiling.
    if (requests.rawUsed !== null && requests.hardCap !== null && requests.limit !== null && requests.rawUsed > requests.limit) {
      lines.push(`Burst: ${formatNumber(requests.rawUsed)} of ${formatNumber(requests.hardCap)} raw requests`)
    }
  }

  if (snapshot.balanceUsd !== null) lines.push(`Balance: $${formatMoney(snapshot.balanceUsd)}`)
  if (snapshot.spend !== null) {
    const spendParts: string[] = []
    if (snapshot.spend.last24hUsd !== null) spendParts.push(`$${formatMoney(snapshot.spend.last24hUsd)} today`)
    if (snapshot.spend.last7dUsd !== null) spendParts.push(`$${formatMoney(snapshot.spend.last7dUsd)} 7d`)
    if (snapshot.spend.last30dUsd !== null) spendParts.push(`$${formatMoney(snapshot.spend.last30dUsd)} 30d`)
    if (spendParts.length > 0) lines.push(`Spent: ${spendParts.join(' · ')}`)
  }

  if (snapshot.throttle !== null) {
    const label = snapshot.throttle.kind === 'low_interactivity' ? 'Low-interactivity mode' : 'Low priority'
    const until = formatIn(snapshot.throttle.until)
    lines.push(until !== null ? `${label} · ends ${until}` : label)
  }
  return lines.join('\n')
}

function requestsLine(requests: RequestWindow): string {
  const hours = requests.windowSeconds !== null ? Math.round(requests.windowSeconds / 3600) : 5
  const parts: string[] = []
  if (requests.used !== null && requests.limit !== null) {
    parts.push(`${formatNumber(requests.used)} of ${formatNumber(requests.limit)}`)
  } else if (requests.used !== null) {
    parts.push(formatNumber(requests.used))
  }
  // The window rolls: capacity comes back as the oldest requests age out.
  const freesUp = formatIn(requests.oldestExpiresAt)
  if (freesUp !== null) parts.push(`oldest expire ${freesUp}`)
  return `Requests (${hours}h): ${parts.join(' · ')}`
}

function limitTooltip(tooltip: string): string {
  return tooltip.length <= MAX_TOOLTIP_LENGTH ? tooltip : `${tooltip.slice(0, MAX_TOOLTIP_LENGTH - 1)}…`
}
