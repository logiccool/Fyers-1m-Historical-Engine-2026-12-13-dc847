import type { Screener3RulesConfig } from './screener3Types.ts';
import type { SuperScreenConfig } from './superScreenTypes.ts';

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

export type CandleTuple = [number, number, number, number, number, number];

export interface StockManifest {
  schema_version: number;
  symbol: string;
  resolution: '1';
  configured_lookback_days: number;
  earliest_epoch: number | null;
  latest_epoch: number | null;
  total_candles: number;
  last_sync_status: 'SUCCESS' | 'SPLIT_SUSPECTED' | 'ERROR' | 'PENDING';
  last_error: string | null;
  last_synced_at: string | null;
}

export interface FnoUniverseEntry {
  symbol: string; // e.g. NSE:RELIANCE-EQ
  underlying: string; // e.g. RELIANCE
  name: string;
  isin: string;
  lot_size: number;
  futures_symbol: string; // e.g. NSE:RELIANCE26DECFUT
}

export interface ScreenerConfig {
  global_default_lookback_days: number;
  per_stock_overrides: Record<string, number>;
  screener2_min_turnover_cr?: number;
  screener3_rules?: Screener3RulesConfig;
  superscreen_config?: SuperScreenConfig;
}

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

export interface AuthTokenRecord {
  access_token: string;
  issued_at: string;
  expires_at_epoch: number;
  auth_method: 'oauth' | 'totp';
  fy_id?: string;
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
