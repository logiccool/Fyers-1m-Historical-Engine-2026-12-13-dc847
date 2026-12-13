import type { SessionMode } from './screener1Types.ts';

export interface Screener3RulesConfig {
  high_lookback_days: number;
  enable_20d_high: boolean;
  enable_rsi: boolean;
  rsi_period: number;
  rsi_min: number;
  enable_vol_contraction: boolean;
  enable_min_gain: boolean;
  min_gain_multiplier: number;
  enable_prev_high: boolean;
  enable_min_turnover: boolean;
  min_turnover_cr: number;
}

export type Screener3LiveStatus = 'ACTIVE' | 'SLIPPED_BELOW';

export interface DailyOhlcvBar {
  dateKey: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  turnoverCr: number;
  first15mClose: number;
  first15mVolume: number;
  first15mTurnoverCr: number;
  first15mMaxTurnoverCr: number;
}

export interface Screener3SymbolSeries {
  symbol: string;
  underlying: string;
  name: string;
  lotSize: number;
  bars: DailyOhlcvBar[];
}

export interface Screener3DailyCache {
  fingerprint: string;
  generated_at: string;
  universe_total: number;
  universe_synced: number;
  latest_global_epoch: number;
  evaluated_dates: string[];
  series: Screener3SymbolSeries[];
}

export interface Screener3BreakoutEvent {
  id: string;
  dateKey: string;
  dayLabel: string;
  symbol: string;
  underlying: string;
  name: string;
  lotSize: number;
  triggerTime: string;
  triggerPrice?: number;
  close: number;
  prevClose: number;
  change1dPct: number;
  highLookbackLevel: number;
  pctAboveHighLookback: number;
  rsiValue: number | null;
  volume: number;
  prevVolume: number | null;
  volumeRatio: number | null;
  turnoverCr: number;
  first15mClose?: number;
  first15mTurnoverCr?: number;
  first15mVolume?: number;
  t1ReturnPct: number | null;
  t5ReturnPct: number | null;
  ltp?: number;
  isLive?: boolean;
  liveStatus?: Screener3LiveStatus;
}

export interface Screener3DailyChartPoint {
  dateKey: string;
  dayLabel: string;
  shortLabel: string;
  totalTriggers: number;
  topSymbol: string | null;
  topTurnoverCr: number | null;
}

export interface Screener3DashboardPayload {
  generated_at: string;
  rules: Screener3RulesConfig;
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
    matches: Screener3BreakoutEvent[];
  };
  backtest_history: {
    days: number;
    trading_days_evaluated: number;
    total_triggers: number;
    avg_triggers_per_day: number;
    avg_t1_return_pct: number | null;
    avg_t5_return_pct: number | null;
    daily_chart: Screener3DailyChartPoint[];
    events: Screener3BreakoutEvent[];
  };
}
