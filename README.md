# Umans Usage for Orca

An [Orca plugin](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md) that shows your [Umans](https://umans.ai/) usage as an item in **Orca's status bar** (bottom of the window) and refreshes itself in the background. It shows how much of the five-hour request window you've used and your wallet balance. Design details are in [DESIGN.md](./DESIGN.md).

```bash
◔ Umans 41% · $18.20  ↻   ← green until 75%, amber to 90%, red above; click ↻ to refresh
```

Unofficial; not affiliated with Umans. Adapted from [orca-neuralwatt-usage](https://github.com/rzkmak/orca-neuralwatt-usage) by @rzkmak. The poll loop, key storage and OpenCode key borrowing are carried over unchanged; the API client, normalizer and status bar text are new.

## Install (development)

```bash
orca plugin dev watch .        # from this folder; approves on first load
# or, without a terminal:
# Settings → Plugins → Turn on plugins → Development folders… → add this folder
```

The `orca` CLI ships inside the app: `/Applications/Orca.app/Contents/Resources/bin/orca`.

## Configure

The plugin looks for a key in this order and uses the first one it finds:

1. **Settings → Plugins → Umans Usage → API key.** The field is **entry-only**: on the next refresh the key is moved into the encrypted secret store (macOS Keychain) and the field is cleared. Paste a new value any time to replace the key.
2. **OpenCode**, if you've connected Umans there (provider `umans-ai` or `umans-ai-coding-plan`): a running OpenCode server (the **OpenCode server URL** setting, optionally with `?password=…`), then `opencode auth export`, then OpenCode's legacy `~/.local/share/opencode/auth.json`.

The plugin does not read a `UMANS_API_KEY` environment variable.

Optional settings:

- **Refresh interval:** 1–60 minutes, default 5.
- **What the bar shows:** the request window and the balance (default), the request window only, or the balance only.

The key is sent only to `https://api.code.umans.ai/v1/usage` and `https://app.umans.ai/api/v1/wallet/summary`, as a Bearer token. It never appears in logs, errors or tooltips. When the key is borrowed from OpenCode, the tooltip says "key from OpenCode".

## What it shows

Umans limits requests over a **rolling five-hour window**. Each request counts against the limit until five hours after it was made, so there is no single reset time. Requests are weighted by model, and the weighted count is what applies against your limit. The bar shows that weighted count as a percent of the limit.

A separate burst ceiling caps the raw (unweighted) request count. Your **wallet balance** is the actual spending limit.

The tooltip has the details:

```bash
Umans · Tier 1
Requests (5h): 207 of 500 · oldest expire in 2h
Balance: $18.20
Spent: $1.25 today · $9.50 7d · $42.10 30d
Updated just now
```

- When the raw count goes over the limit, a `Burst: 838 of 1000 raw requests` line appears.
- When Umans has switched you to low-interactivity mode or low priority, the tooltip says so (with an end time if Umans reports one), and the item turns at least amber.
- Keys on archived plans or organization keys have no wallet. The balance and spend lines are then left out, and the bar shows only the request window.

## Status bar states

| State | Text | Colour |
| --- | --- | --- |
| No API key | `Umans · set key` | neutral |
| Fetching (no cache yet) | `Umans …` | neutral |
| Normal | `Umans 41% · $18.20`, `Umans 41%` or `Umans $18.20` | neutral / warning (≥75% used or throttled) / danger (≥90% used) |
| Wallet empty | `Umans · no credit` | danger |
| Raw requests at the burst ceiling | `Umans · limited` | danger |
| Request failed, no cache | `Umans · offline` | warning |
| Request failed, cache exists | last good text | unchanged (error noted in tooltip) |

**Click** the refresh icon (or the usage item itself) to refresh immediately.

## Commands

| Command | What it does |
| --- | --- |
| **Umans: Refresh usage now** | Immediate refresh (also bound to clicking the status bar item) |
| **Umans: Forget stored API key** | Removes the stored credentials (the Keychain entries and any plain fallback), then looks for a key again; OpenCode may still supply one |

## Where is the key stored?

| Source | Location |
| --- | --- |
| Pasted API key | macOS Keychain via Orca's encrypted secret store (`secrets:own`); the Settings field is cleared automatically |
| OpenCode server password | macOS Keychain (same migration; a `?password=` in the server URL is stripped too) |
| OpenCode credential | Held by OpenCode; read on demand and kept in memory only |
| Cached usage snapshot | `plugins-data/<owner>.umans-usage/storage.json`, usage numbers only, no key |

If the encrypted store is unavailable (some Linux setups), a pasted key stays in plain settings so the plugin keeps working; the log says so.

## Development

```bash
npm install
npm test                              # unit + worker integration tests with a mock Orca host
orca plugin validate .                # strict manifest checks
orca plugin types .                   # writes Orca typings + tsconfig into .orca/types
npx -p typescript tsc --noEmit -p .   # type-check against those typings
orca plugin dev watch . --check       # load into Orca, hot-reload, log panels/worker
orca plugin shot . --status-bar       # capture the status bar exactly as Orca draws it
```

The icon is rendered from `design/icon.svg` with `sips`:

```bash
sips -s format png -z 256 256 design/icon.svg --out assets/icon.png
```

## Files

| File | Purpose |
| --- | --- |
| `orca-plugin.json` | Manifest: 2 status bar items, 2 commands, 5 settings, capabilities (`settings:own`, `storage:own`, `secrets:own`) |
| `src/main.ts` | Worker entry: poll loop, key lookup + Keychain migration, status bar paint, commands, settings listener |
| `src/umans.ts` | API client + response normalizers for the usage and wallet endpoints (no Orca imports) |
| `src/opencodeauth.ts` | Borrowing the key from OpenCode (server, `auth export`, legacy `auth.json`) |
| `src/display.ts` | Status bar text, colour and tooltip |
| `src/schedule.ts` | Poll interval, jitter, error backoff |
| `src/settings.ts` | Settings normalization, bounds and defaults |
| `src/format.ts` | Percent, money, number and relative-time helpers |
| `src/protocol.ts` | Shared types + the storage snapshot type guard |
| `test/` | `node --test` suites for each module, plus a worker integration suite (mock Orca host + mock timers) |

## License

[MIT](./LICENSE)
