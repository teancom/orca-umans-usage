/** Colour of a status bar item, as accepted by `statusBar.update`. */
export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

/** What the status bar text shows. */
export type DisplayMode = 'both' | 'requests' | 'balance'

/**
 * The rolling five-hour request window from `/v1/usage`. Every field is
 * always present (null where unknown) so a snapshot survives JSON round-trips
 * through `storage` losslessly and is assignable to the host's `JsonValue`.
 */
export type RequestWindow = {
  /** Effective requests in the window: weighted by model (light models count as a fraction). */
  used: number | null
  /** Soft cap the effective requests count against. */
  limit: number | null
  /** Raw (unweighted) requests in the window. */
  rawUsed: number | null
  /** Burst ceiling for raw requests before Umans throttles; null when unlimited. */
  hardCap: number | null
  /** Length of the rolling window, normally 18000 (5 hours). */
  windowSeconds: number | null
  /** Epoch ms when the oldest requests in the window stop counting; null when the window is empty. */
  oldestExpiresAt: number | null
}

/** Umans slowing the account down, shown in the tooltip. */
export type Throttle = {
  /** 'low_interactivity': a heavy day, queued behind interactive traffic. 'low_priority': deprioritized after rate limiting. */
  kind: 'low_interactivity' | 'low_priority'
  /** Epoch ms when it ends; null when not reported. */
  until: number | null
}

/** Wallet spend over recent periods, in US dollars. */
export type Spend = {
  last24hUsd: number | null
  last7dUsd: number | null
  last30dUsd: number | null
}

/** The last answer from the Umans APIs, success or failure. */
export type Snapshot = {
  ok: boolean
  /** An API key is present (always true from fetchQuota; the worker checks the key itself). */
  configured: boolean
  /** Human-readable, safe to show; never contains the API key. */
  error: string | null
  /** Epoch ms of the fetch attempt. */
  fetchedAt: number
  /** From a 429 Retry-After header, in ms; null otherwise. */
  retryAfterMs: number | null
  /** Plan or tier name, e.g. "Service Account". */
  planName: string | null
  requests: RequestWindow | null
  throttle: Throttle | null
  /** Wallet balance; null when the key cannot see a wallet (archived plan keys, org keys). */
  balanceUsd: number | null
  spend: Spend | null
}

/** Plugin settings as declared in `contributes.settings`. */
export type PluginSettings = {
  apiKey: string
  refreshMinutes: number
  display: DisplayMode
  /** Optional running OpenCode server to borrow the Umans key from. */
  openCodeUrl: string
  openCodePassword: string
}

/** Where the API key the worker uses came from. */
export type KeySource = 'setting' | 'opencode'

/** What the worker paints into the status bar item. */
export type StatusBarPaint = {
  text: string
  tone: Tone
  tooltip: string
}

/** What the worker paints into the refresh icon status bar item. */
export type RefreshButtonPaint = {
  tone: Tone
  tooltip: string
}

/** Type guard for snapshots read back from `storage` (they went through JSON). */
export function isSnapshot(value: unknown): value is Snapshot {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.ok === 'boolean' &&
    typeof candidate.fetchedAt === 'number' &&
    'requests' in candidate &&
    'balanceUsd' in candidate
  )
}
