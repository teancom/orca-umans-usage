import type { RequestWindow, Snapshot, Spend, Throttle } from './protocol.ts'

/** Rate-limit counters for the rolling five-hour window. */
export const UMANS_USAGE_URL = 'https://api.code.umans.ai/v1/usage'
/** Wallet balance and spend; lives on the dashboard host and takes the same key. */
export const UMANS_WALLET_URL = 'https://app.umans.ai/api/v1/wallet/summary'

const DEFAULT_TIMEOUT_MS = 15_000

/** Minimal shape of `fetch`'s response, so tests can stub it. The real Response satisfies it. */
export type FetchResponseLike = {
  ok: boolean
  status: number
  headers?: { get(name: string): string | null }
  json: () => Promise<unknown>
}

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<FetchResponseLike>

export type FetchDeps = {
  fetchImpl?: FetchLike
  timeoutMs?: number
  now?: () => number
}

export type NormalizedUsage = {
  planName: string | null
  requests: RequestWindow | null
  throttle: Throttle | null
}

export type NormalizedWallet = {
  balanceUsd: number | null
  spend: Spend | null
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function toNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/** Accepts epoch seconds, epoch ms, or an ISO string; returns epoch ms. */
export function toTimestamp(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    return value < 1e12 ? value * 1000 : value
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return null
    if (/^\d+(\.\d+)?$/.test(trimmed)) return toTimestamp(Number(trimmed))
    const parsed = Date.parse(trimmed)
    return Number.isNaN(parsed) ? null : parsed
  }
  return null
}

function centsToUsd(value: unknown): number | null {
  const cents = toNumber(value)
  return cents === null ? null : cents / 100
}

/**
 * Pure normalizer for `GET /v1/usage`. Never throws.
 *
 * Requests are weighted by model (light models count as a fraction), and the
 * soft cap (`limits.requests.limit`) applies to the weighted count, so
 * `usage.weighted_in_window` is the number that matters. The raw count can run
 * past the soft cap while weighted headroom remains; only the burst ceiling
 * (`hard_cap`) applies to it. Older responses without weighted counters fall
 * back to the raw count.
 *
 * The window rolls: each request stops counting five hours after it was made.
 * `window.resets_at` is when the oldest requests in the window age out; the
 * window object is null while no requests are counted.
 */
export function normalizeUsagePayload(payload: unknown): NormalizedUsage {
  const root = asObject(payload)
  const limits = asObject(asObject(root?.limits)?.requests)
  const usage = asObject(root?.usage)
  const window = asObject(root?.window)

  const rawUsed = toNumber(usage?.requests_in_window)
  const used = toNumber(usage?.weighted_in_window) ?? rawUsed
  const limit = toNumber(limits?.limit)
  const requests: RequestWindow | null =
    used === null && limit === null
      ? null
      : {
          used,
          limit,
          rawUsed,
          hardCap: toNumber(limits?.hard_cap),
          windowSeconds: toNumber(limits?.window_seconds),
          oldestExpiresAt: toTimestamp(window?.resets_at)
        }

  const serviceMode = asObject(usage?.service_mode)
  const priority = asObject(usage?.priority)
  let throttle: Throttle | null = null
  if (serviceMode?.current === 'low_interactivity') {
    throttle = { kind: 'low_interactivity', until: toTimestamp(serviceMode.resets_at) }
  } else if (priority?.low === true) {
    throttle = { kind: 'low_priority', until: toTimestamp(priority.boxed_until) }
  }

  return { planName: toNonEmptyString(asObject(root?.plan)?.display_name), requests, throttle }
}

/**
 * Pure normalizer for `GET /api/v1/wallet/summary`. Amounts arrive in cents.
 * Keys that cannot see the balance (org seat and service-account keys) get no
 * `balance` block; they still see their own spend. Never throws.
 */
export function normalizeWalletPayload(payload: unknown): NormalizedWallet {
  const root = asObject(payload)
  const spend = asObject(root?.spend)
  return {
    balanceUsd: centsToUsd(asObject(root?.balance)?.balanceCents),
    spend:
      spend === null
        ? null
        : {
            last24hUsd: centsToUsd(spend.last24hCents),
            last7dUsd: centsToUsd(spend.last7dCents),
            last30dUsd: centsToUsd(spend.last30dCents)
          }
  }
}

function parseRetryAfterMs(value: string | null): number | null {
  if (value === null || value.trim() === '') return null
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return seconds >= 0 ? Math.round(seconds * 1000) : null
  const date = Date.parse(value)
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now())
}

function requestInit(apiKey: string, signal: AbortSignal) {
  return {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', 'Accept-Encoding': 'identity' },
    signal
  }
}

/**
 * The wallet is optional: archived plan keys get a 404, and a wallet outage
 * should not hide the request window. Any failure simply means "no wallet".
 */
async function fetchWallet(fetchImpl: FetchLike, apiKey: string, signal: AbortSignal): Promise<NormalizedWallet> {
  try {
    const response = await fetchImpl(UMANS_WALLET_URL, requestInit(apiKey, signal))
    if (!response.ok) return { balanceUsd: null, spend: null }
    return normalizeWalletPayload(await response.json())
  } catch {
    return { balanceUsd: null, spend: null }
  }
}

/**
 * Fetches the request window and the wallet in parallel and normalizes both.
 * Never throws: every failure of the usage call becomes a Snapshot with
 * ok: false and a human-readable error (never containing the key).
 */
export async function fetchQuota(apiKey: string, deps: FetchDeps = {}): Promise<Snapshot> {
  const fetchImpl = (deps.fetchImpl ?? fetch) as FetchLike
  const now = deps.now ?? Date.now
  const timeoutSignal = AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const failed = (error: string, retryAfterMs: number | null = null): Snapshot => ({
    ok: false,
    configured: true,
    error,
    fetchedAt: now(),
    retryAfterMs,
    planName: null,
    requests: null,
    throttle: null,
    balanceUsd: null,
    spend: null
  })

  const walletPromise = fetchWallet(fetchImpl, apiKey, timeoutSignal)
  try {
    const response = await fetchImpl(UMANS_USAGE_URL, requestInit(apiKey, timeoutSignal))
    if (!response.ok) {
      await walletPromise
      return failed(
        response.status === 401 ? 'API key rejected — replace it in Settings' : `API error: ${response.status}`,
        parseRetryAfterMs(response.headers?.get('retry-after') ?? null)
      )
    }
    const usage = normalizeUsagePayload(await response.json())
    const wallet = await walletPromise
    if (usage.requests === null && wallet.balanceUsd === null) return failed('No usage data in response')
    return { ok: true, configured: true, error: null, fetchedAt: now(), retryAfterMs: null, ...usage, ...wallet }
  } catch (error) {
    await walletPromise
    const name = error instanceof Error ? error.name : ''
    const message = error instanceof Error ? error.message : 'Request failed'
    return failed(
      timeoutSignal.aborted || name === 'TimeoutError' || name === 'AbortError'
        ? 'Request timed out'
        : name === 'SyntaxError'
          ? 'Invalid response from provider'
          : message === '' ? 'Request failed' : message
    )
  }
}
