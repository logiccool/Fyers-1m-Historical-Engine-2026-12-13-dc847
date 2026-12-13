# Phase-2 Specification: Screener 1 — Opening 5-Minute High Volume Breakout

## 1. Objective & Strategy Definition

Build **Screener 1** on top of the Phase-1 `1m` historical JSON engine with a **Chartink-inspired single-page workflow** (live/latest session results on top, interactive 3-month backtest history directly underneath).

1. **Top Section — Current / Latest Trading Session Scanner:**
   * **During Live Open (`09:15:00` – `09:19:59` IST):** Streams Fyers WebSocket ticks and surfaces qualifying F&O stocks the instant their opening 5-minute volume exceeds the prior 3-day 5m peak.
   * **After Market Close / Weekends:** Automatically displays all F&O stocks that triggered on the **most recent completed trading session** (e.g., Friday's session if viewed on a weekend), so the primary results table is always populated and actionable.
2. **Bottom Section — Past 3 Months Backtest & Historical Log (Default on Load):**
   * Directly below the current/latest session table, renders a **Chartink-style Backtest Summary & Historical Results Panel** covering the **past 3 months (~63 trading days)** of local Phase-1 JSON data.

### 1.1 Core Screening Rule (Condition 1)

For any evaluated trading day $T_0$ (whether live today, the last trading session, or a historical backtest day):

* **Target Window:** $T_0$'s **first 5-minute candle** (`09:15:00` – `09:19:59` IST).
* **Baseline Window:** All **75 five-minute candles per day** across the **previous 3 completed trading days** ($T_{-1}, T_{-2}, T_{-3} \rightarrow 3 \times 75 = 225$ five-minute candles).
  * *Example:* If $T_0$ is **Monday**, the baseline comprises all 5-minute candles (`09:15` through `15:25`) from **Friday, Thursday, and Wednesday** (skipping weekends and NSE market holidays).
* **Trigger Condition:**
  $$\text{Volume}_{T_0\,[09:15\text{–}09:19]} > \max\Big(\text{Volume}_{5\text{m}}\text{ across all 225 bars of } T_{-1}, T_{-2}, T_{-3}\Big)$$
* **Real-Time Intrabar Alerting (Live Mode):** During live market hours (`09:15–09:19`), the stock does **not** wait until `09:20:00` to trigger. The moment cumulative volume crosses the 3-day 5m peak (even at `09:16:12`), the stock immediately alerts and appears in the top table.

---

## 2. Historical 3-Month Backtest Engine (`screener1_history.py`)

Whenever the user opens **Screener 1**, the backend computes/loads both the **Latest Session Results** and the **Past 3 Months Backtest History** simultaneously.

### 2.1 How the 3-Month Historical Scan Works

1. **Default Lookback Window:** Scans the most recent **90 calendar days (~63 trading days)** available in the Phase-1 `data/1m/<SYMBOL>/*.json` shards (configurable via a Material Outlined `Backtest Days` input defaulting to `90`).
2. **Rolling 3-Day Window Evaluation:**
   * Load the last ~95 calendar days of `1m` data per stock (90 target days + 3 extra prior trading days to establish the baseline for the oldest day in the range), resample to `5m` bars anchored at `09:15 IST`, and group by trading date.
   * Slide a rolling window across every trading day $T_0$ in the past 3 months:
     * Compute `max_5m_vol_3d = max(all 5m candle volumes in T-1, T-2, T-3)`.
     * Evaluate `T0_0915_vol > max_5m_vol_3d`.
3. **Captured Metrics per Breakout Event:**
   * **Date ($T_0$)** & **Day of Week** (e.g., `2026-12-11 (Fri)`)
   * **Symbol** (e.g., `NSE:TRENT-EQ`)
   * **09:15 Candle OHLC & Bias:** `BULLISH` (`09:19 Close >= 09:15 Open`) or `BEARISH` (`09:19 Close < 09:15 Open`)
   * **09:15 Candle Volume** vs. **3-Day Peak 5m Volume** + **Peak Reference Timestamp**
   * **Breakout Ratio:** `09:15 Volume / 3-Day Peak 5m Volume` (e.g., `1.84x`)
   * **Intraday Follow-Through Metrics:**
     * **09:15 Candle % Move:** `((Close_0919 - Open_0915) / Open_0915) * 100`
     * **Rest-of-Day Move (`09:20` $\rightarrow$ `15:29` Close):** Shows whether the opening volume breakout led to continuation or reversal by market close.
4. **Performance & Caching:**
   * Vectorized Pandas evaluation across ~218 F&O stocks runs in **~2–3 seconds**.
   * Results are cached in `data/cache/screener1_3m_history.json` keyed by each stock's `latest_epoch` so subsequent page loads return in **< 50 milliseconds**.

---

## 3. Live Market Execution Engine (`09:15:00` – `09:20:00` IST)

### 3.1 Pre-Market Baseline Pre-Computation (08:45 AM – 09:10 AM IST)
1. **Identify Last 3 Completed Trading Days ($T_{-1}, T_{-2}, T_{-3}$):** Inspect actual trading dates present in the local Phase-1 JSON shards so NSE holidays are automatically skipped.
2. **Cache Today's Thresholds (`data/cache/screener1_baseline.json`):** Store `max_5m_vol_3d`, `max_5m_timestamp`, and `prev_close` for all ~218 F&O symbols in RAM.

### 3.2 Real-Time WebSocket Detection (`09:15:00` – `09:20:00` IST)
1. **WebSocket Subscription (at 09:14:30 IST):** Subscribe to all ~218 F&O equity symbols (`NSE:<SYMBOL>-EQ`) via `FyersDataSocket` in `SymbolUpdate` mode.
2. **Pre-Open Auction Volume Exclusion:** Snapshot `pre_open_vol` prior to `09:15:00` and compute `opening_5m_vol = current_vol_traded_today - pre_open_vol` so live volume matches historical `5m` candle volume rules apples-to-apples.
3. **Instant Breakout Alerting:** On every tick between `09:15:00` and `09:19:59`, the instant `opening_5m_vol > max_5m_vol_3d`, emit a `SCREENER1_BREAKOUT` event over SSE (`/api/events`) to insert the stock live into the **Top Session Table**.
4. **Post-09:20 Locking:** At `09:20:00` IST, lock the final `09:15` 5m candle results and append today's breakouts into the bottom historical dataset.

---

## 4. Chartink-Style Screener 1 UI/UX Layout (`frontend/index.html`)

Extend the Phase-1 dashboard with a top-level navigation tab (**`Data Engine`** | **`Screener 1: Opening 5m Vol`**) inheriting the exact **Light/Dark themes**, generous spacing (`28px–32px` vertical rhythm), and **Material Design 3** components, structured in a clean **top-to-bottom Chartink-style analytical flow**:

### 4.1 Rule Header & Status Strip (Top Card)
* **Human-Readable Rule Summary Banner (Chartink-style condition box):**
  * Displays the active filter logic clearly:
    `[Latest 09:15 5m Volume]  >  [Max 5m Volume across Previous 3 Trading Days (Wed, Thu, Fri)]`
  * Includes a live **Session Context Badge** (`🟢 LIVE SCANNING: Mon 14 Dec 2026 (09:17 IST)` during market open, or `📋 LAST COMPLETED SESSION: Fri 11 Dec 2026` when market is closed) + **`Re-Scan Now`** & **`Export CSV`** Material buttons.

### 4.2 Zone A (Upper Section): Current / Latest Trading Session Matches
Directly below the rule header, displays the stocks matching on **Today's Live Session** (or the **Last Completed Trading Session** if outside live market hours):

* **Section Header & Quick Filters:**
  * Title: **`Current / Latest Session Matches (Fri, 11 Dec 2026)`** + count pill (`14 Stocks Qualified`).
  * Material Filter Chips: `All (14)`, `Bullish Open`, `Bearish Open`, plus a toggle chip `Show Approaching (>80% Vol)` during live `09:15–09:19` scanning.
* **Spacious Session Results Table (`56px` Row Height, Tabular Numbers):**
  * **#** (Rank by Breakout Ratio)
  * **Symbol** (Monospace bold ticker)
  * **Trigger Time** (Exact `HH:MM:SS IST` when volume crossed the 3-day threshold)
  * **09:15 Open / Close & % Change** (e.g., `₹1,420.50 → ₹1,442.00 (+1.51%)`)
  * **Candle Bias** (`BULLISH` green pill / `BEARISH` red pill)
  * **09:15 Volume** (Current/final opening 5m volume)
  * **3-Day Max 5m Vol** (Baseline peak + hover tooltip showing exact date & 5m bar timestamp)
  * **Breakout Ratio** (Visual Material progress bar + bold `1.64x` badge)
  * **Day Follow-Through** (`09:20 → 15:29` % move, or live LTP % change during market hours)

### 4.3 Zone B (Lower Section): Chartink-Style Backtest & Past 3 Months History
Positioned directly beneath Zone A with a clean `32px` section divider, allowing you to inspect historical occurrences over the past 3 months without leaving the page:

* **1. Backtest Summary & Daily Frequency Bar Chart (Chartink-Style):**
  * **Header & Material Controls:**
    * Title: **`Backtest & Historical Occurrences (Past 3 Months / 90 Days)`**
    * Material Outlined Lookback Chips (`1M (30D)`, `3M (90D) [Default]`, `6M (180D)`, `1Y (365D)`) + Material Outlined `Min Ratio` input (`1.0x`) + `Search Symbol` input.
  * **Interactive Daily Match Count Bar Chart:**
    * A clean, responsive bar chart showing **number of F&O stocks triggered per trading day** across the past 3 months (just like Chartink's backtest history chart).
    * **Click-to-Filter Interaction:** Clicking any date bar on the chart immediately filters the historical table below to that exact trading date (with a `Clear Date Filter` chip).
  * **3-Month Summary KPI Pills:**
    * `Total Historical Triggers: 312` | `Avg Triggers / Day: 4.9` | `Bullish vs Bearish: 58% / 42%` | `Top Breakout: TRENT (3.42x)`

* **2. Paginated Historical Matches Table (`25 rows/page`):**
  * Displays all past breakout occurrences sorted newest date first (`Date`, `Symbol`, `Candle Bias`, `09:15 % Move`, `09:15 Volume`, `3-Day Max 5m Vol`, `Breakout Ratio`, and `Rest-of-Day Follow-Through %`), plus an **`Export Backtest CSV`** button.

---

## 5. Backend Additions & API Contract for Phase-2

```
backend/
├── screener1_history.py    # Rolling 3-month (90D) backtest scanner & latest-session extractor
├── screener1_baseline.py   # Pre-market 3-day max 5m volume calculator for live session
├── screener1_live.py       # Fyers WebSocket listener & instant 09:15-09:19 breakout detector
└── screener1_routes.py     # REST endpoints for latest session, 3M backtest, & CSV export
```

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/screener1/dashboard?days=90` | **Single unified endpoint called on page load.** Returns both `latest_session` (Zone A: live today or last completed trading day) and `backtest_history` (Zone B: daily chart counts + past 90 days of breakout events). |
| `GET` | `/api/screener1/live` | Lightweight polling/fallback endpoint for real-time `09:15–09:19` breakouts and approaching watchlist (`>80%`). |
| `POST` | `/api/screener1/recompute` | Forces recomputation of the 3-month historical cache and pre-market baseline from local JSON shards. |