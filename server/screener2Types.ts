import type { CandleBias, SessionMode } from './screener1Types.ts';

/**
 * Lightweight pre-computed summary for a single (symbol, trading_day) opening 15m window (09:15-09:29 IST).
 * Stored in data/cache/screener2_15m_matrix.json for sub-5ms dynamic threshold filtering.
 */
export interface Screener2MatrixRow {
  dateKey: string;
  symbol: string;
  underlying: string;
  name: string;
  lotSize: number;
  open0915: number;
  close0929: number;
  candleChangePct: number;
  bias: CandleBias;
  volume15m: number;
  turnoverCr: number;
  followThroughPct: number | null;
}

export interface Screener2MatrixCache {
  fingerprint: string;
  generated_at: string;
  universe_total: number;
  universe_synced: number;
  latest_global_epoch: number;
  evaluated_dates: string[];
  rows: Screener2MatrixRow[];
}

export interface Screener2BreakoutEvent {
  id: string;
  dateKey: string;
  dayLabel: string;
  symbol: string;
  underlying: string;
  name: string;
  lotSize: number;
  triggerTime: string;
  open0915: number;
  close0929: number;
  candleChangePct: number;
  bias: CandleBias;
  volume15m: number;
  turnoverCr: number;
  thresholdRatio: number;
  followThroughPct: number | null;
  ltp?: number;
  isLive?: boolean;
}

export interface Screener2ApproachingItem {
  symbol: string;
  underlying: string;
  name: string;
  ltp: number;
  open0915: number;
  candleChangePct: number;
  currentVol15m: number;
  currentTurnoverCr: number;
  thresholdCr: number;
  progressRatio: number;
  updatedAt: string;
}

export interface Screener2DailyChartPoint {
  dateKey: string;
  dayLabel: string;
  shortLabel: string;
  totalTriggers: number;
  bullishCount: number;
  bearishCount: number;
  topSymbol: string | null;
  topTurnoverCr: number | null;
}

export interface Screener2DashboardPayload {
  generated_at: string;
  min_turnover_cr: number;
  backtest_days: number;
  universe_total: number;
  universe_synced: number;
  latest_session: {
    mode: SessionMode;
    date_key: string | null;
    date_label: string;
    is_live_streaming: boolean;
    socket_connected: boolean;
    live_tick_count: number;
    matches: Screener2BreakoutEvent[];
    approaching: Screener2ApproachingItem[];
  };
  backtest_history: {
    days: number;
    trading_days_evaluated: number;
    total_triggers: number;
    avg_triggers_per_day: number;
    bullish_pct: number;
    bearish_pct: number;
    highest_turnover: {
      symbol: string;
      underlying: string;
      turnoverCr: number;
      dateKey: string;
    } | null;
    daily_chart: Screener2DailyChartPoint[];
    events: Screener2BreakoutEvent[];
  };
}
