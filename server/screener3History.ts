import path from 'node:path';
import type { CandleTuple } from './types.ts';
import type {
  Screener3BreakoutEvent,
  Screener3DailyCache,
  Screener3DashboardPayload,
  Screener3RulesConfig,
  Screener3SymbolSeries,
} from './screener3Types.ts';
import { epochToIstParts } from './pureLogic.ts';
import { formatIstDateLabel } from './screener1Logic.ts';
import {
  DEFAULT_SCREENER3_RULES,
  filterScreener3Matrix,
  resample1mToDailyBars,
} from './screener3Logic.ts';
import {
  DATA_ROOT,
  atomicWriteJsonSync,
  listMonthlyShardFiles,
  readJsonSafe,
  readManifest,
  readMonthlyShard,
} from './storage.ts';
import { getCachedUniverse } from './universe.ts';

export const SCREENER3_DAILY_CACHE_PATH = path.join(
  DATA_ROOT,
  'cache',
  'screener3_daily_matrix.json',
);

const MAX_CACHE_DAYS = 430; // 365d backtest + ~65d warm-up for 20D high & Wilder RSI

let memoryDailyCache: Screener3DailyCache | null = null;

function buildDatasetFingerprint(): {
  fingerprint: string;
  universeTotal: number;
  universeSynced: number;
  latestGlobalEpoch: number;
} {
  const { entries } = getCachedUniverse();
  let universeSynced = 0;
  let latestGlobalEpoch = 0;
  const parts: string[] = [`v=2`, `n=${entries.length}`];

  for (const entry of entries) {
    const manifest = readManifest(entry.symbol);
    if (manifest && manifest.total_candles > 0) {
      universeSynced++;
      if (manifest.latest_epoch && manifest.latest_epoch > latestGlobalEpoch) {
        latestGlobalEpoch = manifest.latest_epoch;
      }
      parts.push(`${entry.symbol}:${manifest.latest_epoch ?? 0}:${manifest.total_candles}`);
    }
  }

  return {
    fingerprint: parts.join('|'),
    universeTotal: entries.length,
    universeSynced,
    latestGlobalEpoch,
  };
}

function getMonthKeysNeeded(referenceEpochSec: number, lookbackDays: number): Set<string> {
  const startSec = referenceEpochSec - (lookbackDays + 10) * 86400;
  const startParts = epochToIstParts(startSec);
  const endParts = epochToIstParts(referenceEpochSec);

  const keys = new Set<string>();
  let y = startParts.year;
  let m = startParts.month;
  while (y < endParts.year || (y === endParts.year && m <= endParts.month)) {
    keys.add(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return keys;
}

export function clearScreener3DailyCache(): void {
  memoryDailyCache = null;
}

/**
 * Stage 1: Loads cached `screener3_daily_matrix.json` from RAM/disk if fingerprint matches,
 * otherwise resamples Phase-1 1m shards into 1D OHLCV bars across all F&O symbols.
 */
export function rebuildScreener3DailyMatrix(forceRebuild = false): Screener3DailyCache {
  const { fingerprint, universeTotal, universeSynced, latestGlobalEpoch } =
    buildDatasetFingerprint();

  if (!forceRebuild) {
    if (memoryDailyCache && memoryDailyCache.fingerprint === fingerprint) {
      return memoryDailyCache;
    }
    const disk = readJsonSafe<Screener3DailyCache>(SCREENER3_DAILY_CACHE_PATH);
    if (
      disk &&
      disk.fingerprint === fingerprint &&
      (disk.series.length === 0 ||
        disk.series[0].bars.length === 0 ||
        disk.series[0].bars[0].first15mTurnoverCr !== undefined)
    ) {
      memoryDailyCache = disk;
      return disk;
    }
  }

  const refEpoch = latestGlobalEpoch > 0 ? latestGlobalEpoch : Math.floor(Date.now() / 1000);
  const cutoffDateKey = epochToIstParts(refEpoch - MAX_CACHE_DAYS * 86400).dateKey;
  const neededMonths = getMonthKeysNeeded(refEpoch, MAX_CACHE_DAYS);

  const { entries } = getCachedUniverse();
  const seriesList: Screener3SymbolSeries[] = [];
  const evaluatedDateSet = new Set<string>();

  for (const stock of entries) {
    const shardFiles = listMonthlyShardFiles(stock.symbol);
    if (shardFiles.length === 0) continue;

    const candles: CandleTuple[] = [];
    for (const file of shardFiles) {
      const monthKey = file.replace('.json', '');
      if (!neededMonths.has(monthKey)) continue;
      candles.push(...readMonthlyShard(stock.symbol, monthKey));
    }
    if (candles.length === 0) continue;

    const bars = resample1mToDailyBars(candles).filter((b) => b.dateKey >= cutoffDateKey);
    if (bars.length === 0) continue;

    for (const bar of bars) {
      evaluatedDateSet.add(bar.dateKey);
    }

    seriesList.push({
      symbol: stock.symbol,
      underlying: stock.underlying,
      name: stock.name,
      lotSize: stock.lot_size,
      bars,
    });
  }

  const evaluatedDates = Array.from(evaluatedDateSet).sort((a, b) => a.localeCompare(b));

  const cache: Screener3DailyCache = {
    fingerprint,
    generated_at: new Date().toISOString(),
    universe_total: universeTotal,
    universe_synced: universeSynced,
    latest_global_epoch: latestGlobalEpoch,
    evaluated_dates: evaluatedDates,
    series: seriesList,
  };

  memoryDailyCache = cache;
  atomicWriteJsonSync(SCREENER3_DAILY_CACHE_PATH, cache, false);
  return cache;
}

/**
 * Stage 2: Sub-5ms in-memory query across the cached Daily OHLCV matrix for any rule set & lookback
 * window, evaluating all conditions strictly at each trading day's FIRST 15-minute candle
 * (09:15–09:29 IST) including breakouts that later reversed intraday (zero survivorship bias).
 */
export function queryScreener3History(
  rules: Screener3RulesConfig = DEFAULT_SCREENER3_RULES,
  requestedDays = 90,
  forceRebuild = false,
): {
  rules: Screener3RulesConfig;
  days: number;
  universeTotal: number;
  universeSynced: number;
  latestCompletedDateKey: string | null;
  latestCompletedMatches: Screener3BreakoutEvent[];
  backtestHistory: Screener3DashboardPayload['backtest_history'];
} {
  const cache = rebuildScreener3DailyMatrix(forceRebuild);
  const days = Math.max(7, Math.min(365, Math.round(requestedDays || 90)));

  const filtered = filterScreener3Matrix(cache.series, cache.evaluated_dates, rules, {
    days,
    latestGlobalEpoch: cache.latest_global_epoch,
  });

  return {
    rules: filtered.rules,
    days,
    universeTotal: cache.universe_total,
    universeSynced: cache.universe_synced,
    latestCompletedDateKey: filtered.latestCompletedDateKey,
    latestCompletedMatches: filtered.latestCompletedMatches,
    backtestHistory: filtered.backtestHistory,
  };
}

export function getScreener3DateLabel(dateKey: string | null): string {
  if (!dateKey) return 'No Completed Session';
  return formatIstDateLabel(dateKey);
}
