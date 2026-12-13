import path from 'node:path';
import type { CandleTuple } from './types.ts';
import type {
  Screener1BreakoutEvent,
  Screener1DailyChartPoint,
  Screener1DashboardPayload,
} from './screener1Types.ts';
import { epochToIstParts } from './pureLogic.ts';
import {
  buildDailyChartSeries,
  evaluateStockScreener1,
  formatIstDateLabel,
  groupCandlesIntoTradingDays,
} from './screener1Logic.ts';
import {
  DATA_ROOT,
  atomicWriteJsonSync,
  listMonthlyShardFiles,
  readJsonSafe,
  readManifest,
  readMonthlyShard,
} from './storage.ts';
import { getCachedUniverse } from './universe.ts';

export const SCREENER1_DEFAULT_CACHE_PATH = path.join(
  DATA_ROOT,
  'cache',
  'screener1_3m_history.json',
);

interface CachedBacktestResult {
  fingerprint: string;
  generated_at: string;
  days: number;
  universe_total: number;
  universe_synced: number;
  latest_completed_date_key: string | null;
  latest_completed_baseline_dates: string[];
  latest_completed_matches: Screener1BreakoutEvent[];
  backtest_history: Screener1DashboardPayload['backtest_history'];
}

const memoryBacktestCache = new Map<number, CachedBacktestResult>();

function getCachePathForDays(days: number): string {
  if (days === 90) return SCREENER1_DEFAULT_CACHE_PATH;
  return path.join(DATA_ROOT, 'cache', `screener1_history_${days}d.json`);
}

function buildDatasetFingerprint(days: number): {
  fingerprint: string;
  universeTotal: number;
  universeSynced: number;
  latestGlobalEpoch: number;
} {
  const { entries } = getCachedUniverse();
  let universeSynced = 0;
  let latestGlobalEpoch = 0;
  const parts: string[] = [`d=${days}`, `n=${entries.length}`];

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
  // Include 15 extra calendar days before target start so 3 prior trading days are always included
  const extraBufferDays = 15;
  const startSec = referenceEpochSec - (lookbackDays + extraBufferDays) * 86400;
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

export function clearScreener1HistoryCache(): void {
  memoryBacktestCache.clear();
}

/**
 * Computes (or returns cached) Screener 1 backtest history + latest completed trading session matches.
 */
export function computeScreener1History(
  requestedDays = 90,
  forceRecompute = false,
): CachedBacktestResult {
  const days = Math.max(7, Math.min(365, Math.round(requestedDays || 90)));
  const { fingerprint, universeTotal, universeSynced, latestGlobalEpoch } =
    buildDatasetFingerprint(days);

  if (!forceRecompute) {
    const mem = memoryBacktestCache.get(days);
    if (mem && mem.fingerprint === fingerprint) {
      return mem;
    }
    const disk = readJsonSafe<CachedBacktestResult>(getCachePathForDays(days));
    if (disk && disk.fingerprint === fingerprint) {
      memoryBacktestCache.set(days, disk);
      return disk;
    }
    // Instant slice when a wider window (90D) with matching data is already cached
    if (days < 90) {
      const fp90 = buildDatasetFingerprint(90).fingerprint;
      const base90 =
        memoryBacktestCache.get(90) ??
        readJsonSafe<CachedBacktestResult>(getCachePathForDays(90));
      if (base90 && base90.fingerprint === fp90) {
        const refEp = latestGlobalEpoch > 0 ? latestGlobalEpoch : Math.floor(Date.now() / 1000);
        const sliceCutoff = epochToIstParts(refEp - days * 86400).dateKey;
        const slicedChart = base90.backtest_history.daily_chart.filter(
          (d) => d.dateKey >= sliceCutoff,
        );
        const slicedEvents = base90.backtest_history.events.filter(
          (ev) => ev.dateKey >= sliceCutoff,
        );
        let bullishCount = 0;
        let topBreakout: Screener1DashboardPayload['backtest_history']['top_breakout'] = null;
        for (const ev of slicedEvents) {
          if (ev.bias === 'BULLISH') bullishCount++;
          if (!topBreakout || ev.breakoutRatio > topBreakout.ratio) {
            topBreakout = {
              symbol: ev.symbol,
              underlying: ev.underlying,
              ratio: ev.breakoutRatio,
              dateKey: ev.dateKey,
            };
          }
        }
        const totalTriggers = slicedEvents.length;
        const tradingDaysEvaluated = slicedChart.length;
        const sliced: CachedBacktestResult = {
          ...base90,
          fingerprint,
          days,
          backtest_history: {
            days,
            trading_days_evaluated: tradingDaysEvaluated,
            total_triggers: totalTriggers,
            avg_triggers_per_day:
              tradingDaysEvaluated > 0
                ? Number((totalTriggers / tradingDaysEvaluated).toFixed(1))
                : 0,
            bullish_pct: totalTriggers > 0 ? Math.round((bullishCount / totalTriggers) * 100) : 0,
            bearish_pct:
              totalTriggers > 0 ? 100 - Math.round((bullishCount / totalTriggers) * 100) : 0,
            top_breakout: topBreakout,
            daily_chart: slicedChart,
            events: slicedEvents,
          },
        };
        memoryBacktestCache.set(days, sliced);
        return sliced;
      }
    }
  }

  const refEpoch = latestGlobalEpoch > 0 ? latestGlobalEpoch : Math.floor(Date.now() / 1000);
  const cutoffDateKey = epochToIstParts(refEpoch - days * 86400).dateKey;
  const neededMonths = getMonthKeysNeeded(refEpoch, days);

  const { entries } = getCachedUniverse();
  const allEvents: Screener1BreakoutEvent[] = [];
  const evaluatedDateSet = new Set<string>();
  const latestTradingDatesPerStock = new Map<string, string[]>();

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

    candles.sort((a, b) => a[0] - b[0]);
    const daySessions = groupCandlesIntoTradingDays(candles);
    const { events, evaluatedDateKeys } = evaluateStockScreener1(stock, daySessions, cutoffDateKey);

    for (const dk of evaluatedDateKeys) {
      evaluatedDateSet.add(dk);
    }
    allEvents.push(...events);

    if (daySessions.length >= 4) {
      const last4 = daySessions.slice(-4).map((d) => d.dateKey);
      latestTradingDatesPerStock.set(stock.symbol, last4);
    }
  }

  // Sort historical events newest date first, then highest breakout ratio
  allEvents.sort((a, b) => {
    const dateCmp = b.dateKey.localeCompare(a.dateKey);
    if (dateCmp !== 0) return dateCmp;
    return b.breakoutRatio - a.breakoutRatio;
  });

  const sortedEvaluatedDates = Array.from(evaluatedDateSet).sort((a, b) => a.localeCompare(b));
  const latestDateKey =
    sortedEvaluatedDates.length > 0 ? sortedEvaluatedDates[sortedEvaluatedDates.length - 1] : null;

  const latestMatches = latestDateKey
    ? allEvents
        .filter((ev) => ev.dateKey === latestDateKey)
        .sort((a, b) => b.breakoutRatio - a.breakoutRatio)
    : [];

  let latestBaselineDates: string[] = [];
  if (latestDateKey) {
    if (latestMatches.length > 0) {
      latestBaselineDates = [...latestMatches[0].baselineDates];
    } else if (sortedEvaluatedDates.length >= 4) {
      latestBaselineDates = sortedEvaluatedDates.slice(-4, -1);
    } else {
      for (const arr of latestTradingDatesPerStock.values()) {
        if (arr[3] === latestDateKey) {
          latestBaselineDates = arr.slice(0, 3);
          break;
        }
      }
    }
  }

  const dailyChart: Screener1DailyChartPoint[] = buildDailyChartSeries(
    sortedEvaluatedDates,
    allEvents,
  );

  const totalTriggers = allEvents.length;
  const tradingDaysEvaluated = sortedEvaluatedDates.length;
  const avgTriggersPerDay =
    tradingDaysEvaluated > 0 ? Number((totalTriggers / tradingDaysEvaluated).toFixed(1)) : 0;

  let bullishCount = 0;
  let topBreakout: Screener1DashboardPayload['backtest_history']['top_breakout'] = null;
  for (const ev of allEvents) {
    if (ev.bias === 'BULLISH') bullishCount++;
    if (!topBreakout || ev.breakoutRatio > topBreakout.ratio) {
      topBreakout = {
        symbol: ev.symbol,
        underlying: ev.underlying,
        ratio: ev.breakoutRatio,
        dateKey: ev.dateKey,
      };
    }
  }

  const bullishPct = totalTriggers > 0 ? Math.round((bullishCount / totalTriggers) * 100) : 0;
  const bearishPct = totalTriggers > 0 ? 100 - bullishPct : 0;

  const result: CachedBacktestResult = {
    fingerprint,
    generated_at: new Date().toISOString(),
    days,
    universe_total: universeTotal,
    universe_synced: universeSynced,
    latest_completed_date_key: latestDateKey,
    latest_completed_baseline_dates: latestBaselineDates,
    latest_completed_matches: latestMatches,
    backtest_history: {
      days,
      trading_days_evaluated: tradingDaysEvaluated,
      total_triggers: totalTriggers,
      avg_triggers_per_day: avgTriggersPerDay,
      bullish_pct: bullishPct,
      bearish_pct: bearishPct,
      top_breakout: topBreakout,
      daily_chart: dailyChart,
      events: allEvents,
    },
  };

  memoryBacktestCache.set(days, result);
  atomicWriteJsonSync(getCachePathForDays(days), result, false);
  return result;
}

export function getLatestDateLabel(dateKey: string | null): string {
  if (!dateKey) return 'No Completed Session';
  return formatIstDateLabel(dateKey);
}
