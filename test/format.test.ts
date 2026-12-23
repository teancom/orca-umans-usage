import test from 'node:test'
import assert from 'node:assert/strict'
import { formatIn, formatMoney, formatNumber, formatPercent, formatRelative } from '../src/format.ts'

const NOW = 1_700_000_000_000

test('formatMoney: two decimals, trimmed when whole', () => {
  assert.equal(formatMoney(18.2), '18.20')
  assert.equal(formatMoney(18), '18')
  assert.equal(formatMoney(18.256), '18.26')
  assert.equal(formatMoney(-12.5), '-12.50')
  assert.equal(formatMoney(-0.001), '0')
  assert.equal(formatMoney(Number.NaN), '0')
})

test('formatNumber: trims to two decimals', () => {
  assert.equal(formatNumber(100), '100')
  assert.equal(formatNumber(42.5), '42.5')
  assert.equal(formatNumber(42.456), '42.46')
})

test('formatNumber: non-finite input', () => {
  assert.equal(formatNumber(Number.NaN), '0')
  assert.equal(formatNumber(Number.POSITIVE_INFINITY), '0')
})

test('formatPercent: whole percents, one decimal below 1%', () => {
  assert.equal(formatPercent(0), '0%')
  assert.equal(formatPercent(42.4), '42%')
  assert.equal(formatPercent(68.97), '69%')
  assert.equal(formatPercent(100), '100%')
  assert.equal(formatPercent(0.44), '0.4%')
  assert.equal(formatPercent(0.04), '0%')
  assert.equal(formatPercent(Number.NaN), '0%')
})

test('formatRelative buckets', () => {
  assert.equal(formatRelative(NOW - 10_000, NOW), 'just now')
  assert.equal(formatRelative(NOW - 120_000, NOW), '2m ago')
  assert.equal(formatRelative(NOW - 7_200_000, NOW), '2h ago')
  assert.equal(formatRelative(NOW - 3 * 86_400_000, NOW), '3d ago')
  assert.equal(formatRelative(NOW + 60_000, NOW), 'just now')
})

test('formatRelative: bucket boundaries round up', () => {
  assert.equal(formatRelative(NOW - 45_000, NOW), '1m ago')
  assert.equal(formatRelative(NOW - 90 * 60_000, NOW), '2h ago')
  assert.equal(formatRelative(NOW - 36 * 3_600_000, NOW), '2d ago')
})

test('formatIn: future times only', () => {
  assert.equal(formatIn(null, NOW), null)
  assert.equal(formatIn(NOW, NOW), null)
  assert.equal(formatIn(NOW - 1_000, NOW), null)
  assert.equal(formatIn(NOW + 30_000, NOW), 'in 30s')
  assert.equal(formatIn(NOW + 3 * 3_600_000, NOW), 'in 3h')
  assert.equal(formatIn(NOW + 3 * 86_400_000, NOW), 'in 3d')
})

test('formatIn: bucket boundaries round up', () => {
  assert.equal(formatIn(NOW + 89_000, NOW), 'in 89s')
  assert.equal(formatIn(NOW + 90_000, NOW), 'in 2m')
  assert.equal(formatIn(NOW + 90 * 60_000, NOW), 'in 2h')
  assert.equal(formatIn(NOW + 36 * 3_600_000, NOW), 'in 2d')
})
