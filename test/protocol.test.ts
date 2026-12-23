import test from 'node:test'
import assert from 'node:assert/strict'
import { isSnapshot } from '../src/protocol.ts'
import { asDisplayMode, clamp, normalizeRawSettings } from '../src/settings.ts'

const validSnapshot = {
  ok: true,
  configured: true,
  error: null,
  fetchedAt: 1_700_000_000_000,
  retryAfterMs: null,
  planName: 'Service Account',
  requests: { used: 1, limit: 100, rawUsed: 1, hardCap: 200, windowSeconds: 18000, oldestExpiresAt: null },
  throttle: null,
  balanceUsd: 20,
  spend: null
}

test('isSnapshot: accepts round-tripped snapshot JSON', () => {
  assert.equal(isSnapshot(validSnapshot), true)
  assert.equal(isSnapshot(JSON.parse(JSON.stringify(validSnapshot))), true)
  assert.equal(isSnapshot({ ...validSnapshot, extra: 'ignored' }), true)
  assert.equal(isSnapshot({ ...validSnapshot, requests: null, balanceUsd: null }), true)
})

test('isSnapshot: rejects junk from storage', () => {
  assert.equal(isSnapshot(null), false)
  assert.equal(isSnapshot(undefined), false)
  assert.equal(isSnapshot('snapshot'), false)
  assert.equal(isSnapshot([]), false)
  assert.equal(isSnapshot({}), false)
  assert.equal(isSnapshot({ ...validSnapshot, ok: 'yes' }), false)
  assert.equal(isSnapshot({ ...validSnapshot, fetchedAt: 'recently' }), false)
  const { requests: _requests, ...withoutRequests } = validSnapshot
  assert.equal(isSnapshot(withoutRequests), false)
})

test('clamp', () => {
  assert.equal(clamp(5, 1, 60), 5)
  assert.equal(clamp(0, 1, 60), 1)
  assert.equal(clamp(100, 1, 60), 60)
})

test('asDisplayMode: known values pass, everything else is both', () => {
  assert.equal(asDisplayMode('both'), 'both')
  assert.equal(asDisplayMode('requests'), 'requests')
  assert.equal(asDisplayMode('balance'), 'balance')
  assert.equal(asDisplayMode('balance ' as unknown), 'both')
  assert.equal(asDisplayMode(undefined), 'both')
  assert.equal(asDisplayMode(42), 'both')
})

test('normalizeRawSettings: declared defaults apply', () => {
  assert.deepEqual(normalizeRawSettings({}), {
    apiKey: '',
    refreshMinutes: 5,
    display: 'both',
    openCodeUrl: '',
    openCodePassword: ''
  })
})

test('normalizeRawSettings: trims strings and clamps the interval', () => {
  const settings = normalizeRawSettings({
    apiKey: '  um_key  ',
    refreshMinutes: 0,
    display: 'balance',
    openCodeUrl: ' http://127.0.0.1:4096/?password=pw ',
    openCodePassword: '  '
  })
  assert.equal(settings.apiKey, 'um_key')
  assert.equal(settings.refreshMinutes, 1)
  assert.equal(settings.display, 'balance')
  assert.equal(settings.openCodeUrl, 'http://127.0.0.1:4096/?password=pw')
  assert.equal(settings.openCodePassword, '')
})

test('normalizeRawSettings: wrong types fall back to defaults', () => {
  const settings = normalizeRawSettings({
    apiKey: 42,
    refreshMinutes: 'soon',
    display: true,
    openCodeUrl: ['http://x'],
    openCodePassword: {}
  })
  assert.equal(settings.apiKey, '')
  assert.equal(settings.refreshMinutes, 5)
  assert.equal(settings.display, 'both')
  assert.equal(settings.openCodeUrl, '')
  assert.equal(settings.openCodePassword, '')
})

test('normalizeRawSettings: non-finite numbers use the default interval', () => {
  assert.equal(normalizeRawSettings({ refreshMinutes: Number.NaN }).refreshMinutes, 5)
  assert.equal(normalizeRawSettings({ refreshMinutes: Number.POSITIVE_INFINITY }).refreshMinutes, 5)
  assert.equal(normalizeRawSettings({ refreshMinutes: 30 }).refreshMinutes, 30)
})
