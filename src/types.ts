export type FyersPlanTier = 'STANDARD' | 'PRIME';

export type AuthConnectionStatus = 'CONNECTED' | 'EXPIRING_SOON' | 'DISCONNECTED' | 'EXPIRED';

export type StockSyncStatus =
  | 'SYNCED'
  | 'SYNCING'
  | 'QUEUED'
  | 'PENDING'
  | 'SPLIT_WARN'
  | 'ERROR';

export type SyncMode = 'delta' | 'full_refetch' | 'retry_errors';

export type SyncControlAction = 'pause' | 'resume' | 'stop';

export type SyncJobState = 'IDLE' | 'RUNNING' | 'PAUSED' | 'STOPPING';

export interface StockRowView {
  symbol: string;
  underlying: string;
  name: string;
  lot_size: number;
  configured_lookback_days: number;
  is_custom_lookback: boolean;
  earliest_epoch: number | null;
  latest_epoch: number | null;
  total_candles: number;
  disk_bytes: number;
  status: StockSyncStatus;
  last_error: string | null;
  last_synced_at: string | null;
  current_chunk?: number;
  total_chunks?: number;
}

export interface RateLimiterSnapshot {
  plan_tier: FyersPlanTier;
  max_per_sec: number;
  max_per_min: number;
  daily_quota_limit: number;
  requests_last_sec: number;
  requests_last_min: number;
  daily_requests_used: number;
  backoff_until_epoch: number | null;
  backoff_reason: string | null;
}

export interface StorageSummary {
  total_bytes: number;
  total_candles: number;
  active_symbols: number;
  archived_symbols: number;
}

export interface DiagnosticErrorEntry {
  id: string;
  timestamp: string;
  symbol: string;
  http_status: number | null;
  fyers_code: number | null;
  message: string;
  diagnosis: string;
  actionable_fix: string;
  severity: 'WARNING' | 'ERROR';
}

export type ConsoleLogLevel = 'INFO' | 'CHUNK' | 'RATE-LIMIT' | 'WARNING' | 'ERROR' | 'SUCCESS';

export interface ConsoleLogEvent {
  id: string;
  timestamp: string;
  level: ConsoleLogLevel;
  symbol?: string;
  message: string;
}

export interface SyncProgressSummary {
  job_state: SyncJobState;
  mode: SyncMode | null;
  total_in_queue: number;
  completed_in_queue: number;
  current_symbol: string | null;
  current_chunk: number;
  total_chunks: number;
  eta_seconds: number | null;
  started_at: string | null;
}

export interface SystemStatusPayload {
  app_id_masked: string;
  has_credentials: boolean;
  has_totp_credentials: boolean;
  plan_tier: FyersPlanTier;
  lookback_cap_days: number;
  redirect_uri: string;
  auth_status: AuthConnectionStatus;
  auth_expires_at: string | null;
  auth_method: 'oauth' | 'totp' | null;
  rate_limiter: RateLimiterSnapshot;
  storage: StorageSummary;
  sync: SyncProgressSummary;
  universe_last_updated: string | null;
  counts: {
    total: number;
    synced: number;
    pending: number;
    warnings: number;
    errors: number;
  };
  errors: DiagnosticErrorEntry[];
}

export type AppRoute = 'home' | 'superscreen' | 'screener1' | 'screener2' | 'screener3' | 'admin';

export type CandleBias = 'BULLISH' | 'BEARISH';

export type SessionMode = 'LIVE_OPEN' | 'POST_OPEN_LOCKED' | 'LAST_COMPLETED_SESSION';

export interface Screener1BreakoutEvent {
  id: string;
  dateKey: string;
  dayLabel: string;
  symbol: string;
  underlying: string;
  name: string;
  lotSize: number;
  triggerTime: string;
  open0915: number;
  high0915: number;
  low0915: number;
  close0915: number;
  candleChangePct: number;
  bias: CandleBias;
  volume0915: number;
  maxVol3d: number;
  maxVol3dDate: string;
  maxVol3dTime: string;
  breakoutRatio: number;
  baselineDates: [string, string, string];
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
  progressRatio: number;
  updatedAt: string;
}

export interface Screener1DailyChartPoint {
  dateKey: string;
  dayLabel: string;
  shortLabel: string;
  totalTriggers: number;
  bullishCount: number;
  bearishCount: number;
  topSymbol: string | null;
  topRatio: number | null;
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

export type ContextBaselineMode = 'OPEN' | 'PREV_CLOSE';

export interface QuoteMetrics {
  ltp: number;
  open: number;
  prev_close: number;
  chg_open_pct: number;
  chg_prev_pct: number;
}

export interface SectorTilePayload extends QuoteMetrics {
  key: string;
  label: string;
  fyers_symbol: string;
}

export interface SectorMoverStock extends QuoteMetrics {
  symbol: string;
  fyers_symbol: string;
}

export interface RankedSectorGroup {
  sector: string;
  key: string;
  chg_open_pct: number;
  chg_prev_pct: number;
  stocks: SectorMoverStock[];
}

export interface BreadthCounts {
  advances: number;
  declines: number;
  unchanged: number;
}

export interface PreOpenBreadthSnapshot extends BreadthCounts {
  date: string;
  captured_at: string | null;
}

export interface MarketContextPayload {
  timestamp: string;
  data_source: 'LIVE_WS' | 'FYERS_REST' | 'CACHED_REST' | 'UNAVAILABLE';
  sectors: SectorTilePayload[];
  sector_map: Record<string, string[]>;
  by_open: {
    top_gainers: RankedSectorGroup[];
    top_losers: RankedSectorGroup[];
  };
  by_prev_close: {
    top_gainers: RankedSectorGroup[];
    top_losers: RankedSectorGroup[];
  };
  breadth: {
    total_fno: number;
    pre_open: PreOpenBreadthSnapshot;
    live_vs_prev: BreadthCounts;
    live_vs_open: BreadthCounts;
  };
}

export type HotTier = 'SUPER_HOT' | 'HOT_NEWS' | 'INTRADAY_MOVER';

export interface EodHotPick {
  symbol: string;
  underlying: string;
  tier: 'HOT_PICK';
  eod_score: number;
  bias: 'BULLISH' | 'BEARISH';
  close: number;
  day_chg_pct: number;
  final_45m_vol_pct: number;
  close_range_pos_pct: number;
  deliv_pct: number | null;
  deliv_ratio_20d: number | null;
  deals_count: number;
  reasons: string[];
}

export interface EodHotlistPayload {
  session_date: string | null;
  generated_at: string;
  mto_status: string;
  deals_status: string;
  picks: EodHotPick[];
}

export interface NewsArticleMatch {
  source: string;
  title: string;
  url: string;
  published: string;
  sentiment: 'BULLISH' | 'BEARISH' | 'CATALYST';
}

export interface MorningNewsPayload {
  updated_at: string | null;
  stocks_in_news: Record<string, NewsArticleMatch[]>;
}

export interface SuperScreenConfig {
  min_score: number;
  max_risk_inr: number;
  max_sl_pct: number;
  entry_buffer_pct: number;
}

export interface InstitutionalTradePlan {
  symbol: string;
  underlying: string;
  sector: string;
  hot_tier: HotTier;
  was_eod_hot_pick: boolean;
  direction: 'LONG' | 'SHORT';
  score: number;
  oi_regime: 'LONG_BUILDUP' | 'SHORT_COVERING' | 'SHORT_BUILDUP' | 'LONG_UNWINDING';
  oi_change_pct: number;
  oi_available: boolean;
  ltp: number;
  chg_open_pct: number;
  alpha_vs_nifty_pct: number;
  vwap: number;
  vwap_status: 'ABOVE_VWAP' | 'BELOW_VWAP';
  orb15_level: number | null;
  orb_status: 'ORB_CONFIRMED' | 'INTRABAR_BREAK' | 'INSIDE_ORB';
  confirmations: string[];
  news_headlines: NewsArticleMatch[];
  eod_reasons: string[];
  entry_price: number;
  stop_loss: number;
  sl_pct: number;
  wide_sl_warning: boolean;
  target_1: number;
  target_2: number;
  recommended_qty: number;
  lot_size: number;
  fno_lots_equiv: number;
}

export interface SuperScreenOiBudgetStatus {
  enabled: boolean;
  max_candidates: number;
  poll_interval_sec: number;
  daily_hard_cap: number;
  daily_requests_used: number;
  daily_quota_limit: number;
  last_poll_at: string | null;
  tracked_futures_count: number;
  paused_reason: string | null;
}

export interface SuperScreenDashboardPayload {
  generated_at: string;
  active_trades: InstitutionalTradePlan[];
  tomorrows_hotlist: EodHotlistPayload;
  morning_news: MorningNewsPayload;
  config: SuperScreenConfig;
  oi_budget_status: SuperScreenOiBudgetStatus;
}

