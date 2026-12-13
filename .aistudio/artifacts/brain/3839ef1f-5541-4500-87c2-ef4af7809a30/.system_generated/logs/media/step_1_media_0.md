# Phase-1 Specification: Fyers Historical Data Engine & Monitoring Dashboard

## 1. Objective & Scope

Build **Phase-1** of an NSE F&O Stock Screener focused strictly on **robust historical data acquisition, local JSON persistence, and real-time operational visibility**.

* **Data Granularity:** Fetch **1-minute (`1m`) OHLCV** candles for NSE F&O stocks (to be resampled to `5m` or higher in Phase-2 without re-fetching).
* **Lookback Control:** Global default lookback (e.g., `365 days`) with per-stock overrides controlled via the UI and persisted in configuration.
* **Storage:** Pure local JSON files partitioned by symbol and month (`[epoch, open, high, low, close, volume]`) with atomic writes to prevent corruption.
* **Frontend (UI/UX):** A modern, spacious, single-page HTML/CSS/JS dashboard (`index.html`) supporting **Light and Dark themes**, Material Design (Material 3) form inputs, live sync progress, API rate-limit health, per-stock status, and a real-time error/activity console.
* **Backend:** Python (`FastAPI` + `fyers-apiv3`) exposing REST endpoints and Server-Sent Events (SSE) telemetry to stream live progress and errors to the UI.

---

## 2. Fyers API Credentials & Prerequisites

> **Instructions for the AI Implementation Agent:**
>
> Use the configured credentials below to populate `.env` during initial project setup. Do not commit `.env` to version control (add `.env` to `.gitignore`). Before running the first sync, verify `FYERS_PLAN_TIER` (`STANDARD` vs. `PRIME`) and ask the user if they also wish to configure optional headless TOTP auto-login credentials.

### 2.1 Configured App Credentials & Environment Setup

| Parameter | Env Variable Name | Configured Value / Format | Required? |
| :--- | :--- | :--- | :--- |
| **Fyers App ID (Client ID)** | `FYERS_APP_ID` | `XS47857-100` *(Note: Fyers API v3 appends `-100` to Web App Client ID `XS47857`; backend should auto-append `-100` if omitted)* | **Yes** |
| **Fyers Secret ID** | `FYERS_SECRET_ID` | `K8PSTZTWT8` | **Yes** |
| **Callback / Redirect URI** | `FYERS_REDIRECT_URI` | `http://127.0.0.1:8000/auth/callback` | **Yes** |
| **Fyers Plan Tier** | `FYERS_PLAN_TIER` | `STANDARD` *(free: 1-yr intraday cap, 50 req/min)* or `PRIME` *(paid: 9-yr intraday cap, 500 req/min)* — **Default to `STANDARD` unless user specifies `PRIME`** | **Yes** |
| **Fyers Client Username** | `FYERS_USER_ID` | `XS47857` *(Only needed if enabling automated TOTP login)* | Optional |
| **TOTP Secret Key** | `FYERS_TOTP_KEY` | 32-char Base32 secret from Fyers 2FA setup *(Ask user only if headless auto-login is desired)* | Optional |
| **4-Digit PIN** | `FYERS_PIN` | Fyers trading PIN *(Ask user only if headless auto-login is desired)* | Optional |

#### Default `.env` File Template
```env
FYERS_APP_ID=XS47857-100
FYERS_SECRET_ID=K8PSTZTWT8
FYERS_REDIRECT_URI=http://127.0.0.1:8000/auth/callback
FYERS_PLAN_TIER=STANDARD
```

### 2.2 Authentication Architecture (Hybrid Flow)

Fyers `access_token` values expire daily at **06:00 AM IST**. The backend must support:

1. **Primary UI OAuth Flow (Zero-Secret Browser Login):**
   * UI displays a **"Connect to Fyers"** button and token status badge (`Valid`, `Expiring Soon`, `Expired`).
   * Clicking it opens Fyers' official login URL generated with `client_id=XS47857-100` and `redirect_uri=http://127.0.0.1:8000/auth/callback`.
   * Fyers redirects back to `http://127.0.0.1:8000/auth/callback` with an `auth_code`.
   * Backend exchanges `auth_code` + `appIdHash` (SHA-256 of `XS47857-100:K8PSTZTWT8`) for an `access_token` and saves it to `data/auth_token.json` with a timestamp.
2. **Optional Headless TOTP Auto-Refresh:**
   * If `FYERS_TOTP_KEY` and `FYERS_PIN` are later added to `.env`, the backend automatically refreshes expired tokens before scheduled syncs without manual intervention.

---

## 3. System Architecture & Directory Structure

```text
fyers-screener-phase1/
├── .env                        # API keys & credentials (gitignored)
├── .env.example                # Template without secrets
├── .gitignore                  # Ignores .env, data/, __pycache__/
├── requirements.txt            # fastapi, uvicorn, fyers-apiv3, pandas, python-dotenv, pyotp
├── backend/
│   ├── main.py                 # FastAPI app, static UI mount, SSE log stream, REST routes
│   ├── config.py               # Settings loader & user lookback config manager
│   ├── auth.py                 # Fyers OAuth callback (/auth/callback) & token validator
│   ├── universe.py             # Daily NSE_FO.csv & NSE_CM.csv downloader & F&O filter
│   ├── rate_limiter.py         # Token-bucket throttler + HTTP 429 exponential backoff
│   ├── fetcher.py              # Chunked 1m historical fetcher, delta logic, data validator
│   └── storage.py              # Monthly JSON shard reader/writer with atomic os.replace()
├── frontend/
│   └── index.html              # Complete single-page UI/UX dashboard (HTML + CSS + JS)
└── data/
    ├── config/
    │   ├── screener_config.json # Global default lookback + per-stock overrides
    │   └── fno_universe.json    # Cached list of active F&O symbols & metadata
    ├── auth_token.json          # Stored daily access token + issue timestamp
    ├── 1m/                      # Active F&O historical shards
    │   └── NSE_RELIANCE-EQ/
    │       ├── manifest.json    # Earliest/latest epochs, candle counts, last sync status
    │       ├── 2025-12.json     # Compact OHLCV array for Dec 2025
    │       └── 2026-01.json     # Compact OHLCV array for Jan 2026
    └── _archive/                # Symbols excluded from NSE F&O are moved here safely
```

---

## 4. Backend Engineering Specification

### 4.1 Dynamic F&O Universe Sync (`universe.py`)

* Fetch Fyers public symbol master CSVs daily:
  * `https://public.fyers.in/sym_details/NSE_FO.csv`
  * `https://public.fyers.in/sym_details/NSE_CM.csv`
* Filter `NSE_FO.csv` for active equity futures (`INSTRUMENT == FUTSTK`), extract unique underlying root symbols, and map each to its NSE Cash equity ticker (`NSE:<SYMBOL>-EQ`) validated against `NSE_CM.csv`.
* **Lifecycle Handling:**
  * **New F&O entrants:** Automatically added to `fno_universe.json` and queued for backfill.
  * **Excluded F&O stocks:** Move `data/1m/<SYMBOL>/` to `data/_archive/<SYMBOL>/` so historical data is preserved without consuming daily API calls.

### 4.2 Fyers Rate-Limit & Chunking Engine (`rate_limiter.py` & `fetcher.py`)

Fyers enforces strict constraints on `/data/history`:

* **Chunk Size:** Maximum **100 calendar days per API call** for `resolution="1"`. A `365-day` lookback must be split into **4 sequential date-range chunks**.
* **Throttle Limits:**
  * If `FYERS_PLAN_TIER == "STANDARD"`: Cap at **4 req/sec** and **45 req/min** (leaving a safety margin below Fyers' 5/sec and 50/min hard limits, since 3 breaches/day block the account).
  * If `FYERS_PLAN_TIER == "PRIME"`: Cap at **8 req/sec** and **400 req/min**.
* **Error & Retry Handling:**
  * `HTTP 429` or Fyers error code `-429` (Rate Limit): Immediately pause queue for `60 seconds`, emit a `WARNING` event to the UI console, and retry up to 3 times with exponential backoff.
  * `HTTP 401` / Fyers token invalid error (`-16` / `-17`): Halt the queue immediately, mark token status as `EXPIRED` in the UI, and prompt re-authentication.
  * Network timeout / `5xx`: Retry 3 times (`2s`, `5s`, `15s`) before marking that specific stock as `ERROR` and continuing to the next stock so one bad symbol never stalls the entire batch.

### 4.3 Two-Way Delta Sync & Data Integrity (`fetcher.py`)

1. **Partial Candle Guard:** Never fetch up to `datetime.now()`. Clamp `range_to` to the **start epoch of the previous completed minute** (`floor_to_minute(now) - 60`).
2. **Market Hours Filter:** Keep only candles within NSE regular session timestamps (`09:15:00` to `15:29:00` IST) to strip pre-open (`09:00–09:08`) and post-close artifacts.
3. **Two-Way Incremental Logic:**
   * **Forward Sync:** Read `latest_epoch` from `manifest.json`; fetch from `latest_epoch - 120` (2-minute overlap) up to `range_to`.
   * **Backward Expansion:** If the user increases a stock's lookback (e.g., from `180 days` to `365 days`), compare requested `target_start_epoch` against `earliest_epoch` in `manifest.json` and download **only the missing historical gap**.
   * **Trimming:** If the user decreases lookback, delete monthly shards completely older than the new cutoff and trim the boundary shard.
4. **Corporate Action / Split Anomaly Check:**
   * Compare each new day's `09:15` open against the prior trading day's `15:29` close. If `abs(open - prev_close) / prev_close > 0.25` (>25% overnight price jump), flag a `SPLIT_SUSPECTED` warning on that stock in the UI and offer a one-click **"Force Re-Fetch Full History"** button to pull clean split-adjusted data.

### 4.4 Monthly JSON Shard Schema & Atomic Persistence (`storage.py`)

* **Manifest File (`data/1m/NSE_RELIANCE-EQ/manifest.json`):**
  ```json
  {
    "schema_version": 1,
    "symbol": "NSE:RELIANCE-EQ",
    "resolution": "1",
    "configured_lookback_days": 365,
    "earliest_epoch": 1765511100,
    "latest_epoch": 1797069540,
    "total_candles": 93420,
    "last_sync_status": "SUCCESS",
    "last_error": null,
    "last_synced_at": "2026-12-12T15:35:10+05:30"
  }
  ```
* **Monthly Data Shard (`data/1m/NSE_RELIANCE-EQ/2026-12.json`):**
  * Compact JSON array (no whitespace indentation) of `[epoch, open, high, low, close, volume]` sorted ascending and deduplicated by `epoch`:
  ```json
  [[1796096700,1280.5,1282.0,1279.8,1281.2,45210],[1796096760,1281.2,1281.9,1280.5,1280.9,31040]]
  ```
* **Atomic Writes:** Write to `<filename>.tmp`, call `file.flush()` + `os.fsync()`, and execute `os.replace(tmp_path, final_path)` so abrupt shutdowns never corrupt existing JSON files.

---

## 5. Frontend UI/UX & Visual Design System (`frontend/index.html`)

Build a modern, uncluttered, high-clarity operational dashboard (`index.html`) using clean semantic HTML5, custom CSS variables (`:root` + `[data-theme="dark"]`), Tailwind CSS (CDN), and Google Fonts (`Inter` for UI + `JetBrains Mono` for tickers, timestamps, and numeric metrics).

### 5.1 Dual Theme Architecture (Light & Dark Modes)

* **Theme Toggle & Persistence:**
  * Provide a prominent **Sun / Moon theme toggle button** in the top-right header bar.
  * Respect `window.matchMedia('(prefers-color-scheme: dark)')` on initial visit, and persist the user's explicit selection in `localStorage` (`fyers_ui_theme`).
  * Apply theme transitions smoothly (`transition: background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease`).

* **Semantic CSS Design Tokens:**

| Token Name | Light Mode (`[data-theme="light"]`) | Dark Mode (`[data-theme="dark"]`) | Purpose |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F8FAFC` (Slate 50) | `#0B0F19` (Deep Obsidian) | Main page background |
| `--bg-surface` | `#FFFFFF` (Pure White) | `#111827` (Slate 900) | Cards, data table container, drawers |
| `--bg-surface-elevated` | `#F1F5F9` (Slate 100) | `#1E293B` (Slate 800) | Table headers, hover states, input fills |
| `--border-subtle` | `#E2E8F0` (Slate 200) | `#1F2937` (Gray 800) | Crisp `1px` card and row dividers |
| `--text-primary` | `#0F172A` (Slate 900) | `#F8FAFC` (Slate 50) | Headings, stock symbols, primary numbers |
| `--text-secondary` | `#475569` (Slate 600) | `#94A3B8` (Slate 400) | Labels, helper text, column headers |
| `--accent-primary` | `#2563EB` (Material Blue 600) | `#3B82F6` (Material Blue 500) | Primary buttons, active focus rings |
| `--status-success` | `#059669` / `#ECFDF5` bg | `#10B981` / `rgba(16,185,129,0.12)` bg | `SYNCED` / `CONNECTED` badges |
| `--status-warning` | `#D97706` / `#FFFBEB` bg | `#F59E0B` / `rgba(245,158,11,0.12)` bg | `SPLIT_WARN` / Rate-limit pause |
| `--status-error` | `#DC2626` / `#FEF2F2` bg | `#EF4444` / `rgba(239,68,68,0.12)` bg | `ERROR` / `DISCONNECTED` badges |

### 5.2 Spacious Layout & Anti-Clutter Rules (Breathing Room)

To ensure financial and operational data never feels cramped or overwhelming:

* **Centered Container with Generous Gutters:** Use a `max-width: 1440px` centered viewport container with `32px` (`2rem`) outer horizontal/vertical padding on desktop.
* **Vertical Section Rhythm:** Maintain a consistent `28px` to `32px` vertical gap (`gap-7` / `gap-8`) between major zones (Header → KPI Strip → Control Toolbar → Data Table → Activity Drawer).
* **Card Padding & Soft Elevation:** Every KPI card and panel must have at least `24px` (`p-6`) internal padding, `16px` (`rounded-2xl`) border radius, `1px solid var(--border-subtle)`, and a subtle ambient shadow in Light mode (`0 1px 3px rgba(15, 23, 42, 0.04)`).
* **Airy Data Table Density:**
  * Table rows must have a minimum height of **`56px`** (`py-3.5 px-5`) with generous horizontal cell padding (`20px`) so numbers, badges, and Material inputs have clear separation.
  * Align all numeric columns (`Lookback Days`, `1m Candles`, `Disk Size`) right-aligned with `font-variant-numeric: tabular-nums` so digits line up vertically down the column.
  * Paginate cleanly (`25` or `50` stocks per page with spacious pagination controls) rather than dumping 220+ rows into an endless cramped scroll.

### 5.3 Material Design (Material 3) Input & Control Specifications

All HTML `<input>`, `<select>`, toggle, and button controls must follow **Material Design 3 (Outlined & Filled Field)** conventions using pure CSS/HTML:

1. **Material Outlined Text & Number Inputs (`.md-field-outlined`):**
   * Used for **Global Default Lookback**, **Search Symbol**, and **Inline Per-Stock Lookback** fields.
   * **Structure:** Relative container wrapping `<input placeholder=" " />` and `<label>` so the floating label smoothly animates upward (`translateY(-50%) scale(0.78)`) onto the top border notch (`background: var(--bg-surface)`) when focused or populated.
   * **Geometry:** `height: 48px` (toolbar inputs) and `height: 40px` (inline table cell inputs), `border-radius: 8px`, `1px solid var(--border-subtle)` resting border, transitioning to a crisp **`2px solid var(--accent-primary)`** border on `:focus` without layout shift.
   * **Trailing Adornment / Reset Icon:** Inline lookback inputs include a trailing `days` unit suffix and a subtle Material icon button (`↺`) to reset a custom stock override back to the global default.

2. **Material Outlined Select / Filter Dropdowns (`.md-select-outlined`):**
   * Custom-styled `<select>` matching the `48px` height, `8px` radius, floating top label (`Status Filter`, `Rows Per Page`), and custom SVG chevron icon.

3. **Material Filter Chips (`.md-chip-group`):**
   * Quick preset chips (`30D`, `90D`, `180D`, `365D`) and status filter chips (`All (218)`, `Synced`, `Pending`, `Warnings`, `Errors`) styled as rounded-rect pills (`border-radius: 8px`, `height: 36px`, `padding: 0 14px`) with a leading checkmark icon when selected.

4. **Material Buttons & Ripple Feedback (`.md-btn`):**
   * **Filled Primary (`Sync All F&O Stocks`):** High-emphasis solid `--accent-primary` background, white medium-weight text, `height: 44px`, `padding: 0 22px`, `border-radius: 10px`, subtle hover elevation.
   * **Tonal Secondary (`Refresh Universe`, `Pause`):** Soft tinted background (`color-mix(in srgb, var(--accent-primary) 12%, transparent)`) with `--accent-primary` text.
   * **Outlined / Text Buttons (`Force Re-Fetch`, `Reset`):** Clean `1px` border or borderless icon+label button with radial CSS ripple effect on click.

### 5.4 Core Dashboard Layout & Panels

1. **Top Status & Auth Header:**
   * **Brand & Plan Pill:** `Fyers 1m Historical Engine` + Client ID badge (`XS47857`) + tier badge (`STANDARD • 45 req/min` or `PRIME • 400 req/min`).
   * **Fyers Connection Pill:**
     * `🟢 Connected` (displays token expiry countdown, e.g., `Valid until 06:00 AM IST`).
     * `🔴 Disconnected / Expired` + prominent Material Filled **`Connect Fyers Account`** OAuth button.
   * **Theme Switcher & Global Actions:** Light/Dark toggle button + **`Refresh F&O Universe`** + **`Sync All F&O Stocks`** + **`Pause / Stop`** controls.

2. **KPI Telemetry Strip (4 Spacious Cards in a `4-column` CSS Grid, `gap: 24px`):**
   * **Universe Coverage:** `184 / 218 Stocks Synced` + smooth rounded progress bar & live ETA (`~4m 12s remaining`).
   * **API Rate Monitor:** Live counter `Requests / Min: 38 / 45` and `Daily Quota: 612 / 5,000`.
   * **Local Storage Footprint:** Total disk size (`942 MB`), total `1m` candles stored (`18.4M`), and active vs. archived symbol count.
   * **Health & Error Counter:** Count of `Warnings` (split suspected) and `Errors` (clickable to filter the stock table immediately).

3. **Lookback Configuration & Stock Management Card:**
   * **Generous Control Toolbar:**
     * Left: Material Outlined input for **Global Default Lookback (Days)** + Material Preset Chips (`30D`, `90D`, `180D`, `365D`) + **`Apply to All`** button.
     * Right: Material Outlined **Search Ticker** input (`e.g. RELIANCE`) + **Status Filter** dropdown.
   * **Interactive Stock Table Columns:**
     * `Symbol` (Monospace bold ticker + company name subtext)
     * `Lookback (Days)` — inline Material Outlined numeric input (`Default` vs. `Custom` tag + reset button)
     * `Date Coverage` — clean range (`12 Dec 2025 → 12 Dec 2026`)
     * `1m Candles & Size` — right-aligned tabular numbers (`93,750 bars • 4.6 MB`)
     * `Status` — soft-tinted Material status pill (`SYNCED`, `SYNCING...`, `QUEUED`, `SPLIT_WARN`, `ERROR`)
     * `Actions` — **`Sync Now`** and **`Force Re-Fetch`** icon/text buttons with clear spacing.

4. **Live Activity & Error Diagnostics Drawer (Collapsible / Docked Bottom Card):**
   * **Tab 1 — Real-Time Event Console (SSE Stream):** Spacious monospace log feed (`line-height: 1.7`) with color-coded severity tags (`[INFO]`, `[CHUNK]`, `[RATE-LIMIT]`, `[ERROR]`) and auto-scroll toggle.
   * **Tab 2 — Error & Anomaly Inspector:** Structured cards/rows isolating every API failure or data warning with:
     * Timestamp & Symbol
     * Exact Fyers HTTP Status & Error Code (e.g., `Code -429: Rate limit exceeded` or `Code -16: Could not authenticate`)
     * Plain-English Diagnosis & Actionable Fix
     * One-click **`Retry Failed Stocks`** button.

---

## 6. REST & Streaming API Contract (FastAPI)

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/` | Serves `frontend/index.html` |
| `GET` | `/api/status` | Returns auth state, plan tier, rate-limiter counters, storage stats, and active job state |
| `GET` | `/api/auth/login-url` | Generates Fyers OAuth login URL using `XS47857-100` & `http://127.0.0.1:8000/auth/callback` |
| `GET` | `/auth/callback` | Handles Fyers redirect `auth_code`, exchanges for `access_token`, saves `auth_token.json`, redirects back to `/` |
| `POST` | `/api/universe/refresh` | Downloads `NSE_FO.csv` & `NSE_CM.csv`, updates `fno_universe.json`, archives excluded symbols |
| `GET` | `/api/stocks` | Returns all F&O stocks with their configured lookback, manifest coverage, and status |
| `PUT` | `/api/config/lookback` | Updates global default lookback or per-stock `configured_lookback_days` |
| `POST` | `/api/sync/start` | Starts background sync (`mode`: `"delta"`, `"full_refetch"`, or `"retry_errors"`, optional `symbols` list) |
| `POST` | `/api/sync/control` | Accepts `{"action": "pause" | "resume" | "stop"}` |
| `GET` | `/api/events` | Server-Sent Events (SSE) stream pushing live progress, rate metrics, and errors to the UI |

---

## 7. Phase-1 Acceptance Criteria (Definition of Done)

1. **Pre-Configured OAuth Connection:** Clicking **Connect Fyers Account** redirects cleanly to Fyers using `XS47857-100` and receives the token at `http://127.0.0.1:8000/auth/callback` without manual code copy-pasting.
2. **Modern Light/Dark UI & Material Inputs:** Switching between Light and Dark themes updates all surfaces, borders, badges, and Material Design floating-label inputs seamlessly with generous whitespace and zero overlapping elements.
3. **Zero-Blindness UX:** Starting a 1-year backfill displays live stock-by-stock chunk progress, ETA, requests/minute, and any Fyers API error code/message directly on the web page without needing to inspect terminal logs.
4. **Resumability:** Stopping the server mid-backfill and restarting it resumes cleanly from the last saved monthly shard without re-downloading already completed chunks.
5. **Custom Lookback Control:** Changing a stock's lookback from `365` to `90` days (or vice versa) updates its JSON shards accurately on the next sync.
6. **Phase-2 Readiness:** Any stock's `data/1m/<SYMBOL>/*.json` files can be loaded into a Pandas DataFrame and resampled to `5m` OHLCV bars anchored to `09:15 IST` with zero missing-session corruption.