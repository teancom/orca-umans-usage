import test from 'node:test'
import assert from 'node:assert/strict'
import { initialPaint, paintFor, refreshButtonPaint, unconfiguredPaint } from '../src/display.ts'
import type { PluginSettings, RequestWindow, Snapshot } from '../src/protocol.ts'

const HOUR_MS = 3_600_000

function makeSettings(overrides: Partial<PluginSettings> = {}): PluginSettings {
  return {
    apiKey: 'um_key',
    refreshMinutes: 5,
    display: 'both',
    openCodeUrl: '',
    openCodePassword: '',
    ...overrides
  }
}

function requests(overrides: Partial<RequestWindow> = {}): RequestWindow {
  return {
    used: 207,
    limit: 500,
    rawUsed: 300,
    hardCap: 1000,
    windowSeconds: 18000,
    oldestExpiresAt: Date.now() + 2 * HOUR_MS,
    ...overrides
  }
}

/** A mid-window pay-per-token account: 41% of the soft cap used, $18.20 in the wallet. */
function okSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    ok: true,
    configured: true,
    error: null,
    fetchedAt: Date.now(),
    retryAfterMs: null,
    planName: 'Service Account',
    requests: requests(),
    throttle: null,
    balanceUsd: 18.2,
    spend: { last24hUsd: 1.25, last7dUsd: 9.5, last30dUsd: 42.1 },
    ...overrides
  }
}

function errorSnapshot(error: string): Snapshot {
  return {
    ...okSnapshot(),
    ok: false,
    error,
    planName: null,
    requests: null,
    balanceUsd: null,
    spend: null
  }
}

test('unconfigured paint asks for the API key and mentions the OpenCode fallback', () => {
  const paint = unconfiguredPaint()
  assert.equal(paint.text, 'Umans · set key')
  assert.equal(paint.tone, 'neutral')
  assert.match(paint.tooltip, /Settings → Plugins → Umans Usage/)
  assert.match(paint.tooltip, /OpenCode/)
  assert.equal(initialPaint(false).text, 'Umans · set key')
  assert.equal(initialPaint(true).text, 'Umans …')
})

test('normal paint: request percent and balance, tooltip with every detail', () => {
  const paint = paintFor(makeSettings(), okSnapshot(), null)
  assert.equal(paint.text, 'Umans 41% · $18.20')
  assert.equal(paint.tone, 'neutral')
  assert.equal(
    paint.tooltip,
    [
      'Umans · Service Account',
      'Requests (5h): 207 of 500 · oldest expire in 2h',
      'Balance: $18.20',
      'Spent: $1.25 today · $9.50 7d · $42.10 30d',
      'Updated just now'
    ].join('\n')
  )
})

test('normal paint: display modes', () => {
  assert.equal(paintFor(makeSettings({ display: 'requests' }), okSnapshot(), null).text, 'Umans 41%')
  assert.equal(paintFor(makeSettings({ display: 'balance' }), okSnapshot(), null).text, 'Umans $18.20')
})

test('normal paint: keys without a wallet show only the request window', () => {
  const paint = paintFor(makeSettings(), okSnapshot({ balanceUsd: null, spend: null }), null)
  assert.equal(paint.text, 'Umans 41%')
  assert.ok(!paint.tooltip.includes('Balance'))
  assert.ok(!paint.tooltip.includes('Spent'))
})

test('normal paint: an empty window has no expiry and reads 0%', () => {
  const paint = paintFor(makeSettings(), okSnapshot({ requests: requests({ used: 0, rawUsed: 0, oldestExpiresAt: null }) }), null)
  assert.equal(paint.text, 'Umans 0% · $18.20')
  assert.match(paint.tooltip, /^Requests \(5h\): 0 of 500$/m)
})

test('paint tones: warning at 75, danger at 90 of the soft cap', () => {
  const toneAt = (used: number): string => paintFor(makeSettings(), okSnapshot({ requests: requests({ used }) }), null).tone
  assert.equal(toneAt(374), 'neutral')
  assert.equal(toneAt(375), 'warning')
  assert.equal(toneAt(449), 'warning')
  assert.equal(toneAt(450), 'danger')
})

test('paint: raw requests past the soft cap show a burst line but do not change the text', () => {
  const paint = paintFor(makeSettings(), okSnapshot({ requests: requests({ used: 207, rawUsed: 838 }) }), null)
  assert.equal(paint.text, 'Umans 41% · $18.20')
  assert.equal(paint.tone, 'neutral')
  assert.match(paint.tooltip, /^Burst: 838 of 1000 raw requests$/m)
})

test('paint: reaching the burst ceiling shows the limited state', () => {
  const paint = paintFor(makeSettings(), okSnapshot({ requests: requests({ rawUsed: 1000 }) }), null)
  assert.equal(paint.text, 'Umans · limited')
  assert.equal(paint.tone, 'danger')
})

test('paint: an empty wallet shows the no-credit state', () => {
  const paint = paintFor(makeSettings(), okSnapshot({ balanceUsd: 0 }), null)
  assert.equal(paint.text, 'Umans · no credit')
  assert.equal(paint.tone, 'danger')
  assert.match(paint.tooltip, /^Balance: \$0$/m)
})

test('paint: being throttled raises the tone and says until when', () => {
  const lowInteractivity = paintFor(
    makeSettings(),
    okSnapshot({ throttle: { kind: 'low_interactivity', until: Date.now() + 3 * HOUR_MS } }),
    null
  )
  assert.equal(lowInteractivity.tone, 'warning')
  assert.match(lowInteractivity.tooltip, /^Low-interactivity mode · ends in 3h$/m)

  const lowPriority = paintFor(makeSettings(), okSnapshot({ throttle: { kind: 'low_priority', until: null } }), null)
  assert.equal(lowPriority.tone, 'warning')
  assert.match(lowPriority.tooltip, /^Low priority$/m)

  const busyAndThrottled = paintFor(
    makeSettings(),
    okSnapshot({ requests: requests({ used: 480 }), throttle: { kind: 'low_priority', until: null } }),
    null
  )
  assert.equal(busyAndThrottled.tone, 'danger')
})

test('paint: tooltip labels a key borrowed from OpenCode', () => {
  assert.match(paintFor(makeSettings(), okSnapshot(), null, 'opencode').tooltip, /^Umans · Service Account · key from OpenCode\n/)
  assert.match(paintFor(makeSettings(), okSnapshot({ planName: null }), null, 'opencode').tooltip, /^Umans · key from OpenCode\n/)
  assert.match(paintFor(makeSettings(), okSnapshot({ planName: null }), null, 'setting').tooltip, /^Umans\n/)
})

test('paint: windows other than five hours are labelled by their length', () => {
  const paint = paintFor(makeSettings(), okSnapshot({ requests: requests({ windowSeconds: 3600, oldestExpiresAt: null }) }), null)
  assert.match(paint.tooltip, /^Requests \(1h\): 207 of 500$/m)
})

test('paint: unknown limits fall back to what is known', () => {
  const usedOnly = paintFor(makeSettings(), okSnapshot({ requests: requests({ limit: null, oldestExpiresAt: null }) }), null)
  assert.equal(usedOnly.text, 'Umans $18.20')
  assert.match(usedOnly.tooltip, /^Requests \(5h\): 207$/m)

  const nothing = paintFor(makeSettings(), okSnapshot({ requests: null, balanceUsd: null, spend: null }), null)
  assert.equal(nothing.text, 'Umans')
})

test('paint: no API key wins over everything', () => {
  assert.equal(paintFor(makeSettings({ apiKey: '' }), okSnapshot(), okSnapshot()).text, 'Umans · set key')
})

test('paint: error with a cached snapshot keeps the last good text', () => {
  const paint = paintFor(makeSettings(), errorSnapshot('API error: 500'), okSnapshot())
  assert.equal(paint.text, 'Umans 41% · $18.20')
  assert.match(paint.tooltip, /⚠ API error: 500 · updated just now$/)
})

test('paint: error without a cached snapshot shows offline', () => {
  const paint = paintFor(makeSettings(), errorSnapshot('Request timed out'), null)
  assert.equal(paint.text, 'Umans · offline')
  assert.equal(paint.tone, 'warning')
  assert.equal(paint.tooltip, 'Request timed out\nClick to retry.')
  assert.equal(paintFor(makeSettings(), errorSnapshot(''), null).tooltip, 'Request failed\nClick to retry.')
  assert.match(paintFor(makeSettings(), errorSnapshot(''), okSnapshot()).tooltip, /⚠ Request failed · updated just now$/)
})

test('paint: the tooltip never exceeds Orca\'s 256-character limit', () => {
  const crowded = okSnapshot({
    planName: 'A very long plan name that keeps going and going for the sake of this test',
    requests: requests({ rawUsed: 999 }),
    throttle: { kind: 'low_interactivity', until: Date.now() + 3 * HOUR_MS }
  })
  const paint = paintFor(makeSettings(), errorSnapshot('Request timed out after a long and winding explanation'), crowded, 'opencode')
  assert.ok(paint.tooltip.length <= 256)
  assert.ok(paint.tooltip.endsWith('…'))
})

test('refreshButtonPaint: highlights while refreshing and resets when idle', () => {
  assert.deepEqual(refreshButtonPaint(false), { tone: 'neutral', tooltip: 'Refresh Umans usage' })
  assert.deepEqual(refreshButtonPaint(true), { tone: 'accent', tooltip: 'Refreshing Umans usage…' })
})
