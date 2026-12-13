import fs from 'node:fs';
import path from 'node:path';
import type {
  AuthTokenRecord,
  CandleTuple,
  FnoUniverseEntry,
  ScreenerConfig,
  StockManifest,
  StorageSummary,
} from './types.ts';
import {
  epochToIstParts,
  mergeAndDedupeCandles,
  sanitizeSymbolDir,
} from './pureLogic.ts';
import { DEFAULT_SCREENER3_RULES, sanitizeScreener3Rules } from './screener3Logic.ts';

export const DATA_ROOT = path.resolve(process.cwd(), 'data');
export const CONFIG_DIR = path.join(DATA_ROOT, 'config');
export const SHARDS_1M_DIR = path.join(DATA_ROOT, '1m');
export const ARCHIVE_DIR = path.join(DATA_ROOT, '_archive');
export const AUTH_TOKEN_PATH = path.join(DATA_ROOT, 'auth_token.json');
export const SCREENER_CONFIG_PATH = path.join(CONFIG_DIR, 'screener_config.json');
export const UNIVERSE_PATH = path.join(CONFIG_DIR, 'fno_universe.json');

export function ensureDataDirectories(): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.mkdirSync(SHARDS_1M_DIR, { recursive: true });
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
}

function assertInsideBase(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Path escapes allowed directory: ${resolvedTarget}`);
  }
  return resolvedTarget;
}

/**
 * Atomic file write: writes to <file>.tmp, flushes/fsyncs, and replaces atomically.
 */
export function atomicWriteFileSync(targetPath: string, content: string): void {
  const safeTarget = assertInsideBase(DATA_ROOT, targetPath);
  fs.mkdirSync(path.dirname(safeTarget), { recursive: true });
  const tmpPath = `${safeTarget}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, safeTarget);
}

export function atomicWriteJsonSync(targetPath: string, data: unknown, pretty = false): void {
  const serialized = pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data);
  atomicWriteFileSync(targetPath, serialized);
}

export function readJsonSafe<T>(targetPath: string): T | null {
  try {
    const safeTarget = assertInsideBase(DATA_ROOT, targetPath);
    if (!fs.existsSync(safeTarget)) return null;
    const raw = fs.readFileSync(safeTarget, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function getSymbolDir(symbol: string): string {
  const safeName = sanitizeSymbolDir(symbol);
  return assertInsideBase(SHARDS_1M_DIR, path.join(SHARDS_1M_DIR, safeName));
}

export function getArchiveSymbolDir(symbol: string): string {
  const safeName = sanitizeSymbolDir(symbol);
  return assertInsideBase(ARCHIVE_DIR, path.join(ARCHIVE_DIR, safeName));
}

export function readManifest(symbol: string): StockManifest | null {
  const manifestPath = path.join(getSymbolDir(symbol), 'manifest.json');
  return readJsonSafe<StockManifest>(manifestPath);
}

export function writeManifest(symbol: string, manifest: StockManifest): void {
  const manifestPath = path.join(getSymbolDir(symbol), 'manifest.json');
  atomicWriteJsonSync(manifestPath, manifest, true);
}

export function createDefaultManifest(
  symbol: string,
  configuredLookbackDays: number,
): StockManifest {
  return {
    schema_version: 1,
    symbol,
    resolution: '1',
    configured_lookback_days: configuredLookbackDays,
    earliest_epoch: null,
    latest_epoch: null,
    total_candles: 0,
    last_sync_status: 'PENDING',
    last_error: null,
    last_synced_at: null,
  };
}

export function listMonthlyShardFiles(symbol: string): string[] {
  const dir = getSymbolDir(symbol);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}\.json$/.test(name))
    .sort();
}

export function readMonthlyShard(symbol: string, monthKey: string): CandleTuple[] {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) {
    throw new Error(`Invalid month key: ${monthKey}`);
  }
  const shardPath = path.join(getSymbolDir(symbol), `${monthKey}.json`);
  const parsed = readJsonSafe<CandleTuple[]>(shardPath);
  return Array.isArray(parsed) ? parsed : [];
}

export function writeMonthlyShard(
  symbol: string,
  monthKey: string,
  candles: CandleTuple[],
): void {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) {
    throw new Error(`Invalid month key: ${monthKey}`);
  }
  const shardPath = path.join(getSymbolDir(symbol), `${monthKey}.json`);
  if (candles.length === 0) {
    if (fs.existsSync(shardPath)) {
      fs.unlinkSync(shardPath);
    }
    return;
  }
  atomicWriteJsonSync(shardPath, candles, false);
}

/**
 * Partitions incoming candles by YYYY-MM, merges with existing shards, deduplicates,
 * and recalculates earliest_epoch, latest_epoch, and total_candles accurately.
 */
export function upsertCandlesIntoShards(
  symbol: string,
  incoming: CandleTuple[],
): { earliest_epoch: number | null; latest_epoch: number | null; total_candles: number } {
  const byMonth = new Map<string, CandleTuple[]>();
  for (const row of incoming) {
    const { monthKey } = epochToIstParts(row[0]);
    const bucket = byMonth.get(monthKey);
    if (bucket) {
      bucket.push(row);
    } else {
      byMonth.set(monthKey, [row]);
    }
  }

  for (const [monthKey, monthRows] of byMonth.entries()) {
    const existing = readMonthlyShard(symbol, monthKey);
    const merged = mergeAndDedupeCandles(existing, monthRows);
    writeMonthlyShard(symbol, monthKey, merged);
  }

  return recomputeSymbolBounds(symbol);
}

/**
 * Trims shards completely older than `cutoffEpoch` and filters the boundary shard.
 */
export function trimSymbolBeforeCutoff(
  symbol: string,
  cutoffEpoch: number,
): { earliest_epoch: number | null; latest_epoch: number | null; total_candles: number } {
  const files = listMonthlyShardFiles(symbol);
  for (const file of files) {
    const monthKey = file.replace('.json', '');
    const rows = readMonthlyShard(symbol, monthKey);
    if (rows.length === 0) {
      writeMonthlyShard(symbol, monthKey, []);
      continue;
    }
    const lastEpoch = rows[rows.length - 1][0];
    const firstEpoch = rows[0][0];
    if (lastEpoch < cutoffEpoch) {
      writeMonthlyShard(symbol, monthKey, []);
    } else if (firstEpoch < cutoffEpoch) {
      const filtered = rows.filter((r) => r[0] >= cutoffEpoch);
      writeMonthlyShard(symbol, monthKey, filtered);
    }
  }
  return recomputeSymbolBounds(symbol);
}

/**
 * Deletes all monthly shards for a symbol (used by Force Re-Fetch Full History).
 */
export function clearSymbolShards(symbol: string): void {
  const files = listMonthlyShardFiles(symbol);
  const dir = getSymbolDir(symbol);
  for (const file of files) {
    const fullPath = assertInsideBase(dir, path.join(dir, file));
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  }
}

export function recomputeSymbolBounds(symbol: string): {
  earliest_epoch: number | null;
  latest_epoch: number | null;
  total_candles: number;
} {
  const files = listMonthlyShardFiles(symbol);
  let earliest: number | null = null;
  let latest: number | null = null;
  let total = 0;

  for (const file of files) {
    const monthKey = file.replace('.json', '');
    const rows = readMonthlyShard(symbol, monthKey);
    if (rows.length === 0) continue;
    total += rows.length;
    if (earliest === null || rows[0][0] < earliest) {
      earliest = rows[0][0];
    }
    const rowLast = rows[rows.length - 1][0];
    if (latest === null || rowLast > latest) {
      latest = rowLast;
    }
  }

  return {
    earliest_epoch: earliest,
    latest_epoch: latest,
    total_candles: total,
  };
}

export function getSymbolDiskBytes(symbol: string): number {
  const dir = getSymbolDir(symbol);
  if (!fs.existsSync(dir)) return 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    try {
      const stat = fs.statSync(full);
      if (stat.isFile()) bytes += stat.size;
    } catch {
      // Ignore transient unlink
    }
  }
  return bytes;
}

export function archiveExcludedSymbols(activeSymbols: Set<string>): string[] {
  ensureDataDirectories();
  const archived: string[] = [];
  const activeSafeNames = new Set(Array.from(activeSymbols).map(sanitizeSymbolDir));

  for (const dirName of fs.readdirSync(SHARDS_1M_DIR)) {
    if (dirName.startsWith('.')) continue;
    const srcPath = assertInsideBase(SHARDS_1M_DIR, path.join(SHARDS_1M_DIR, dirName));
    if (!fs.statSync(srcPath).isDirectory()) continue;
    if (!activeSafeNames.has(dirName)) {
      const destPath = assertInsideBase(ARCHIVE_DIR, path.join(ARCHIVE_DIR, dirName));
      if (fs.existsSync(destPath)) {
        fs.rmSync(destPath, { recursive: true, force: true });
      }
      fs.renameSync(srcPath, destPath);
      archived.push(dirName);
    }
  }

  // Restore if an archived symbol re-enters F&O
  for (const safeName of activeSafeNames) {
    const archivedPath = path.join(ARCHIVE_DIR, safeName);
    const activePath = path.join(SHARDS_1M_DIR, safeName);
    if (fs.existsSync(archivedPath) && !fs.existsSync(activePath)) {
      fs.renameSync(archivedPath, activePath);
    }
  }

  return archived;
}

export function getStorageSummary(): StorageSummary {
  ensureDataDirectories();
  let totalBytes = 0;
  let totalCandles = 0;
  let activeSymbols = 0;
  let archivedSymbols = 0;

  for (const dirName of fs.readdirSync(SHARDS_1M_DIR)) {
    const dirPath = path.join(SHARDS_1M_DIR, dirName);
    if (!fs.statSync(dirPath).isDirectory()) continue;
    activeSymbols++;
    for (const file of fs.readdirSync(dirPath)) {
      const full = path.join(dirPath, file);
      try {
        const stat = fs.statSync(full);
        if (stat.isFile()) totalBytes += stat.size;
      } catch {
        // Ignore
      }
    }
    const manifest = readJsonSafe<StockManifest>(path.join(dirPath, 'manifest.json'));
    if (manifest) {
      totalCandles += manifest.total_candles || 0;
    }
  }

  for (const dirName of fs.readdirSync(ARCHIVE_DIR)) {
    const dirPath = path.join(ARCHIVE_DIR, dirName);
    if (fs.statSync(dirPath).isDirectory()) archivedSymbols++;
  }

  return {
    total_bytes: totalBytes,
    total_candles: totalCandles,
    active_symbols: activeSymbols,
    archived_symbols: archivedSymbols,
  };
}

export function readScreenerConfig(): ScreenerConfig {
  const existing = readJsonSafe<ScreenerConfig>(SCREENER_CONFIG_PATH);
  if (existing && typeof existing.global_default_lookback_days === 'number') {
    const rawCr = Number(existing.screener2_min_turnover_cr);
    const minTurnoverCr =
      Number.isFinite(rawCr) && rawCr >= 0.1 && rawCr <= 10000 ? rawCr : 20.0;
    return {
      global_default_lookback_days: existing.global_default_lookback_days,
      per_stock_overrides: existing.per_stock_overrides || {},
      screener2_min_turnover_cr: minTurnoverCr,
      screener3_rules: sanitizeScreener3Rules(existing.screener3_rules),
    };
  }
  return {
    global_default_lookback_days: 365,
    per_stock_overrides: {},
    screener2_min_turnover_cr: 20.0,
    screener3_rules: { ...DEFAULT_SCREENER3_RULES },
  };
}

export function writeScreenerConfig(cfg: ScreenerConfig): void {
  atomicWriteJsonSync(SCREENER_CONFIG_PATH, cfg, true);
}

export function readUniverseCache(): {
  updated_at: string | null;
  entries: FnoUniverseEntry[];
} {
  const existing = readJsonSafe<{ updated_at: string | null; entries: FnoUniverseEntry[] }>(
    UNIVERSE_PATH,
  );
  if (existing && Array.isArray(existing.entries)) {
    return existing;
  }
  return { updated_at: null, entries: [] };
}

export function writeUniverseCache(entries: FnoUniverseEntry[], updatedAt: string): void {
  atomicWriteJsonSync(UNIVERSE_PATH, { updated_at: updatedAt, entries }, true);
}

export function readAuthToken(): AuthTokenRecord | null {
  return readJsonSafe<AuthTokenRecord>(AUTH_TOKEN_PATH);
}

export function writeAuthToken(record: AuthTokenRecord): void {
  atomicWriteJsonSync(AUTH_TOKEN_PATH, record, true);
}

export function clearAuthToken(): void {
  if (fs.existsSync(AUTH_TOKEN_PATH)) {
    fs.unlinkSync(AUTH_TOKEN_PATH);
  }
}
