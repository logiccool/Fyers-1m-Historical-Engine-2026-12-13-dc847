export type HotTier = 'SUPER_HOT' | 'HOT_NEWS' | 'INTRADAY_MOVER';

export type LateDayBias = 'BULLISH_CLOSE_ACCUMULATION' | 'BEARISH_CLOSE_DISTRIBUTION' | null;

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
