export type CandleBias = 'BULLISH' | 'BEARISH';

export type SessionMode = 'LIVE_OPEN' | 'POST_OPEN_LOCKED' | 'LAST_COMPLETED_SESSION';

export interface FiveMinBar {
  dateKey: string; // YYYY-MM-DD (IST)
  bucketEpoch: number; // Start epoch of 5m bar (e.g., 09:15:00 IST)
  bucketMinuteOfDay: number; // Minutes since 00:00 IST (e.g., 555 for 09:15)
  timeLabel: string; // "HH:MM IST"
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Screener1BreakoutEvent {
  id: string;
  dateKey: string; // YYYY-MM-DD
  dayLabel: string; // e.g. "Fri, 11 Dec 2026"
  symbol: string;
  underlying: string;
  name: string;
  lotSize: number;
  triggerTime: string; // e.g. "09:17:00 IST" or "09:16:12 IST"
  open0915: number;
  high0915: number;
  low0915: number;
  close0915: number;
  candleChangePct: number;
  bias: CandleBias;
  volume0915: number;
  maxVol3d: number;
  maxVol3dDate: string; // YYYY-MM-DD of baseline peak
  maxVol3dTime: string; // "HH:MM IST" of baseline peak
  breakoutRatio: number; // volume0915 / maxVol3d
  baselineDates: [string, string, string]; // [T-3, T-2, T-1]
  open0920: number | null;
  close1529: number | null;
  followThroughPct: number | null;
  ltp?: number;
  isLive?: boolean;
}

export interface Screener1ApproachingItem {
  symbol: string;
  underlying: string;
  name: string;
  ltp: number;
  open0915: number;
  candleChangePct: number;
  currentVol0915: number;
  maxVol3d: number;
  maxVol3dDate: string;
  maxVol3dTime: string;
  progressRatio: number; // 0.80 .. 1.00
  updatedAt: string;
}

export interface Screener1DailyChartPoint {
  dateKey: string;
  dayLabel: string;
  shortLabel: string; // e.g. "11 Dec"
  totalTriggers: number;
  bullishCount: number;
  bearishCount: number;
  topSymbol: string | null;
  topRatio: number | null;
}

export interface Screener1BaselineEntry {
  symbol: string;
  underlying: string;
  name: string;
  lot_size: number;
  baseline_dates: [string, string, string];
  max_5m_vol_3d: number;
  max_5m_date: string;
  max_5m_time: string;
  prev_close: number | null;
}

export interface Screener1BaselineCache {
  computed_at: string;
  reference_dates: string[];
  entries: Record<string, Screener1BaselineEntry>;
}

export interface Screener1DashboardPayload {
  generated_at: string;
  backtest_days: number;
  universe_total: number;
  universe_synced: number;
  latest_session: {
    mode: SessionMode;
    date_key: string | null;
    date_label: string;
    baseline_dates: string[];
    is_live_streaming: boolean;
    socket_connected: boolean;
    live_tick_count: number;
    matches: Screener1BreakoutEvent[];
    approaching: Screener1ApproachingItem[];
  };
  backtest_history: {
    days: number;
    trading_days_evaluated: number;
    total_triggers: number;
    avg_triggers_per_day: number;
    bullish_pct: number;
    bearish_pct: number;
    top_breakout: {
      symbol: string;
      underlying: string;
      ratio: number;
      dateKey: string;
    } | null;
    daily_chart: Screener1DailyChartPoint[];
    events: Screener1BreakoutEvent[];
  };
}
