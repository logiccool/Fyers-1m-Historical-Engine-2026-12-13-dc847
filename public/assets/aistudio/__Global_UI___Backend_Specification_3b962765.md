# Global UI & Backend Specification: Persistent Market Context Strip & Sector Heatmap

## 1. Overview & Placement
Render a compact, collapsible **Market Context Strip** directly beneath the top `<header>` on **every page/tab** of the application (`Data Sync`, `Screener 1`, `Screener 2`, `Screener 3`, `Confluence`). It provides real-time top-down context across three synchronized widgets:
1. **NSE Sector Heatmap Tiles** (Dark Green to Dark Red gradient based on `LTP vs. Today's Open` by default, with a 1-click toggle to `LTP vs. Prev Close`).
2. **Top 3 Gainer & Top 3 Loser Sector F&O Movers** (automatically surfaces the top 3 leading/lagging F&O constituents inside the 3 strongest and 3 weakest sectors).
3. **F&O Market Breadth Bar (Pre-Open vs. Live Advances/Declines)** (captures frozen `09:08 AM` pre-open breadth and compares it side-by-side against live `09:15–15:30` F&O advances/declines).

---

## 2. Backend Architecture & Data Sources (`backend/market_context.py`)

### 2.1 NSE Sector Indices Tracked (13 Core Sectors)
Subscribe to these 13 Fyers index tickers in `LiveMarketHub` (validated against `NSE_CM.csv` where index rows contain `-INDEX` in their symbol string):

| Display Label | Fyers Symbol |
| :--- | :--- |
| **NIFTY BANK** | `NSE:NIFTYBANK-INDEX` |
| **IT** | `NSE:NIFTYIT-INDEX` |
| **AUTO** | `NSE:NIFTYAUTO-INDEX` |
| **PHARMA** | `NSE:NIFTYPHARMA-INDEX` |
| **FMCG** | `NSE:NIFTYFMCG-INDEX` |
| **METAL** | `NSE:NIFTYMETAL-INDEX` |
| **ENERGY** | `NSE:NIFTYENERGY-INDEX` |
| **REALTY** | `NSE:NIFTYREALTY-INDEX` |
| **MEDIA** | `NSE:NIFTYMEDIA-INDEX` |
| **PSU BANK** | `NSE:NIFTYPSUBANK-INDEX` |
| **FIN SERVICE** | `NSE:FINNIFTY-INDEX` |
| **INFRA** | `NSE:NIFTYINFRA-INDEX` |
| **PSE** | `NSE:NIFTYPSE-INDEX` |

### 2.2 Sector Heatmap Calculation (`vs. Open` vs. `vs. Prev Close`)
For each sector index, Fyers quote/tick data provides `open_price` (today's `09:15` open), `prev_close_price`, and `ltp`:
* **Intraday Trend Mode (`mode = "OPEN"`, Default):**
  $$\text{Change \%}_{\text{Open}} = \frac{\text{LTP} - \text{Today Open}}{\text{Today Open}} \times 100$$
  *Why:* If a sector opens gap-down (`-1.2%` vs. yesterday) but rallies from `09:15` onward (`+0.8%` above today's open), it renders **Green**, alerting you immediately to intraday buying strength.
* **Overnight + Intraday Mode (`mode = "PREV_CLOSE"`):**
  $$\text{Change \%}_{\text{PrevClose}} = \frac{\text{LTP} - \text{Prev Close}}{\text{Prev Close}} \times 100$$
* **Color Gradient Scale (Dark Red $\rightarrow$ Neutral $\rightarrow$ Dark Green):**
  * `<= -2.0%`: Deep Crimson (`#7F1D1D` bg / `#FECACA` text)
  * `-1.99% to -0.75%`: Medium Red (`#B91C1C` bg / `#FFFFFF` text)
  * `-0.74% to -0.15%`: Soft Coral (`#EF4444` bg / `#FFFFFF` text)
  * `-0.14% to +0.14%`: Neutral Slate (`#334155` dark / `#E2E8F0` light)
  * `+0.15% to +0.74%`: Soft Emerald (`#10B981` bg / `#FFFFFF` text)
  * `+0.75% to +1.99%`: Medium Green (`#15803D` bg / `#FFFFFF` text)
  * `>= +2.0%`: Deep Forest Green (`#14532D` bg / `#BBF7D0` text)

### 2.3 Static Sector-to-F&O Stock Mapping (`backend/data/fno_sector_map.json`)
Maintain a clean JSON dictionary mapping each of the 13 NSE sector keys to its constituent F&O stock symbols:
```json
{
  "NIFTYBANK": ["HDFCBANK", "ICICIBANK", "SBIN", "AXISBANK", "KOTAKBANK", "INDUSINDBK", "BANKBARODA", "PNB", "AUBANK", "FEDERALBNK", "IDFCFIRSTB"],
  "NIFTYIT": ["TCS", "INFY", "HCLTECH", "WIPRO", "TECHM", "LTIM", "PERSISTENT", "COFORGE", "MPHASIS"],
  "NIFTYAUTO": ["M&M", "MARUTI", "TMPV", "BAJAJ-AUTO", "EICHERMOT", "TVSMOTOR", "HEROMOTOCO", "ASHOKLEY", "BHARATFORG", "MOTHERSON", "BALKRISIND"],
  "NIFTYPHARMA": ["SUNPHARMA", "CIPLA", "DRREDDY", "DIVISLAB", "LUPIN", "AUROPHARMA", "TORNTPHARM", "ZYDUSLIFE", "ALKEM", "BIOCON", "GLENMARK"],
  "NIFTYFMCG": ["ITC", "HINDUNILVR", "NESTLEIND", "BRITANNIA", "TATACONSUM", "GODREJCP", "DABUR", "MARICO", "COLPAL", "UBL", "UNITDSPR"],
  "NIFTYMETAL": ["TATASTEEL", "HINDALCO", "JSWSTEEL", "VEDL", "JINDALSTEL", "NMDC", "SAIL", "NATIONALUM", "HINDCOPPER", "ADANIENT"],
  "NIFTYENERGY": ["RELIANCE", "NTPC", "ONGC", "POWERGRID", "COALINDIA", "BPCL", "IOC", "GAIL", "TATAPOWER", "ADANIGREEN", "NHPC"],
  "NIFTYREALTY": ["DLF", "LODHA", "GODREJPROP", "OBEROIRLTY", "PRESTIGE", "PHOENIXLTD"],
  "NIFTYMEDIA": ["ZEEL", "SUNTV", "PVRINOX"],
  "NIFTYPSUBANK": ["SBIN", "BANKBARODA", "PNB", "CANBK", "UNIONBANK", "INDIANB"],
  "FINNIFTY": ["HDFCBANK", "ICICIBANK", "SBIN", "BAJFINANCE", "BAJAJFINSV", "AXISBANK", "KOTAKBANK", "SBILIFE", "HDFCLIFE", "CHOLAFIN", "SHRIRAMFIN", "PFC", "RECLTD"],
  "NIFTYINFRA": ["LT", "BHARTIARTL", "ULTRACEMCO", "GRASIM", "ADANIPORTS", "INDIGO", "SIEMENS", "ABB", "CUMMINSIND", "BEL", "HAL"],
  "NIFTYPSE": ["NTPC", "ONGC", "POWERGRID", "COALINDIA", "BEL", "HAL", "BHEL", "IRCTC", "RVNL", "MAZDOCK", "OIL"]
}


(Automatically filter each sector list at startup against the active Phase-1 F&O universe so any excluded F&O stock is ignored without manual edits.)

Top 3 Gainer & Top 3 Loser Sectors Logic:

Sort the 13 sectors dynamically using the active toggle (vs. Today Open or vs. Prev Close).

Pick the Top 3 Strongest Sectors (rank 1–3) and Top 3 Weakest Sectors (rank 11–13).

Within each of those 6 sectors, rank its active F&O constituent stocks using the same active baseline (LTP vs. Open or LTP vs. Prev Close) and return the top 3 advancing F&O stocks (for gainer sectors) and top 3 declining F&O stocks (for loser sectors).

2.4 F&O Advances & Declines (Pre-Open vs. Live Breadth)
Track breadth across all active F&O stocks:

Pre-Open Breadth Snapshot (09:08:00 – 09:14:59 IST):

Between 09:08 AM and 09:14 AM IST (after NSE pre-open price discovery settles), fetch batch quotes for all F&O stocks (~5 REST calls) and freeze the Pre-Open Breadth in data/breadth_cache.json:

preopen_advances: count where preopen_iep > prev_close

preopen_declines: count where preopen_iep < prev_close

preopen_unchanged: count where preopen_iep == prev_close

This snapshot stays frozen for the entire session so you can compare how the market opened vs. how it is behaving right now.

Live F&O Breadth (09:15:00 – 15:30:00 IST):

Continuously updated from LiveMarketHub across all F&O symbols:

live_vs_prev: Advances / Declines / Unchanged relative to prev_close (standard NSE A/D).

live_vs_open: Advances / Declines / Unchanged relative to today_open (intraday recovery/fade breadth—showing how many F&O stocks are trading above their own 09:15 open).


from datetime import datetime
from typing import Dict, List, Literal
import json
from pathlib import Path
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")

SECTOR_SYMBOLS: Dict[str, str] = {
    "NIFTYBANK": "NSE:NIFTYBANK-INDEX",
    "NIFTYIT": "NSE:NIFTYIT-INDEX",
    "NIFTYAUTO": "NSE:NIFTYAUTO-INDEX",
    "NIFTYPHARMA": "NSE:NIFTYPHARMA-INDEX",
    "NIFTYFMCG": "NSE:NIFTYFMCG-INDEX",
    "NIFTYMETAL": "NSE:NIFTYMETAL-INDEX",
    "NIFTYENERGY": "NSE:NIFTYENERGY-INDEX",
    "NIFTYREALTY": "NSE:NIFTYREALTY-INDEX",
    "NIFTYMEDIA": "NSE:NIFTYMEDIA-INDEX",
    "NIFTYPSUBANK": "NSE:NIFTYPSUBANK-INDEX",
    "FINNIFTY": "NSE:FINNIFTY-INDEX",
    "NIFTYINFRA": "NSE:NIFTYINFRA-INDEX",
    "NIFTYPSE": "NSE:NIFTYPSE-INDEX",
}

SECTOR_LABELS: Dict[str, str] = {
    "NIFTYBANK": "NIFTY BANK",
    "NIFTYIT": "IT",
    "NIFTYAUTO": "AUTO",
    "NIFTYPHARMA": "PHARMA",
    "NIFTYFMCG": "FMCG",
    "NIFTYMETAL": "METAL",
    "NIFTYENERGY": "ENERGY",
    "NIFTYREALTY": "REALTY",
    "NIFTYMEDIA": "MEDIA",
    "NIFTYPSUBANK": "PSU BANK",
    "FINNIFTY": "FIN SERVICE",
    "NIFTYINFRA": "INFRA",
    "NIFTYPSE": "PSE",
}


class MarketContextEngine:
    def __init__(self, sector_map_path: Path, breadth_cache_path: Path, active_fno_symbols: set[str]):
        self.breadth_cache_path = breadth_cache_path
        self.active_fno = active_fno_symbols
        raw_map = json.loads(sector_map_path.read_text(encoding="utf-8"))
        self.sector_map: Dict[str, List[str]] = {
            sec: [s for s in syms if s in self.active_fno]
            for sec, syms in raw_map.items()
        }
        self.quotes: Dict[str, dict] = {}
        self.preopen_snapshot: dict = self._load_today_preopen()

    def _load_today_preopen(self) -> dict:
        today_str = datetime.now(IST).strftime("%Y-%m-%d")
        if self.breadth_cache_path.exists():
            data = json.loads(self.breadth_cache_path.read_text(encoding="utf-8"))
            if data.get("date") == today_str:
                return data
        return {"date": today_str, "advances": 0, "declines": 0, "unchanged": 0, "captured_at": None}

    def update_quote(self, clean_symbol: str, ltp: float, open_price: float, prev_close: float) -> None:
        if not ltp or not prev_close:
            return
        effective_open = open_price if open_price and open_price > 0 else prev_close
        chg_open_pct = ((ltp - effective_open) / effective_open) * 100.0
        chg_prev_pct = ((ltp - prev_close) / prev_close) * 100.0
        self.quotes[clean_symbol] = {
            "ltp": round(ltp, 2),
            "open": round(effective_open, 2),
            "prev_close": round(prev_close, 2),
            "chg_open_pct": round(chg_open_pct, 2),
            "chg_prev_pct": round(chg_prev_pct, 2),
        }

    def maybe_capture_preopen_breadth(self) -> None:
        now = datetime.now(IST)
        if self.preopen_snapshot.get("captured_at"):
            return
        if not (now.hour == 9 and 8 <= now.minute <= 14):
            return
        adv = dec = unch = 0
        for sym in self.active_fno:
            q = self.quotes.get(sym)
            if not q:
                continue
            if q["ltp"] > q["prev_close"]:
                adv += 1
            elif q["ltp"] < q["prev_close"]:
                dec += 1
            else:
                unch += 1
        if adv + dec + unch > 0:
            self.preopen_snapshot = {
                "date": now.strftime("%Y-%m-%d"),
                "advances": adv,
                "declines": dec,
                "unchanged": unch,
                "captured_at": now.strftime("%H:%M:%S"),
            }
            tmp = self.breadth_cache_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.preopen_snapshot), encoding="utf-8")
            tmp.replace(self.breadth_cache_path)

    def build_payload(self) -> dict:
        sectors = []
        for key in SECTOR_SYMBOLS:
            q = self.quotes.get(key)
            if not q:
                continue
            sectors.append({
                "key": key,
                "label": SECTOR_LABELS[key],
                **q,
            })

        def rank_sectors(metric: Literal["chg_open_pct", "chg_prev_pct"]):
            ordered = sorted(sectors, key=lambda x: x[metric], reverse=True)
            gainers = []
            for sec in ordered[:3]:
                constituents = [
                    {"symbol": sym, **self.quotes[sym]}
                    for sym in self.sector_map.get(sec["key"], [])
                    if sym in self.quotes
                ]
                constituents.sort(key=lambda x: x[metric], reverse=True)
                gainers.append({
                    "sector": sec["label"],
                    "key": sec["key"],
                    "chg_open_pct": sec["chg_open_pct"],
                    "chg_prev_pct": sec["chg_prev_pct"],
                    "stocks": constituents[:3],
                })

            losers = []
            for sec in reversed(ordered[-3:]):
                constituents = [
                    {"symbol": sym, **self.quotes[sym]}
                    for sym in self.sector_map.get(sec["key"], [])
                    if sym in self.quotes
                ]
                constituents.sort(key=lambda x: x[metric])
                losers.append({
                    "sector": sec["label"],
                    "key": sec["key"],
                    "chg_open_pct": sec["chg_open_pct"],
                    "chg_prev_pct": sec["chg_prev_pct"],
                    "stocks": constituents[:3],
                })
            return gainers, losers

        gainers_open, losers_open = rank_sectors("chg_open_pct")
        gainers_prev, losers_prev = rank_sectors("chg_prev_pct")

        adv_prev = dec_prev = unch_prev = 0
        adv_open = dec_open = unch_open = 0
        for sym in self.active_fno:
            q = self.quotes.get(sym)
            if not q:
                continue
            if q["ltp"] > q["prev_close"]:
                adv_prev += 1
            elif q["ltp"] < q["prev_close"]:
                dec_prev += 1
            else:
                unch_prev += 1

            if q["ltp"] > q["open"]:
                adv_open += 1
            elif q["ltp"] < q["open"]:
                dec_open += 1
            else:
                unch_open += 1

        return {
            "timestamp": datetime.now(IST).isoformat(),
            "sectors": sectors,
            "by_open": {"top_gainers": gainers_open, "top_losers": losers_open},
            "by_prev_close": {"top_gainers": gainers_prev, "top_losers": losers_prev},
            "breadth": {
                "total_fno": len(self.active_fno),
                "pre_open": self.preopen_snapshot,
                "live_vs_prev": {"advances": adv_prev, "declines": dec_prev, "unchanged": unch_prev},
                "live_vs_open": {"advances": adv_open, "declines": dec_open, "unchanged": unch_open},
            },
        }


4. API & SSE Contract (backend/main.py)
4.1 REST Endpoint
GET /api/market-context — Returns the latest MarketContextEngine.build_payload() snapshot immediately on page load so all tiles, sector movers, and breadth bars hydrate in < 10 ms.

4.2 Real-Time SSE Event (event: market_context_update)
Pushed every 2–3 seconds over /api/stream during market hours (09:08–15:30 IST), updating tiles and breadth meters without page reload.

5. UI / UX Layout & Material 3 Integration (frontend/index.html)
Place <section id="market-context-strip"> directly beneath <header> inside index.html so it remains persistent across every tab (with a compact chevron toggle to collapse/expand):


Interaction & Styling Rules
Instant Client-Side Toggle: Because build_payload() delivers both chg_open_pct and chg_prev_pct (and both by_open and by_prev_close rankings), clicking [ vs Today's Open ] or [ vs Prev Close ] switches all tile colors, percentages, top/bottom 3 sectors, and live F&O breadth immediately in JavaScript with zero server latency, and persists the preference in localStorage.

Sector Cross-Filtering: Clicking any sector tile in #sector-heatmap-grid filters the active screener table below to F&O stocks belonging to that sector (with a clear "Sector: METAL ×" Material 3 filter chip to reset).

Stock Quick-Inspect: Clicking any F&O stock chip inside Top 3 Gainer Sectors or Top 3 Loser Sectors highlights that stock in the active screener or opens its intraday stats drawer.

Dual Theme Compatibility: Neutral tiles (-0.14% to +0.14%) adapt automatically to Light (#E2E8F0 bg / #1E293B text) and Dark (#334155 bg / #F8FAFC text) theme CSS variables, while green/red gradient tiles keep high-contrast legible typography in both themes.