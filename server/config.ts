import type { FyersPlanTier, ScreenerConfig } from './types.ts';
import type { Screener3RulesConfig } from './screener3Types.ts';
import type { SuperScreenConfig } from './superScreenTypes.ts';
import { normalizeFyersAppId } from './pureLogic.ts';
import { DEFAULT_SCREENER3_RULES, sanitizeScreener3Rules } from './screener3Logic.ts';
import { DEFAULT_SUPERSCREEN_CONFIG, sanitizeSuperScreenConfig } from './superScreenLogic.ts';
import {
  ensureDataDirectories,
  readScreenerConfig,
  writeScreenerConfig,
} from './storage.ts';

export interface EnvConfig {
  appId: string;
  appIdRaw: string;
  secretId: string;
  planTier: FyersPlanTier;
  lookbackCapDays: number;
  userId: string;
  totpKey: string;
  pin: string;
}

export function getEnvConfig(): EnvConfig {
  const rawAppId = (process.env['FYERS_APP_ID'] || '').trim();
  const appId = normalizeFyersAppId(rawAppId);
  const secretId = (process.env['FYERS_SECRET_ID'] || '').trim();
  const tierRaw = (process.env['FYERS_PLAN_TIER'] || 'STANDARD').trim().toUpperCase();
  const planTier: FyersPlanTier = tierRaw === 'PRIME' ? 'PRIME' : 'STANDARD';
  const lookbackCapDays = planTier === 'PRIME' ? 3285 : 365;
  const userId = (process.env['FYERS_USER_ID'] || rawAppId.replace(/-100$/, '')).trim();
  const totpKey = (process.env['FYERS_TOTP_KEY'] || '').trim();
  const pin = (process.env['FYERS_PIN'] || '').trim();

  return {
    appId,
    appIdRaw: rawAppId.replace(/-100$/, ''),
    secretId,
    planTier,
    lookbackCapDays,
    userId,
    totpKey,
    pin,
  };
}

export function getMaskedAppId(): string {
  const { appId } = getEnvConfig();
  if (!appId) return 'Not configured';
  return appId;
}

export function hasFyersCredentials(): boolean {
  const { appId, secretId } = getEnvConfig();
  return Boolean(appId && secretId);
}

export function hasTotpCredentials(): boolean {
  const { appId, secretId, userId, totpKey, pin } = getEnvConfig();
  return Boolean(appId && secretId && userId && totpKey && pin);
}

export function getScreenerConfig(): ScreenerConfig {
  ensureDataDirectories();
  return readScreenerConfig();
}

export function updateGlobalLookback(days: number, applyToAll = false): ScreenerConfig {
  const { lookbackCapDays } = getEnvConfig();
  const clamped = Math.max(1, Math.min(Math.round(days), lookbackCapDays));
  const current = getScreenerConfig();
  const next: ScreenerConfig = {
    global_default_lookback_days: clamped,
    per_stock_overrides: applyToAll ? {} : { ...current.per_stock_overrides },
    screener2_min_turnover_cr: current.screener2_min_turnover_cr ?? 20.0,
    screener3_rules: current.screener3_rules ?? { ...DEFAULT_SCREENER3_RULES },
  };
  writeScreenerConfig(next);
  return next;
}

export function updateStockLookback(symbol: string, days: number | null): ScreenerConfig {
  const { lookbackCapDays } = getEnvConfig();
  const current = getScreenerConfig();
  const nextOverrides = { ...current.per_stock_overrides };

  if (days === null || days === current.global_default_lookback_days) {
    delete nextOverrides[symbol];
  } else {
    nextOverrides[symbol] = Math.max(1, Math.min(Math.round(days), lookbackCapDays));
  }

  const next: ScreenerConfig = {
    global_default_lookback_days: current.global_default_lookback_days,
    per_stock_overrides: nextOverrides,
    screener2_min_turnover_cr: current.screener2_min_turnover_cr ?? 20.0,
    screener3_rules: current.screener3_rules ?? { ...DEFAULT_SCREENER3_RULES },
  };
  writeScreenerConfig(next);
  return next;
}

export function getScreener2ThresholdCr(): number {
  const cfg = getScreenerConfig();
  const val = Number(cfg.screener2_min_turnover_cr ?? 20.0);
  return Number.isFinite(val) && val >= 0.1 && val <= 10000 ? Number(val.toFixed(2)) : 20.0;
}

export function updateScreener2ThresholdCr(minTurnoverCr: number): ScreenerConfig {
  const clamped = Math.max(0.1, Math.min(10000, Number(minTurnoverCr)));
  const rounded = Number(clamped.toFixed(2));
  const current = getScreenerConfig();
  const next: ScreenerConfig = {
    ...current,
    screener2_min_turnover_cr: rounded,
  };
  writeScreenerConfig(next);
  return next;
}

export function getScreener3Rules(): Screener3RulesConfig {
  const cfg = getScreenerConfig();
  return sanitizeScreener3Rules(cfg.screener3_rules);
}

export function updateScreener3Rules(partial: Partial<Screener3RulesConfig>): ScreenerConfig {
  const current = getScreenerConfig();
  const base = sanitizeScreener3Rules(current.screener3_rules);
  const next: ScreenerConfig = {
    ...current,
    screener3_rules: sanitizeScreener3Rules(partial, base),
  };
  writeScreenerConfig(next);
  return next;
}

export function resetScreener3Rules(): ScreenerConfig {
  const current = getScreenerConfig();
  const next: ScreenerConfig = {
    ...current,
    screener3_rules: { ...DEFAULT_SCREENER3_RULES },
  };
  writeScreenerConfig(next);
  return next;
}

export function getEffectiveLookbackDays(symbol: string, cfg?: ScreenerConfig): number {
  const config = cfg ?? getScreenerConfig();
  const { lookbackCapDays } = getEnvConfig();
  const raw = config.per_stock_overrides[symbol] ?? config.global_default_lookback_days;
  return Math.max(1, Math.min(raw, lookbackCapDays));
}

export function getSuperScreenConfig(): SuperScreenConfig {
  const cfg = getScreenerConfig();
  return sanitizeSuperScreenConfig(cfg.superscreen_config);
}

export function updateSuperScreenConfig(partial: Partial<SuperScreenConfig>): ScreenerConfig {
  const current = getScreenerConfig();
  const base = sanitizeSuperScreenConfig(current.superscreen_config);
  const next: ScreenerConfig = {
    ...current,
    superscreen_config: sanitizeSuperScreenConfig(partial, base),
  };
  writeScreenerConfig(next);
  return next;
}
