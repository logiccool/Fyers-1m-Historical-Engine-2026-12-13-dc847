# Phase-2C Specification: Screener 3 — Daily 20-Day High Momentum Breakout

## 1. Plain-English Summary of Chartink Filter Conditions

From the Chartink filter rules shown in the reference screenshot, **Screener 3** scans the **NSE F&O Cash Equity universe** (`NSE:<SYMBOL>-EQ`) on the **Daily (`1D`) timeframe** (resampled cleanly from Phase-1 `1m` JSON shards + live session ticks) for stocks exhibiting a **20-day price breakout with strong daily momentum and institutional turnover**. *(Note: Because the universe is strictly restricted to NSE F&O stocks, no market capitalization filter is needed.)*

A stock qualifies when **ALL** active conditions are true simultaneously:

1. **20-Day High Breakout (Active):**

   * **Plain English:** Today's Daily Close (or current LTP during live market hours) must be strictly greater than the **highest intraday High recorded over the previous 20 completed trading days** (excluding today).

   * **Formula:** $\text{Close}_{0} > \max\big(\text{High}_{-1}, \text{High}_{-2}, \dots, \text{High}_{-20}\big)$

2. **Strong Daily Momentum — RSI(9) > 60 *(Toggled OFF in Screenshot)*:**

   * **Plain English:** The 9-period Wilder's Relative Strength Index on Daily closes is above `60` ($\text{RSI}_9 > 60$).

   * **UI/Logic Note:** Notice in the Chartink screenshot that the toggle switch on `Daily Rsi(9) > 60` (and `1 day ago Volume < 2 days ago Volume`) is **gray/disabled**, whereas the active filters have **green/active** toggles. Screener 3 exposes **individual Material 3 toggle switches** for these conditions—matching the screenshot's exact active/inactive defaults while letting you flip `RSI(9) > 60` or `Prior-Day Volume Contraction` ON anytime with one click.

3. **Prior-Day Volume Contraction / Dry-Up *(Toggled OFF by Default per Screenshot)*:**

   * **Plain English:** Yesterday's trading volume ($T_{-1}$) was strictly less than the day before yesterday's trading volume ($T_{-2}$), indicating a quiet consolidation day right before today's breakout.

   * **Formula:** $\text{Volume}_{-1} < \text{Volume}_{-2}$

4. **Minimum +2% Daily Price Gain (Active):**

   * **Plain English:** Today's Close (or live LTP) is at least **2% higher** than yesterday's Daily Close.

   * **Formula:** $\text{Close}_{0} > \text{Close}_{-1} \times 1.02$

5. **Close Above Yesterday's High (Active):**

   * **Plain English:** Today's Close (or live LTP) is strictly above yesterday's intraday High. *(Note: Mathematically redundant whenever Condition 1 is active since yesterday's High is part of the 20-day High, but kept explicitly in the rule engine so toggling rules individually works accurately.)*

   * **Formula:** $\text{Close}_{0} > \text{High}_{-1}$

6. **Minimum Daily Turnover of ₹20 Crores (Active):**

   * **Plain English:** Today's total traded value (`Daily Close × Daily Volume`, or `ATP × Today's Volume` intraday) must exceed **₹20,00,00,000 (₹20 Crores)**.

   * **Formula:** $\text{Close}_{0} \times \text{Volume}_{0} > 200,000,000$ (configurable in ₹ Crores, default `20.0 Cr`).

## 2. Historical & Live Computation Engine (`screener3_engine.py`)

### 2.1 Resampling Phase-1 `1m` JSON Shards into Daily (`1D`) Bars

* Load each F&O stock's `data/1m/<SYMBOL>/*.json` shards (requiring at least **30 trading days** of history—20 days for the breakout lookback plus warm-up bars for `RSI(9)`).

* Filter timestamps strictly to NSE regular market hours (`09:15:00` – `15:29:00` IST) and aggregate by trading date:

  * `Open` = first `1m` open (`09:15`)

  * `High` = max `1m` high

  * `Low` = min `1m` low

  * `Close` = last `1m` close (`15:29`)

  * `Volume` = sum of `1m` volumes

  * `Turnover_Cr` = $(\text{Close} \times \text{Volume}) / 10^7$ (matching Chartink's `Daily Close * Daily Volume` formula exactly)

* Compute **Wilder's 9-period RSI (`RSI_9`)** on the Daily `Close` series using standard Wilder smoothing ($\alpha = 1/9$).

* Cache the resulting Daily OHLCV + indicator matrix in `data/cache/screener3_daily_matrix.json` (< 3 MB across \~218 F&O stocks) for sub-10ms filtering and 3-month backtesting.

### 2.2 Live Intraday Evaluation (`09:15:00` – `15:30:00` IST)

Unlike Screeners 1 and 2 (which operate only in the opening 5m/15m windows), **Screener 3 evaluates continuously throughout the entire trading session (`09:15` to `15:30` IST)**:

1. **Pre-Market Baseline (`08:45 AM` IST):** Pre-compute each stock's static historical values from completed days:

   * `prev_20d_high` = $\max(\text{High}_{-1} \dots \text{High}_{-20})$

   * `prev_close` = $\text{Close}_{-1}$

   * `prev_high` = $\text{High}_{-1}$

   * `vol_t_minus_1` & `vol_t_minus_2`

   * Historical close series for real-time `RSI(9)` calculation using live `LTP` as the current bar's close.

2. **Real-Time Tick Evaluation via `LiveMarketHub`:**

   * On incoming ticks from the shared Fyers live feed, evaluate:

     * `LTP > prev_20d_high`

     * `LTP > prev_close * 1.02`

     * `LTP > prev_high`

     * `(LTP * vol_traded_today) > (min_daily_turnover_cr * 10_000_000)`

     * Plus `live_rsi_9 > rsi_threshold` and `vol_t_minus_1 < vol_t_minus_2` *only if* their respective toggles are enabled.

   * **Instant Alerting & Dynamic Exit:** As soon as a stock satisfies all active conditions, emit `SCREENER3_BREAKOUT` over SSE (`/api/events`). If a stock later pulls back below `prev_20d_high` or `+2%` intraday, update its status cleanly (`ACTIVE` vs. `SLIPPED_BELOW`).

### 2.3 Default 3-Month Backtest Engine (`90 Days`)

* Just like Screeners 1 and 2, opening Screener 3 automatically runs a rolling **90-calendar-day (\~63 trading days)** historical scan across the cached Daily matrix.

* For each historical breakout date $T_0$, also compute **Next-Day Return (**$T_{+1}$ **Close %)** and **5-Day Swing Return (**$T_{+5}$ **Close %)** so you can evaluate multi-day follow-through on 20-day breakouts.

## 3. Chartink-Style Screener 3 UI/UX Layout (`frontend/index.html`)

Inherits the **Light/Dark theme tokens**, generous spacing (`28px–32px` gaps), and **Material Design 3** components:

### 3.1 Interactive Chartink-Style Rule Builder Card (Top Section)

* Mirrors the visual clarity of the Chartink filter list in your screenshot, enhanced with Material Design 3 switches and inline numeric inputs:

  * `[ON ]` **Daily Close** `>` **1 day ago Max(** `[ 20 ]` **, Daily High)** *(editable lookback days, default `20`)*

  * `[OFF]` **Daily RSI(** `[ 9 ]` **)** `>` `[ 60 ]` *(Material switch OFF by default to match screenshot; toggle ON anytime)*

  * `[OFF]` **1 day ago Volume** `<` **2 days ago Volume** *(Material switch OFF by default to match screenshot; toggle ON anytime)*

  * `[ON ]` **Daily Close** `>` **1 day ago Close ×** `[ 1.02 ]` *(i.e. `+2.0%` min gain)*

  * `[ON ]` **Daily Close** `>` **1 day ago High**

  * `[ON ]` **Daily Turnover (Close × Vol)** `>` `₹` `[ 20 ]` **Crores**

* **Action Bar:** **`Apply & Re-Scan`** Material Filled button + **`Reset to Screenshot Defaults`** button + **`Export CSV`**.

### 3.2 Zone A (Upper Table): Current / Latest Trading Session Matches

* **Header:** **`Current / Latest Session Breakouts`** + Session Badge (`🟢 LIVE INTRADAY` or `📋 LAST SESSION: Fri, 11 Dec 2026`) + match counter.

* **Spacious Table Columns (`56px` Row Height, Tabular Numbers):**

  * **#** | **Symbol** | **LTP / Close** | **% Change (1D)** (e.g., `+3.85%`) | **20-Day High Level** & **% Above 20D High** (e.g., `₹1,840.00 (+1.42%)`) | **RSI(9)** (shown even when filter is toggled off for context) | **Daily Volume** & **Vol Ratio vs T-1** | **Daily Turnover (₹ Cr)** (e.g., `₹68.4 Cr`) | **Trigger Time**.

### 3.3 Zone B (Lower Section): Chartink-Style 3-Month Backtest History

* **Daily Breakout Frequency Bar Chart:** Interactive bar chart showing qualifying F&O stocks per day over the past `90 days` (`1M`, `3M [Default]`, `6M`, `1Y` Material chips). Clicking any bar filters the table below to that date.

* **3-Month Summary KPIs:** `Total 20D Breakouts` | `Avg / Day` | `Avg Next-Day (T+1) Gain %` | `Avg 5-Day (T+5) Gain %`.

* **Paginated Historical Table (`25 rows/page`):** `Date`, `Symbol`, `Close`, `1D % Gain`, `20D High`, `RSI(9)`, `Daily Turnover (₹ Cr)`, `T+1 Return %`, `T+5 Return %`.

## 4. Full-Stack Integration Instructions (Connecting Screener 3 Everywhere)

> **Instructions for the AI Implementation Agent:**
> Follow this integration blueprint to wire Screener 3 cleanly into the Phase-1 data pipeline, the shared `LiveMarketHub` live feed dispatcher, persistent configuration, and the multi-tab frontend.

### 4.1 Directory & File Additions

```
backend/
├── main.py                  # [UPDATE] Mount screener3_routes, build/load daily matrix on startup, wire LiveMarketHub
├── config.py                # [UPDATE] Persist `screener3_rules` object inside `data/config/screener_config.json`
├── fetcher.py               # [UPDATE] Call `screener3_engine.rebuild_daily_matrix()` after Phase-1 historical sync
├── live_market_hub.py       # [UPDATE] Dispatch ticks across the full session (09:15–15:30 IST) to Screener 3
├── screener3_engine.py      # [NEW] 1m-to-1D resampler, Wilder RSI(9), rule evaluator, & 3M backtest scanner
├── screener3_live.py        # [NEW] Full-day real-time breakout monitor & SSE alert emitter
└── screener3_routes.py      # [NEW] REST API endpoints for Screener 3 dashboard, rule updates, & CSV export
frontend/
└── index.html               # [UPDATE] Add "Screener 3: 20D Breakout" navigation tab, interactive rule switches, & SSE handlers
```

### 4.2 Backend Integration Checklist

1. **Persistent Rule Configuration (`backend/config.py` & `data/config/screener_config.json`):**

   * Store a `"screener3_rules"` dictionary in `screener_config.json` initialized to match the screenshot (with no market-cap rule since the universe is F&O-only):

     ```json
     "screener3_rules": {
       "high_lookback_days": 20,
       "enable_20d_high": true,
       "enable_rsi": false,
       "rsi_period": 9,
       "rsi_min": 60,
       "enable_vol_contraction": false,
       "enable_min_gain": true,
       "min_gain_multiplier": 1.02,
       "enable_prev_high": true,
       "enable_min_turnover": true,
       "min_turnover_cr": 20.0
     }
     ```

2. **Startup & Post-Sync Cache Hooks (`backend/main.py` & `backend/fetcher.py`):**

   * On FastAPI `lifespan` startup, load `data/cache/screener3_daily_matrix.json` (or build it automatically from `data/1m/` if missing).

   * After any Phase-1 historical sync or daily incremental update finishes in `fetcher.py`, invoke `screener3_engine.rebuild_daily_matrix()` alongside Screeners 1 and 2 so Daily bars and `RSI(9)` values stay current.

3. **Shared `LiveMarketHub` Time-Window Routing (`backend/live_market_hub.py`):**

   * Ensure `LiveMarketHub` routes incoming ticks across the session according to market phase:

     * `09:15:00` – `09:19:59` IST $\rightarrow$ Screener 1 + Screener 2 + **Screener 3**

     * `09:20:00` – `09:29:59` IST $\rightarrow$ Screener 2 + **Screener 3**

     * `09:30:00` – `15:30:00` IST $\rightarrow$ **Screener 3** (active all day until market close)

4. **SSE Stream Events (`GET /api/events` in `backend/main.py`):**

   * Emit `event: screener3_breakout` whenever a stock newly satisfies all active Screener 3 rules during live hours, and `event: screener3_update` (throttled every `2s`) with updated LTP, `% Gain`, `RSI(9)`, and `Daily Turnover (₹ Cr)` for qualifying stocks.

5. **REST Endpoints (`backend/screener3_routes.py`):**

   * `GET /api/screener3/dashboard?days=90` — Returns active rules, Zone A (`latest_session` matches), and Zone B (`backtest_history` + daily bar chart counts).

   * `PUT /api/screener3/rules` — Updates any toggle switch or numeric parameter in `screener3_rules`, persists to `screener_config.json`, re-evaluates live + 3M backtest results in `< 15 ms`, and returns the updated payload.

   * `GET /api/screener3/export?scope=session|backtest&days=90` — Downloads `.csv` results.

### 4.3 Frontend Integration Checklist (`frontend/index.html`)

1. **Top Navigation Bar:**

   * Add a fourth Material navigation tab pill: **`Screener 3: 20D Breakout`** with a live match badge count so all four workspaces (**`Data Engine`**, **`Screener 1: 5m Vol`**, **`Screener 2: 15m Turnover`**, **`Screener 3: 20D Breakout`**) sit cleanly in one unified header.

2. **Interactive Rule Toggles:**

   * Wire each Material 3 switch (`enable_rsi`, `enable_vol_contraction`, etc.) and numeric field (`20` days, `1.02` gain, `20` Cr turnover) to `PUT /api/screener3/rules` so toggling `RSI(9) > 60` ON immediately refreshes both the Current Session table and the 3-Month Backtest chart.

3. **Unified SSE Listener:**

   * Register `eventSource.addEventListener('screener3_breakout', ...)` in the shared `EventSource('/api/events')` client to update the tab badge and highlight new live breakouts automatically.

## 5. Acceptance Criteria (Definition of Done)

1. **Exact Rule Fidelity:** Default active/inactive toggles match the Chartink screenshot (`20D High`, `+2% Gain`, `> Prev High`, `> ₹20 Cr Turnover` ON; `RSI(9) > 60` and `Vol[-1] < Vol[-2]` OFF) with no market-cap filter, and can be toggled live in the UI.

2. **Accurate 1m → 1D Aggregation:** Resampled Daily OHLCV and Wilder `RSI(9)` values match standard NSE daily charts with zero pre-open/post-close distortion.

3. **Full-Session Real-Time Scanning:** Continuously monitors all \~218 F&O stocks from `09:15` to `15:30` IST over the shared `LiveMarketHub` feed.

4. **Instant 3-Month Backtest:** Displays the Chartink-style 90-day daily match bar chart and paginated historical breakout table with `T+1` and `T+5` forward returns.