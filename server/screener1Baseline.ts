import path from 'node:path';
import type { CandleTuple } from './types.ts';
import type { Screener1BaselineCache, Screener1BaselineEntry } from './screener1Types.ts';
import { computeThreeDayMax5mVol, groupCandlesIntoTradingDays } from './screener1Logic.ts';
import {
  DATA_ROOT,
  atomicWriteJsonSync,
  listMonthlyShardFiles,
  readJsonSafe,
  readMonthlyShard,
} from './storage.ts';
import { getCachedUniverse } from './universe.ts';

export const SCREENER1_BASELINE_CACHE_PATH = path.join(
  DATA_ROOT,
  'cache',
  'screener1_baseline.json',
);

export function readScreener1BaselineCache(): Screener1BaselineCache | null {
  return readJsonSafe<Screener1BaselineCache>(SCREENER1_BASELINE_CACHE_PATH);
}

/**
 * Computes each F&O stock's 3-day peak 5-minute candle volume from the latest 3 completed
 * trading days in local Phase-1 shards and persists `data/cache/screener1_baseline.json`.
 */
export function computeAndSaveScreener1Baseline(excludeDateKey?: string): Screener1BaselineCache {
  const { entries } = getCachedUniverse();
  const baselineEntries: Record<string, Screener1BaselineEntry> = {};
  const referenceDateSet = new Set<string>();

  for (const stock of entries) {
    const files = listMonthlyShardFiles(stock.symbol);
    if (files.length === 0) continue;

    // Read only the most recent 2 monthly shards (covers at least 30-60 days)
    const recentFiles = files.slice(-2);
    const candles: CandleTuple[] = [];
    for (const file of recentFiles) {
      const monthKey = file.replace('.json', '');
      candles.push(...readMonthlyShard(stock.symbol, monthKey));
    }
    if (candles.length === 0) continue;

    let days = groupCandlesIntoTradingDays(candles);
    if (excludeDateKey) {
      days = days.filter((d) => d.dateKey !== excludeDateKey);
    }
    if (days.length < 3) continue;

    const lastThree = days.slice(-3);
    const peak = computeThreeDayMax5mVol(lastThree);
    if (!peak) continue;

    for (const d of peak.baselineDates) {
      referenceDateSet.add(d);
    }

    baselineEntries[stock.symbol] = {
      symbol: stock.symbol,
      underlying: stock.underlying,
      name: stock.name,
      lot_size: stock.lot_size,
      baseline_dates: peak.baselineDates,
      max_5m_vol_3d: peak.maxVol3d,
      max_5m_date: peak.maxDate,
      max_5m_time: peak.maxTime,
      prev_close: lastThree[2].lastClose ?? null,
    };
  }

  const cache: Screener1BaselineCache = {
    computed_at: new Date().toISOString(),
    reference_dates: Array.from(referenceDateSet).sort().slice(-3),
    entries: baselineEntries,
  };

  atomicWriteJsonSync(SCREENER1_BASELINE_CACHE_PATH, cache, false);
  return cache;
}
