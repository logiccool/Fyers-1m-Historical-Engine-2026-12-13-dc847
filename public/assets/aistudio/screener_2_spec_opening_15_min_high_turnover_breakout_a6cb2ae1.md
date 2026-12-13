# Phase-2B Specification: Screener 2 — Opening 15-Minute High Turnover Breakout (₹20 Cr+ Default)

## 1. Objective & Strategy Definition

Build **Screener 2** on top of the Phase-1 `1m` historical JSON engine and live Fyers WebSocket pipeline, matching the exact **Chartink-style single-page workflow** (Current/Latest Session matches on top, interactive 3-month backtest history below) and **Material Design 3 Light/Dark theme** system established in Phase-1 and Screener 1.

1. **Core Screening Rule (Opening 15-Minute Trading Value / Turnover):**
   * **Target Window:** The **first 15-minute candle** of the trading day (`09:15:00` – `09:29:59` IST, composed of fifteen `1m` bars from `09:15` through `09:29`).
   * **Turnover Calculation (₹ Crores):**
     * **Historical / Completed 15m Bar (High-Accuracy 1m Summation):** Because Phase-1 stores `1m` OHLCV data, compute exact turnover by summing each constituent `1m` bar's typical price $\times$ volume across `09:15` to `09:29`:
       $$\text{Turnover}_{09:15\text{–}09:29}\ (\text{in ₹ Cr}) = \frac{\sum_{t=09:15}^{09:29} \left(\frac{\text{High}_t + \text{Low}_t + \text{Close}_t}{3} \times \text{Volume}_t\right)}{10,000,000}$$
       *(Note: $1\text{ Crore} = 10^7 = 10,000,000\text{ INR}$. Using `1m` typical price $\times$ volume matches actual exchange VWAP turnover far more closely than multiplying a single 15m close by 15m volume.)*
     * **Live Market Intrabar Calculation (`09:15:00` – `09:29:59` IST):**
       $$\text{Live Opening 15m Turnover (₹ Cr)} = \frac{\text{ATP (VWAP)} \times (\text{Current Day Volume} - \text{Pre-Open Volume})}{10,000,000}$$
       *(Fallback if VWAP/ATP tick field is absent: $\text{LTP} \times \text{Opening 15m Volume} / 10^7$.)*
   * **Trigger Condition:**
     $$\text{Turnover}_{09:15\text{–}09:29} \ge \text{User Threshold (Default: ₹20.00 Cr)}$$
   * **User-Configurable Threshold:** The user can change the threshold from **`20` Cr** to any custom value (e.g., `10 Cr`, `20 Cr`, `50 Cr`, `100 Cr`) directly in the UI via a Material Outlined numeric input and quick preset chips, immediately updating both the live scanner threshold and the 3-month backtest history.
   * **Real-Time Intrabar Alerting (`09:15:00` – `09:29:59` IST):** Stocks do **not** wait until `09:30:00` to appear. The exact second a stock's cumulative opening turnover crosses the user's configured threshold (e.g., hitting `₹20.05 Cr` at `09:18:42`), it triggers immediately over SSE and appears in the top results table.

---

## 2. Historical 3-Month Backtest & Dynamic Threshold Engine (`screener2_history.py`)

Because the user can adjust the Crore threshold dynamically (`₹20 Cr` $\rightarrow$ `₹35 Cr` $\rightarrow$ `₹10 Cr`), the backend must make re-filtering near-instantaneous without re-reading thousands of JSON shards every time the user types a new number.

### 2.1 Two-Stage Caching Architecture
1. **Stage 1 — Pre-Computed Opening 15m Turnover Matrix (`data/cache/screener2_15m_matrix.json`):**
   * On startup or after a Phase-1 data sync, scan all `data/1m/<SYMBOL>/*.json` files and compute each trading day's `09:15–09:29` **Turnover (₹ Cr)**, `09:15 Open`, `09:29 Close`, `15m Volume`, `Candle Bias` (`BULLISH` / `BEARISH`), and `Rest-of-Day Move (09:30 → 15:29 Close %)` for every F&O stock over the available history (up to `365` days).
   * Storing all ~218 stocks $\times$ ~250 days = ~54,500 lightweight summary records takes **< 4 MB** on disk and loads into RAM in **< 30 milliseconds**.
2. **Stage 2 — Instant In-Memory Threshold Filtering:**
   * Whenever the user opens Screener 2 or changes the `min_turnover_cr` input (default `20.0`) or `days` lookback (default `90`), the backend filters the cached matrix in memory in **< 5 milliseconds** and returns both:
     * **Zone A:** Latest/Current trading session matches (`>= min_turnover_cr`), ranked descending by Opening 15m Turnover (`₹ Cr`).
     * **Zone B:** Past 3 months (`90 days`) daily match counts + full paginated historical breakout rows.

---

## 3. Live Market Execution Engine (`09:15:00` – `09:30:00` IST)

### 3.1 Shared Fyers WebSocket Listener (`live_market_hub.py`)
* **Single WebSocket Connection Rule:** Fyers allows only a limited number of concurrent Data WebSocket connections per account. **Do NOT open separate WebSockets for Screener 1 and Screener 2.**
* Instead, route all incoming ticks from the single `FyersDataSocket` subscription (~218 F&O symbols) through a central **`LiveMarketHub`** dispatcher that feeds both **Screener 1 (`09:15–09:19`)** and **Screener 2 (`09:15–09:29`)** simultaneously in memory.

### 3.2 Live Intrabar Detection Rules for Screener 2
1. **Pre-Open Volume Baseline (`< 09:15:00` IST):** Record each symbol's pre-open auction volume (`pre_open_vol`) so `opening_15m_vol = vol_traded_today - pre_open_vol` excludes pre-market block/auction noise.
2. **Continuous Evaluation (`09:15:00` – `09:29:59` IST):**
   * On every tick, compute `live_turnover_cr = (atp_or_ltp * opening_15m_vol) / 10_000_000`.
   * The instant `live_turnover_cr >= active_threshold_cr` (e.g., `20.0`), record the exact `trigger_time` (`HH:MM:SS IST`), mark the symbol as triggered, and broadcast a `SCREENER2_BREAKOUT` event over SSE (`/api/events`).
   * Continue updating `live_turnover_cr` and `% Change` in real time until `09:30:00` IST, at which point the 15-minute bar locks.
3. **Dynamic Threshold Update During Live Market:**
   * If the user changes `active_threshold_cr` (e.g., lowers from `₹20 Cr` to `₹15 Cr` at `09:22 AM`), immediately re-evaluate all in-memory symbol states so any stock already above `₹15 Cr` appears instantaneously.

---

## 4. Chartink-Style Screener 2 UI/UX Layout (`frontend/index.html`)

Screener 2 follows the exact **Chartink-inspired top-to-bottom analytical layout**, **Light/Dark theme tokens**, generous whitespace (`28px–32px` gaps), and **Material Design 3** components defined in Phase-1 and Screener 1.

### 4.1 Rule Header & Interactive Threshold Toolbar (Top Card)
* **Chartink-Style Condition Banner:**
  * Displays the live rule dynamically reflecting the user's configured value:
    `[First 15m Trading Value (09:15 – 09:29)]  >=  [₹ 20.00 Crores]`
* **Material Design 3 Threshold Controls:**
  * **Material Outlined Numeric Input (`.md-field-outlined`):**
    * Floating label: `Min 15m Turnover (₹ Cr)`
    * Default value: `20` (supports decimals like `12.5`, step `1`) with trailing `₹ Cr` unit suffix and an **`Apply`** button (or `Enter` key submit).
  * **Material Quick Preset Chips (`.md-chip-group`):**
    * One-click chips: `₹10 Cr` | `₹20 Cr (Default)` | `₹35 Cr` | `₹50 Cr` | `₹100 Cr`.
  * **Session Context Badge & Actions:**
    * Shows `🟢 LIVE 15M WINDOW (09:21 IST)` during `09:15–09:29` or `📋 LAST COMPLETED SESSION: Fri, 11 Dec 2026` outside the opening window, alongside **`Re-Scan`** and **`Export CSV`** buttons.

### 4.2 Zone A (Upper Section): Current / Latest Session Matches
* **Header & Quick Filters:**
  * Title: **`Current / Latest Session Matches (Fri, 11 Dec 2026)`** + count badge (`19 Stocks >= ₹20 Cr`).
  * Filter Chips: `All (19)`, `Bullish 15m`, `Bearish 15m`, and `Show Approaching (>= 80% of Target)` during live `09:15–09:29` scanning.
* **Spacious Session Results Table (`56px` Row Height, Tabular Numbers):**
  * **#** (Rank by 15m Turnover)
  * **Symbol** (Monospace bold ticker)
  * **Trigger Time** (`HH:MM:SS IST` when turnover crossed `₹20 Cr`, or `09:30:00` for historical sessions)
  * **09:15 Open → 09:29 Close & % Move** (e.g., `₹2,840.00 → ₹2,879.50 (+1.39%)`)
  * **15m Bias** (`BULLISH` green pill / `BEARISH` red pill)
  * **15m Volume** (Formatted with commas, e.g., `1,42,850`)
  * **15m Turnover (₹ Cr)** (Bold primary metric, e.g., **`₹40.82 Cr`**, with a subtle Material progress bar relative to the threshold, e.g., `2.04x threshold`)
  * **Day Follow-Through (`09:30 → 15:29`)** (Rest-of-day % return, or live LTP % change during market hours)

### 4.3 Zone B (Lower Section): Chartink-Style Backtest & Past 3 Months History
Directly below Zone A (`32px` vertical spacing):
* **1. Backtest Summary & Daily Frequency Bar Chart:**
  * **Material Controls:** Lookback chips (`1M (30D)`, `3M (90D) [Default]`, `6M (180D)`, `1Y (365D)`) + `Search Symbol` Material Outlined input.
  * **Interactive Daily Match Count Bar Chart:** Shows how many F&O stocks crossed the configured `₹ Cr` threshold per day over the past 3 months. Clicking any date bar filters the historical table below to that exact trading date.
  * **3-Month KPI Pills:** `Total Triggers: 428` | `Avg Stocks / Day: 6.8` | `Bullish vs Bearish: 54% / 46%` | `Highest 15m Turnover: HDFCBANK (₹312.4 Cr)`.
* **2. Paginated Historical Matches Table (`25 rows/page`):**
  * Columns: `Date`, `Symbol`, `15m Bias`, `09:15–09:29 % Move`, `15m Volume`, `15m Turnover (₹ Cr)`, `Rest-of-Day Follow-Through %`, plus **`Export Backtest CSV`**.

---

## 5. Full-Stack Integration Instructions (Connecting Screener 2 Everywhere)

> **Instructions for the AI Implementation Agent:**
> Follow this integration checklist so Screener 2 is seamlessly wired into the backend lifecycle, shared WebSocket hub, SSE event stream, config persistence, and frontend navigation.

### 5.1 Directory & Module Additions
Add the following files and updates to the existing project structure:
```text
backend/
├── main.py                  # [UPDATE] Register screener2_routes, load screener2 matrix on startup, wire LiveMarketHub
├── config.py                # [UPDATE] Add `screener2_min_turnover_cr` (default: 20.0) to `screener_config.json`
├── fetcher.py               # [UPDATE] Trigger `screener2_history.rebuild_matrix()` automatically after Phase-1 sync completes
├── live_market_hub.py       # [NEW/SHARED] Single FyersDataSocket manager dispatching ticks to both Screener 1 & Screener 2
├── screener2_history.py     # [NEW] 1m-to-15m turnover matrix builder, instant threshold filter, & 3M backtest aggregator
├── screener2_live.py        # [NEW] 09:15-09:29 real-time turnover tracker & instant SSE alert emitter
└── screener2_routes.py      # [NEW] FastAPI endpoints for Screener 2 dashboard, threshold update, live state, & CSV export
frontend/
└── index.html               # [UPDATE] Add "Screener 2: 15m Turnover" tab, top nav badge, UI view, & SSE event handlers
```

### 5.2 Backend Integration Checklist
1. **Persistent User Setting (`backend/config.py` & `data/config/screener_config.json`):**
   * Store `"screener2_min_turnover_cr": 20.0` inside `data/config/screener_config.json` so the user's preferred Crore threshold survives server restarts and applies automatically at market open (`09:15 AM IST`).
2. **Startup & Post-Sync Hooks (`backend/main.py` & `backend/fetcher.py`):**
   * On FastAPI `lifespan` startup, load `data/cache/screener2_15m_matrix.json` into RAM (or build it automatically if missing).
   * Whenever Phase-1 `fetcher.py` completes a historical backfill or daily incremental sync, call `screener2_history.rebuild_matrix()` (alongside Screener 1's cache rebuild) so newly downloaded candles are immediately available in Screener 2 without manual intervention.
3. **Shared WebSocket Hub (`backend/live_market_hub.py`):**
   * Ensure both `screener1_live.py` and `screener2_live.py` register as listeners on `LiveMarketHub`:
     * `09:15:00` – `09:19:59` IST: Ticks update **both** Screener 1 (5m volume breakout) and Screener 2 (15m turnover breakout).
     * `09:20:00` – `09:29:59` IST: Screener 1 locks its 5m results while Screener 2 continues tracking cumulative 15m turnover until `09:30:00` IST.
4. **SSE Event Stream (`GET /api/events` in `backend/main.py`):**
   * Emit standardized JSON SSE payloads for Screener 2:
     * `event: screener2_breakout` $\rightarrow$ Fired the instant a symbol crosses `screener2_min_turnover_cr` during `09:15–09:29`.
     * `event: screener2_tick_update` $\rightarrow$ Throttled (`1s` batch) updates of live turnover and `% change` for already-triggered and approaching (`>= 80%`) symbols.
5. **REST API Contract (`backend/screener2_routes.py`):**
   * `GET /api/screener2/dashboard?turnover_cr=20&days=90` — Returns Zone A (`latest_session`) and Zone B (`backtest_history` + daily chart array) in one response.
   * `PUT /api/screener2/config` — Accepts `{"min_turnover_cr": 25.0}`, persists to `screener_config.json`, updates `screener2_live` active threshold in RAM, and returns updated results.
   * `GET /api/screener2/export?scope=session|backtest&turnover_cr=20&days=90` — Streams a downloadable `.csv` file.

### 5.3 Frontend Integration Checklist (`frontend/index.html`)
1. **Top Navigation Bar:**
   * Add a third Material navigation tab pill alongside `Data Engine` and `Screener 1: 5m Vol`:
     * **`Screener 2: 15m Turnover`** with a live count badge (e.g., `19`) and a pulsing green dot during `09:15–09:29` IST.
2. **State & Theme Consistency:**
   * Reuse the exact `--bg-canvas`, `--bg-surface`, `--border-subtle`, `--accent-primary`, and `.md-field-outlined` / `.md-chip` CSS classes so switching between `Data Engine`, `Screener 1`, and `Screener 2` feels like a single cohesive application in both Light and Dark modes.
3. **Live SSE Toast & Table Insertion:**
   * When `screener2_breakout` arrives over `EventSource('/api/events')`, insert/highlight the newly triggered row at the top of Screener 2's Zone A table with a subtle green flash animation and increment the tab's badge counter even if the user is currently viewing another tab.

---

## 6. Acceptance Criteria (Definition of Done)

1. **Configurable Crore Threshold:** Changing `20` Cr to `10` Cr or `50` Cr updates both the top Current/Latest Session table and the bottom 3-month backtest chart/table in under `100 ms`.
2. **Accurate Turnover Math:** Historical 15-minute turnover matches sum of constituent `1m` typical-price $\times$ volume bars across `09:15–09:29` IST (excluding pre-open auction ticks).
3. **Instant Intrabar Live Alerting:** During `09:15:00` – `09:29:59` IST, any F&O stock crossing `₹20 Cr` (or the user's custom value) appears immediately in the UI without waiting for the `09:30` candle close.
4. **Single Shared WebSocket:** Screener 1 and Screener 2 share one Fyers Data WebSocket connection cleanly with zero duplicate subscriptions or connection conflicts.