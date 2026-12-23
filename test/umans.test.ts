import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fetchQuota,
  normalizeUsagePayload,
  normalizeWalletPayload,
  toTimestamp,
  UMANS_USAGE_URL,
  UMANS_WALLET_URL
} from '../src/umans.ts'
import type { FetchLike, FetchResponseLike } from '../src/umans.ts'

/** The `/v1/usage` shape returned live for a pay-per-token key, mid-window. */
const usagePayload = {
  user_id: 'omitted',
  plan: { slug: 'service_account', display_name: 'Service Account' },
  limits: {
    requests: { limit: 500, hard_cap: 1000, burst_pct: 1.0, window_seconds: 18000, description: '500 requests per 5 hours' },
    concurrency: { limit: 4, hard_cap: 8, burst_pct: 1.0, description: '4 concurrent sessions' }
  },
  window: { started_at: '2030-01-01T00:00:00+00:00', resets_at: '2030-01-01T05:00:00+00:00', remaining_minutes: 9 },
  usage: {
    requests_in_window: 838,
    weighted_in_window: 207.0,
    remaining_requests: 0,
    weighted_remaining_requests: 293.0,
    concurrent_sessions: 0,
    tokens_in: 3557477,
    tokens_out: 723550,
    priority: { low: false, boxed_until: null, reason: null },
    service_mode: { current: 'interactive', resets_at: null },
    priority_budget: []
  },
  billing: { mode: 'pay_by_token' }
}

/** The wallet summary shape returned live (identifiers omitted). */
const walletPayload = {
  wallet: { owner: 'omitted' },
  key: { kind: 'service_account' },
  scope: 'mine',
  balance: { balanceCents: 2000, funded: true, asOf: '2030-01-01T00:00:00Z' },
  spend: { last24hCents: 125, last7dCents: 950, last30dCents: 4210 },
  usage30d: { requests: 0, tokensIn: 0, tokensOut: 0, tokensCachedRead: 0 },
  breakdown: []
}

function stubResponse(body: unknown, status = 200, retryAfter: string | null = null): FetchResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? retryAfter : null) },
    json: async () => body
  }
}

/** Routes the two Umans URLs; an Error is thrown instead of answering. */
function stubFetch(usage: FetchResponseLike | Error, wallet: FetchResponseLike | Error = stubResponse(walletPayload)): FetchLike {
  return async (url) => {
    const answer = url === UMANS_WALLET_URL ? wallet : usage
    if (answer instanceof Error) throw answer
    return answer
  }
}

const NOW = 1_700_000_000_000

test('normalize usage: weighted requests count against the soft cap; raw against the burst ceiling', () => {
  const usage = normalizeUsagePayload(usagePayload)
  assert.equal(usage.planName, 'Service Account')
  assert.deepEqual(usage.requests, {
    used: 207,
    limit: 500,
    rawUsed: 838,
    hardCap: 1000,
    windowSeconds: 18000,
    oldestExpiresAt: Date.parse('2030-01-01T05:00:00+00:00')
  })
  assert.equal(usage.throttle, null)
})

test('normalize usage: an empty window (window: null) has no expiry time', () => {
  const usage = normalizeUsagePayload({ ...usagePayload, window: null })
  assert.equal(usage.requests?.oldestExpiresAt, null)
})

test('normalize usage: responses without weighted counters fall back to raw requests', () => {
  const usage = normalizeUsagePayload({
    limits: { requests: { limit: 200, hard_cap: 400 } },
    usage: { requests_in_window: 48, remaining_requests: 152 }
  })
  assert.equal(usage.requests?.used, 48)
  assert.equal(usage.requests?.rawUsed, 48)
  assert.equal(usage.planName, null)
})

test('normalize usage: an unlimited burst ceiling is null', () => {
  const usage = normalizeUsagePayload({ limits: { requests: { limit: 200, hard_cap: null } }, usage: { weighted_in_window: 1 } })
  assert.equal(usage.requests?.hardCap, null)
})

test('normalize usage: low-interactivity mode wins over low priority', () => {
  const usage = normalizeUsagePayload({
    ...usagePayload,
    usage: {
      ...usagePayload.usage,
      priority: { low: true, boxed_until: '2030-01-01T01:00:00Z' },
      service_mode: { current: 'low_interactivity', resets_at: '2030-01-02T00:00:00Z' }
    }
  })
  assert.deepEqual(usage.throttle, { kind: 'low_interactivity', until: Date.parse('2030-01-02T00:00:00Z') })
})

test('normalize usage: low priority after rate limiting', () => {
  const usage = normalizeUsagePayload({
    ...usagePayload,
    usage: { ...usagePayload.usage, priority: { low: true, boxed_until: null } }
  })
  assert.deepEqual(usage.throttle, { kind: 'low_priority', until: null })
})

test('normalize usage: an unusable payload yields nothing', () => {
  for (const payload of [null, [], 'usage', {}, { limits: 'none', usage: [] }]) {
    assert.deepEqual(normalizeUsagePayload(payload), { planName: null, requests: null, throttle: null })
  }
})

test('normalize wallet: cents become dollars', () => {
  assert.deepEqual(normalizeWalletPayload(walletPayload), {
    balanceUsd: 20,
    spend: { last24hUsd: 1.25, last7dUsd: 9.5, last30dUsd: 42.1 }
  })
})

test('normalize wallet: keys without a balance still report their spend', () => {
  const { balance: _balance, ...withoutBalance } = walletPayload
  assert.deepEqual(normalizeWalletPayload(withoutBalance), {
    balanceUsd: null,
    spend: { last24hUsd: 1.25, last7dUsd: 9.5, last30dUsd: 42.1 }
  })
  assert.deepEqual(normalizeWalletPayload(null), { balanceUsd: null, spend: null })
})

test('toTimestamp: epoch seconds, ms, numeric and ISO strings', () => {
  assert.equal(toTimestamp(1_893_456_000), 1_893_456_000_000)
  assert.equal(toTimestamp(1_893_456_000_000), 1_893_456_000_000)
  assert.equal(toTimestamp('1893456000'), 1_893_456_000_000)
  assert.equal(toTimestamp('2030-01-01T00:00:00Z'), Date.parse('2030-01-01T00:00:00Z'))
  assert.equal(toTimestamp(''), null)
  assert.equal(toTimestamp('not a date'), null)
  assert.equal(toTimestamp(undefined), null)
  assert.equal(toTimestamp(Number.POSITIVE_INFINITY), null)
})

test('fetchQuota: success combines the request window and the wallet', async () => {
  const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(stubResponse(usagePayload)), now: () => NOW })
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.error, null)
  assert.equal(snapshot.fetchedAt, NOW)
  assert.equal(snapshot.requests?.used, 207)
  assert.equal(snapshot.balanceUsd, 20)
  assert.equal(snapshot.spend?.last24hUsd, 1.25)
})

test('fetchQuota: sends the bearer token to both endpoints', async () => {
  const seen: Array<{ url: string; authorization: string | undefined }> = []
  const fetchImpl: FetchLike = async (url, init) => {
    seen.push({ url, authorization: init?.headers?.Authorization })
    return url === UMANS_WALLET_URL ? stubResponse(walletPayload) : stubResponse(usagePayload)
  }
  await fetchQuota('um_secret', { fetchImpl })
  assert.deepEqual(seen.map((call) => call.url).sort(), [
    'https://api.code.umans.ai/v1/usage',
    'https://app.umans.ai/api/v1/wallet/summary'
  ])
  assert.ok(seen.every((call) => call.authorization === 'Bearer um_secret'))
  assert.equal(UMANS_USAGE_URL, 'https://api.code.umans.ai/v1/usage')
})

test('fetchQuota: a missing or failing wallet leaves the balance empty', async () => {
  for (const wallet of [stubResponse({ error: 'wallet_not_found' }, 404), new Error('socket hang up'), stubResponse(null)]) {
    const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(stubResponse(usagePayload), wallet), now: () => NOW })
    assert.equal(snapshot.ok, true)
    assert.equal(snapshot.balanceUsd, null)
    assert.equal(snapshot.requests?.used, 207)
  }
})

test('fetchQuota: a wallet alone is enough when the usage payload is empty', async () => {
  const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(stubResponse({})), now: () => NOW })
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.requests, null)
  assert.equal(snapshot.balanceUsd, 20)
})

test('fetchQuota: no usage data and no wallet is an error', async () => {
  const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(stubResponse({}), stubResponse({}, 404)), now: () => NOW })
  assert.equal(snapshot.ok, false)
  assert.equal(snapshot.error, 'No usage data in response')
})

test('fetchQuota: 401 names the API key as the problem', async () => {
  const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(stubResponse({}, 401)), now: () => NOW })
  assert.equal(snapshot.ok, false)
  assert.equal(snapshot.error, 'API key rejected — replace it in Settings')
  assert.equal(snapshot.balanceUsd, null) // a failed usage call discards the wallet too
})

test('fetchQuota: other statuses surface the code', async () => {
  const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(stubResponse({}, 502)), now: () => NOW })
  assert.equal(snapshot.error, 'API error: 502')
})

test('fetchQuota: 429 carries Retry-After as retryAfterMs', async () => {
  const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(stubResponse({}, 429, '30')), now: () => NOW })
  assert.equal(snapshot.error, 'API error: 429')
  assert.equal(snapshot.retryAfterMs, 30_000)
})

test('fetchQuota: Retry-After as an HTTP date', async () => {
  const soon = new Date(Date.now() + 60_000).toUTCString()
  const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(stubResponse({}, 429, soon)), now: () => NOW })
  assert.ok((snapshot.retryAfterMs ?? 0) > 0)
})

test('fetchQuota: negative, garbage or absent Retry-After is ignored', async () => {
  for (const header of ['-5', 'soon-ish', null]) {
    const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(stubResponse({}, 429, header)), now: () => NOW })
    assert.equal(snapshot.retryAfterMs, null)
  }
})

test('fetchQuota: timeout', async () => {
  const failure = Object.assign(new Error('terminated'), { name: 'TimeoutError' })
  const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(failure), now: () => NOW })
  assert.equal(snapshot.error, 'Request timed out')
})

test('fetchQuota: invalid JSON', async () => {
  const failure = Object.assign(new Error('Unexpected token'), { name: 'SyntaxError' })
  const snapshot = await fetchQuota('um_key', { fetchImpl: stubFetch(failure), now: () => NOW })
  assert.equal(snapshot.error, 'Invalid response from provider')
})

test('fetchQuota: network errors keep their message, blank ones say "Request failed"', async () => {
  const named = await fetchQuota('um_key', { fetchImpl: stubFetch(new Error('getaddrinfo ENOTFOUND')), now: () => NOW })
  assert.equal(named.error, 'getaddrinfo ENOTFOUND')
  const blank = await fetchQuota('um_key', { fetchImpl: stubFetch(new Error('')), now: () => NOW })
  assert.equal(blank.error, 'Request failed')
})

test('fetchQuota: errors never contain the key', async () => {
  const snapshot = await fetchQuota('um_secret_value', { fetchImpl: stubFetch(stubResponse({}, 401)), now: () => NOW })
  assert.ok(!JSON.stringify(snapshot).includes('um_secret_value'))
})
