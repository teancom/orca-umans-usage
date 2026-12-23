# Umans Usage — Orca Plugin Design

A plugin that shows Umans usage as an item in Orca's status bar and refreshes it in the background. It reports two things: how much of the five-hour request window is used, and the wallet balance.

This plugin is a port of [orca-neuralwatt-usage](https://github.com/rzkmak/orca-neuralwatt-usage). The Orca side is carried over unchanged:

- a `trusted-worker` with `main` and status bar items, which keeps the worker running while the plugin is enabled
- a `setTimeout` poll loop with jitter, error backoff and 429 `Retry-After` handling
- entry-only settings migrated into `secrets:own`
- borrowing the key from OpenCode
- the last good snapshot cached in `storage:own`

The upstream DESIGN.md explains those choices in detail. This document covers what is specific to Umans.

- **Sources:**
  - Live responses from both endpoints below (2026-12-23)
  - Umans moved from flat-rate plans to a prepaid wallet on 2026-08-01. Wallet tiers set the request and concurrency limits; the balance is the spending limit.
  - Weighted vs raw counting: oh-my-pi issue #7858 (raw counts made the limit look exhausted when it was not)
  - Orca manifest reference: https://github.com/stablyai/orca/blob/main/docs/reference/plugin-manifest.md

---

## 1. Umans API contract

Both requests use the same key:

```
GET https://api.code.umans.ai/v1/usage
GET https://app.umans.ai/api/v1/wallet/summary
Authorization: Bearer <apiKey>
Accept: application/json
Timeout: 15 s (shared by both)
```

`/v1/models` is public, so it says nothing about whether a key is valid.

### Usage response (observed live, abridged)

```jsonc
{
  "plan":   { "slug": "...", "display_name": "Service Account" },
  "limits": {
    "requests":    { "limit": 8000, "hard_cap": 16000, "burst_pct": 100, "window_seconds": 18000 },
    "concurrency": { ... }
  },
  "window": { "started_at": "<iso>", "resets_at": "<iso>", "remaining_minutes": 123 },  // null when no requests are in the window
  "usage":  {
    "requests_in_window": 0,          // raw count
    "weighted_in_window": 0,          // weighted by model; applies against limits.requests.limit
    "remaining_requests": 8000, "weighted_remaining_requests": 8000,
    "concurrent_sessions": 0,
    "priority":     { "low": false, "boxed_until": null, "reason": null },
    "service_mode": { "current": "interactive", "resets_at": null },   // or "low_interactivity"
    "priority_budget": { ... }
  },
  "billing": { "mode": "plan" }       // or "pay_by_token"
}
```

The window **rolls**: each request counts until five hours after it was made. `window.resets_at` is when the oldest request in the window expires, not when the whole count goes back to zero.

### Wallet response (observed live, abridged)

```jsonc
{
  "balance": { "balanceCents": 2000, "funded": true, "asOf": "<iso>" },
  "spend":   { "last24hCents": 0, "last7dCents": 0, "last30dCents": 0 },
  "usage30d": { ... }, "breakdown": [ ... ]
}
```

Keys on archived plans get 404 `wallet_not_found`. Organization keys get no balance.

### Normalization (`src/umans.ts`)

| Field | Source | Notes |
| --- | --- | --- |
| `requests.used` | `usage.weighted_in_window`, else `requests_in_window` | The weighted count is the one that applies against the limit |
| `requests.limit` | `limits.requests.limit` | |
| `requests.rawUsed` / `hardCap` | `usage.requests_in_window` / `limits.requests.hard_cap` | `hard_cap: null` means no burst ceiling |
| `requests.oldestExpiresAt` | `window.resets_at` | null when the window is empty |
| `throttle` | `service_mode.current === 'low_interactivity'` (until `service_mode.resets_at`), else `priority.low` (until `priority.boxed_until`) | |
| `planName` | `plan.display_name` | |
| `balanceUsd`, `spend.*` | wallet `balance.balanceCents`, `spend.last*Cents` | Converted from cents |

- Timestamps may be epoch seconds, epoch ms or ISO strings.
- The wallet request runs in parallel with the usage request. Any wallet failure (404, other error status, bad JSON, timeout) only leaves the balance and spend fields empty.
- The usage request decides whether the refresh succeeded:
  - 401 → "API key rejected — replace it in Settings".
  - Any other non-OK status → `API error: <status>`, honouring `Retry-After` on 429.
- If neither the request window nor the balance can be read, the refresh fails with "No usage data in response" rather than returning an empty success.

---

## 2. Data model (`src/protocol.ts`)

```ts
type RequestWindow = { used, limit, rawUsed, hardCap, windowSeconds, oldestExpiresAt }  // all number | null
type Throttle = { kind: 'low_interactivity' | 'low_priority'; until: number | null }
type Spend = { last24hUsd, last7dUsd, last30dUsd }                                      // all number | null
type Snapshot = { ok, configured, error, fetchedAt, retryAfterMs,
                  planName, requests: RequestWindow | null, throttle: Throttle | null,
                  balanceUsd: number | null, spend: Spend | null }
type DisplayMode = 'both' | 'requests' | 'balance'
type KeySource = 'setting' | 'opencode'
```

---

## 3. Status bar (`src/display.ts`)

- **Text:**
  - Depending on the display setting: `Umans 41% · $18.20` (default), `Umans 41%`, or `Umans $18.20`.
  - If the selected value is unknown, whatever is known is shown. With nothing known, the text is just `Umans`.
  - Values between 0 and 1 keep one decimal, so a light window never reads as 0%.
- **Overrides:**
  - `Umans · no credit` (danger) when the balance is $0 or less.
  - `Umans · limited` (danger) when the raw count has reached the burst ceiling.
- **Colour:** neutral below 75% used, warning from 75%, danger from 90%. A throttle (low-interactivity mode or low priority) raises the colour to at least warning.
- **Tooltip:** kept under Orca's 256-character limit and truncated with `…` if needed.
  ```
  Umans · Tier 1 · key from OpenCode
  Requests (5h): 207 of 500 · oldest expire in 2h
  Burst: 838 of 1000 raw requests          (only when the raw count exceeds the limit)
  Balance: $18.20
  Spent: $1.25 today · $9.50 7d · $42.10 30d
  Low-interactivity mode · ends in 3h      (or "Low priority")
  Updated just now
  ```
- The concurrency limit is not shown. `concurrent_sessions` reflects only the server that answered the request, so it is not reliable.
- The icon is `gauge`, chosen from Orca's fixed list of status bar icon names. The plugin's own icon (`design/icon.svg`) is a generic gauge over a coin stack and does not use Umans branding.

---

## 4. Where the key comes from (`src/main.ts`)

Evaluated on every refresh:

1. A key pasted into Settings, moved into the encrypted secret store and cleared from the field, or the key already in that store.
2. OpenCode (provider id `umans-ai` or `umans-ai-coding-plan`): the configured server's `GET /api/credential`, then `opencode auth export` (cached for 60 s), then the legacy `auth.json`.

**Umans: Forget stored API key** clears the stored key only; the OpenCode credential belongs to OpenCode.

The plugin deliberately does not read a `UMANS_API_KEY` environment variable. Orca's worker only inherits shell variables when Orca is launched from that shell, so that source is unreliable.

---

## 5. Security notes

- The upstream security review applies unchanged to the secret store, the OpenCode password and the export handling.
- The key travels only over TLS to `api.code.umans.ai` and `app.umans.ai`. Error strings are fixed messages or status codes, and a test asserts that the snapshot never contains the key.

---

## 6. Open questions

- **Weighting.** Umans doesn't publish the per-model weights. The plugin uses the server's weighted count as reported.
- **Pay-by-token billing.** `billing.mode: "pay_by_token"` was not observed live. The request window is still read the same way, and the balance comes from the wallet either way.
