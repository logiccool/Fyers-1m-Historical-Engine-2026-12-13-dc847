import path from 'node:path';
import type { CandleTuple } from './types.ts';
import type {
  Screener2BreakoutEvent,
  Screener2DashboardPayload,
  Screener2MatrixCache,
  Screener2MatrixRow,
} from './screener2Types.ts';
import { epochToIstParts } from './pureLogic.ts';
import { formatIstDateLabel } from './screener1Logic.ts';
import { compute15mOpeningSummaries, filterScreener2Matrix } from './screener2Logic.ts';
import {
  DATA_ROOT,
  atomicWriteJsonSync,
  listMonthlyShardFiles,
  readJsonSafe,
  readManifest,
  readMonthlyShard,
} from './storage.ts';
import { getCachedUniverse } from './universe.ts';

export const SCREENER2_MATRIX_CACHE_PATH = path.join(
  DATA_ROOT,
  'cache',
  'screener2_15m_matrix.json',
);

const MAX_MATRIX_DAYS = 365;

let memoryMatrixCache: Screener2MatrixCache | null = null;

function buildDatasetFingerprint(): {
  fingerprint: string;
  universeTotal: number;
  universeSynced: number;
  latestGlobalEpoch: number;
} {
  const { entries } = getCachedUniverse();
  let universeSynced = 0;
  let latestGlobalEpoch = 0;
  const parts: string[] = [`v=1`, `n=${entries.length}`];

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
  const extraBufferDays = 7;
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

export function clearScreener2MatrixCache(): void {
  memoryMatrixCache = null;
}

/**
 * Stage 1: Loads cached `screener2_15m_matrix.json` from RAM/disk if up to date,
 * otherwise scans all local 1m shards (up to 365 days) and writes the lightweight matrix cache.
 */
export function rebuildScreener2Matrix(forceRebuild = false): Screener2MatrixCache {
  const { fingerprint, universeTotal, universeSynced, latestGlobalEpoch } =
    buildDatasetFingerprint();

  if (!forceRebuild) {
    if (memoryMatrixCache && memoryMatrixCache.fingerprint === fingerprint) {
      return memoryMatrixCache;
    }
    const disk = readJsonSafe<Screener2MatrixCache>(SCREENER2_MATRIX_CACHE_PATH);
    if (disk && disk.fingerprint === fingerprint) {
      memoryMatrixCache = disk;
      return disk;
    }
  }

  const refEpoch = latestGlobalEpoch > 0 ? latestGlobalEpoch : Math.floor(Date.now() / 1000);
  const cutoffDateKey = epochToIstParts(refEpoch - MAX_MATRIX_DAYS * 86400).dateKey;
  const neededMonths = getMonthKeysNeeded(refEpoch, MAX_MATRIX_DAYS);

  const { entries } = getCachedUniverse();
  const allRows: Screener2MatrixRow[] = [];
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

    candles.sort((a, b) => a[0] - b[0]);
    const { rows, evaluatedDates } = compute15mOpeningSummaries(stock, candles);

    for (const dk of evaluatedDates) {
      if (dk >= cutoffDateKey) evaluatedDateSet.add(dk);
    }
    for (const row of rows) {
      if (row.dateKey >= cutoffDateKey) allRows.push(row);
    }
  }

  const evaluatedDates = Array.from(evaluatedDateSet).sort((a, b) => a.localeCompare(b));
  allRows.sort((a, b) => {
    const cmp = b.dateKey.localeCompare(a.dateKey);
    if (cmp !== 0) return cmp;
    return b.turnoverCr - a.turnoverCr;
  });

  const matrix: Screener2MatrixCache = {
    fingerprint,
    generated_at: new Date().toISOString(),
    universe_total: universeTotal,
    universe_synced: universeSynced,
    latest_global_epoch: latestGlobalEpoch,
    evaluated_dates: evaluatedDates,
    rows: allRows,
  };

  memoryMatrixCache = matrix;
  atomicWriteJsonSync(SCREENER2_MATRIX_CACHE_PATH, matrix, false);
  return matrix;
}

/**
 * Stage 2: Sub-5ms in-memory query across the cached 15m matrix for any `minTurnoverCr` + `days`.
 */
export function queryScreener2History(
  minTurnoverCr: number,
  requestedDays = 90,
  forceRebuild = false,
): {
  days: number;
  minTurnoverCr: number;
  universeTotal: number;
  universeSynced: number;
  latestCompletedDateKey: string | null;
  latestCompletedMatches: Screener2BreakoutEvent[];
  backtestHistory: Screener2DashboardPayload['backtest_history'];
} {
  const matrix = rebuildScreener2Matrix(forceRebuild);
  const days = Math.max(7, Math.min(365, Math.round(requestedDays || 90)));
  const threshold = Math.max(0.1, Number(minTurnoverCr) || 20.0);

  const filtered = filterScreener2Matrix(matrix.rows, matrix.evaluated_dates, {
    minTurnoverCr: threshold,
    days,
    latestGlobalEpoch: matrix.latest_global_epoch,
  });

  return {
    days,
    minTurnoverCr: Number(threshold.toFixed(2)),
    universeTotal: matrix.universe_total,
    universeSynced: matrix.universe_synced,
    latestCompletedDateKey: filtered.latestCompletedDateKey,
    latestCompletedMatches: filtered.latestCompletedMatches,
    backtestHistory: filtered.backtestHistory,
  };
}

export function getScreener2DateLabel(dateKey: string | null): string {
  if (!dateKey) return 'No Completed Session';
  return formatIstDateLabel(dateKey);
}
