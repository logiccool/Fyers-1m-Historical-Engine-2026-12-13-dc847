import type { FyersPlanTier } from './types.ts';

export type SectorKey =
  | 'NIFTYBANK'
  | 'NIFTYIT'
  | 'NIFTYAUTO'
  | 'NIFTYPHARMA'
  | 'NIFTYFMCG'
  | 'NIFTYMETAL'
  | 'NIFTYENERGY'
  | 'NIFTYREALTY'
  | 'NIFTYMEDIA'
  | 'NIFTYPSUBANK'
  | 'FINNIFTY'
  | 'NIFTYINFRA'
  | 'NIFTYPSE';

export type ContextBaselineMetric = 'chg_open_pct' | 'chg_prev_pct';

export interface SectorDefinition {
  key: SectorKey;
  label: string;
  fyersSymbol: string;
}

export const SECTOR_DEFINITIONS: readonly SectorDefinition[] = [
  { key: 'NIFTYBANK', label: 'NIFTY BANK', fyersSymbol: 'NSE:NIFTYBANK-INDEX' },
  { key: 'NIFTYIT', label: 'IT', fyersSymbol: 'NSE:NIFTYIT-INDEX' },
  { key: 'NIFTYAUTO', label: 'AUTO', fyersSymbol: 'NSE:NIFTYAUTO-INDEX' },
  { key: 'NIFTYPHARMA', label: 'PHARMA', fyersSymbol: 'NSE:NIFTYPHARMA-INDEX' },
  { key: 'NIFTYFMCG', label: 'FMCG', fyersSymbol: 'NSE:NIFTYFMCG-INDEX' },
  { key: 'NIFTYMETAL', label: 'METAL', fyersSymbol: 'NSE:NIFTYMETAL-INDEX' },
  { key: 'NIFTYENERGY', label: 'ENERGY', fyersSymbol: 'NSE:NIFTYENERGY-INDEX' },
  { key: 'NIFTYREALTY', label: 'REALTY', fyersSymbol: 'NSE:NIFTYREALTY-INDEX' },
  { key: 'NIFTYMEDIA', label: 'MEDIA', fyersSymbol: 'NSE:NIFTYMEDIA-INDEX' },
  { key: 'NIFTYPSUBANK', label: 'PSU BANK', fyersSymbol: 'NSE:NIFTYPSUBANK-INDEX' },
  { key: 'FINNIFTY', label: 'FIN SERVICE', fyersSymbol: 'NSE:FINNIFTY-INDEX' },
  { key: 'NIFTYINFRA', label: 'INFRA', fyersSymbol: 'NSE:NIFTYINFRA-INDEX' },
  { key: 'NIFTYPSE', label: 'PSE', fyersSymbol: 'NSE:NIFTYPSE-INDEX' },
] as const;

export const SECTOR_SYMBOL_TO_KEY = new Map<string, SectorKey>(
  SECTOR_DEFINITIONS.map((s) => [s.fyersSymbol, s.key]),
);

export const SECTOR_LABEL_MAP = new Map<SectorKey, string>(
  SECTOR_DEFINITIONS.map((s) => [s.key, s.label]),
);

export interface QuoteMetrics {
  ltp: number;
  open: number;
  prev_close: number;
  chg_open_pct: number;
  chg_prev_pct: number;
}

export interface SectorTilePayload extends QuoteMetrics {
  key: SectorKey;
  label: string;
  fyers_symbol: string;
}

export interface SectorMoverStock extends QuoteMetrics {
  symbol: string;
  fyers_symbol: string;
}

export interface RankedSectorGroup {
  sector: string;
  key: SectorKey;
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Normalizes any Fyers symbol (`NSE:SBIN-EQ`, `NSE:NIFTYBANK-INDEX`, or `SBIN`)
 * into its MarketContext lookup key (`NIFTYBANK` for sectors, `SBIN` for equities).
 */
export function resolveContextSymbolKey(rawSymbol: string): string {
  const trimmed = rawSymbol.trim().toUpperCase();
  const sectorKey = SECTOR_SYMBOL_TO_KEY.get(trimmed);
  if (sectorKey) return sectorKey;
  if (trimmed.startsWith('NSE:')) {
    const withoutPrefix = trimmed.slice(4);
    if (withoutPrefix.endsWith('-EQ')) {
      return withoutPrefix.slice(0, -3);
    }
    return withoutPrefix;
  }
  return trimmed;
}

/**
 * Filters the static 13-sector dictionary against active F&O underlyings so excluded
 * symbols are silently ignored without manual edits.
 */
export function filterSectorMapAgainstUniverse(
  rawMap: Record<string, string[]>,
  activeUnderlyings: Set<string>,
): Record<string, string[]> {
  const filtered: Record<string, string[]> = {};
  for (const def of SECTOR_DEFINITIONS) {
    const list = Array.isArray(rawMap[def.key]) ? rawMap[def.key] : [];
    const seen = new Set<string>();
    const activeList: string[] = [];
    for (const rawSym of list) {
      const sym = String(rawSym).trim().toUpperCase();
      if (!sym || seen.has(sym)) continue;
      if (activeUnderlyings.size === 0 || activeUnderlyings.has(sym)) {
        seen.add(sym);
        activeList.push(sym);
      }
    }
    filtered[def.key] = activeList;
  }
  return filtered;
}

export function computeQuoteMetrics(
  ltp: number,
  openPrice: number,
  prevClose: number,
): QuoteMetrics | null {
  if (!Number.isFinite(ltp) || ltp <= 0) return null;
  if (!Number.isFinite(prevClose) || prevClose <= 0) return null;
  const effectiveOpen = Number.isFinite(openPrice) && openPrice > 0 ? openPrice : prevClose;
  const chgOpenPct = ((ltp - effectiveOpen) / effectiveOpen) * 100;
  const chgPrevPct = ((ltp - prevClose) / prevClose) * 100;
  return {
    ltp: round2(ltp),
    open: round2(effectiveOpen),
    prev_close: round2(prevClose),
    chg_open_pct: round2(chgOpenPct),
    chg_prev_pct: round2(chgPrevPct),
  };
}

export function rankSectorMovers(
  sectors: SectorTilePayload[],
  quotesByKey: ReadonlyMap<string, QuoteMetrics>,
  sectorMap: Record<string, string[]>,
  fyersSymbolByUnderlying: ReadonlyMap<string, string>,
  metric: ContextBaselineMetric,
): {
  top_gainers: RankedSectorGroup[];
  top_losers: RankedSectorGroup[];
} {
  if (sectors.length === 0) {
    return { top_gainers: [], top_losers: [] };
  }

  const ordered = [...sectors].sort((a, b) => b[metric] - a[metric]);
  const gainerCount = Math.min(3, ordered.length);
  const gainerSlice = ordered.slice(0, gainerCount);

  const remainingForLosers = ordered.slice(gainerCount);
  const loserSlice =
    remainingForLosers.length >= 3
      ? [...remainingForLosers.slice(-3)].reverse()
      : [...remainingForLosers].reverse();

  const buildConstituents = (
    sectorKey: SectorKey,
    ascending: boolean,
  ): SectorMoverStock[] => {
    const syms = sectorMap[sectorKey] ?? [];
    const list: SectorMoverStock[] = [];
    for (const sym of syms) {
      const q = quotesByKey.get(sym);
      if (!q) continue;
      list.push({
        symbol: sym,
        fyers_symbol: fyersSymbolByUnderlying.get(sym) ?? `NSE:${sym}-EQ`,
        ...q,
      });
    }
    list.sort((a, b) => (ascending ? a[metric] - b[metric] : b[metric] - a[metric]));
    return list.slice(0, 3);
  };

  const top_gainers: RankedSectorGroup[] = gainerSlice.map((sec) => ({
    sector: sec.label,
    key: sec.key,
    chg_open_pct: sec.chg_open_pct,
    chg_prev_pct: sec.chg_prev_pct,
    stocks: buildConstituents(sec.key, false),
  }));

  const top_losers: RankedSectorGroup[] = loserSlice.map((sec) => ({
    sector: sec.label,
    key: sec.key,
    chg_open_pct: sec.chg_open_pct,
    chg_prev_pct: sec.chg_prev_pct,
    stocks: buildConstituents(sec.key, true),
  }));

  return { top_gainers, top_losers };
}

export function computeBreadthCounts(
  activeUnderlyings: Iterable<string>,
  quotesByKey: ReadonlyMap<string, QuoteMetrics>,
): {
  live_vs_prev: BreadthCounts;
  live_vs_open: BreadthCounts;
} {
  let advPrev = 0;
  let decPrev = 0;
  let unchPrev = 0;
  let advOpen = 0;
  let decOpen = 0;
  let unchOpen = 0;

  for (const sym of activeUnderlyings) {
    const q = quotesByKey.get(sym);
    if (!q) continue;

    if (q.ltp > q.prev_close) advPrev += 1;
    else if (q.ltp < q.prev_close) decPrev += 1;
    else unchPrev += 1;

    if (q.ltp > q.open) advOpen += 1;
    else if (q.ltp < q.open) decOpen += 1;
    else unchOpen += 1;
  }

  return {
    live_vs_prev: { advances: advPrev, declines: decPrev, unchanged: unchPrev },
    live_vs_open: { advances: advOpen, declines: decOpen, unchanged: unchOpen },
  };
}

export function isInPreOpenCaptureWindow(minuteOfDayIst: number): boolean {
  return minuteOfDayIst >= 9 * 60 + 8 && minuteOfDayIst <= 9 * 60 + 14;
}

export const STANDARD_WS_SYMBOL_CAP = 100;
export const PRIME_WS_SYMBOL_CAP = 5000;

/**
 * Returns the WebSocket subscription list allowed for the active Fyers plan tier.
 * On STANDARD (free), WebSocket is strictly capped at <=100 symbols (subscribing only to
 * the 13 sector indices for real-time Heat Map tiles while F&O equities stream via REST).
 */
export function getSocketSubscriptionSymbols(
  planTier: FyersPlanTier,
  fnoSymbols: readonly string[],
  sectorSymbols: readonly string[],
): string[] {
  if (planTier === 'PRIME') {
    return Array.from(new Set([...fnoSymbols, ...sectorSymbols])).slice(0, PRIME_WS_SYMBOL_CAP);
  }
  return Array.from(new Set(sectorSymbols)).slice(0, STANDARD_WS_SYMBOL_CAP);
}

/**
 * After 09:30:30 IST on weekdays, Screener 1/2/3 scans are locked for the day and only
 * the Sector Heat Map & Breadth (`market_context`) require continued live updates.
 */
export function isHeatMapOnlyWindow(isWeekday: boolean, secondOfDayIst: number): boolean {
  if (!isWeekday) return false;
  return (
    secondOfDayIst > 9 * 3600 + 30 * 60 + 30 &&
    secondOfDayIst <= 15 * 3600 + 30 * 60 + 30
  );
}

export interface QuotePollPolicy {
  mode: 'PRE_OPEN' | 'OPENING_15M' | 'HEATMAP_ONLY' | 'OFF';
  intervalMs: number;
}

/**
 * Determines the REST `/data/quotes` polling cadence across pre-open, first-15m scan,
 * and post-15m Heat Map phases while staying well inside Standard 50 req/min & 5,000 req/day limits.
 */
export function getQuotePollPolicy(params: {
  isWeekday: boolean;
  secondOfDay: number;
  planTier: FyersPlanTier;
  socketConnected: boolean;
}): QuotePollPolicy {
  const { isWeekday, secondOfDay, planTier, socketConnected } = params;
  if (!isWeekday) {
    return { mode: 'OFF', intervalMs: 0 };
  }

  // 09:08:00 .. 09:14:59 IST -> pre-open breadth + preOpenVol baseline
  if (secondOfDay >= 9 * 3600 + 8 * 60 && secondOfDay < 9 * 3600 + 15 * 60) {
    return { mode: 'PRE_OPEN', intervalMs: 15_000 };
  }

  // 09:15:00 .. 09:30:30 IST -> first 15m Screener 1/2/3 + Heat Map
  if (secondOfDay >= 9 * 3600 + 15 * 60 && secondOfDay <= 9 * 3600 + 30 * 60 + 30) {
    if (planTier === 'PRIME' && socketConnected) {
      return { mode: 'OPENING_15M', intervalMs: 60_000 };
    }
    // 5 batches per sweep every 8s = 37.5 req/min (safely under 45/min limiter & 50/min Fyers cap)
    return { mode: 'OPENING_15M', intervalMs: 8_000 };
  }

  // 09:30:31 .. 15:30:30 IST -> Heat Map & Breadth only
  if (secondOfDay > 9 * 3600 + 30 * 60 + 30 && secondOfDay <= 15 * 3600 + 30 * 60 + 30) {
    if (planTier === 'PRIME' && socketConnected) {
      return { mode: 'HEATMAP_ONLY', intervalMs: 120_000 };
    }
    // 5 batches per sweep every 45s = 6.67 req/min (~2,400 req over 6h)
    return { mode: 'HEATMAP_ONLY', intervalMs: 45_000 };
  }

  return { mode: 'OFF', intervalMs: 0 };
}

export function computePreOpenSnapshot(
  activeUnderlyings: Iterable<string>,
  quotesByKey: ReadonlyMap<string, QuoteMetrics>,
  dateKey: string,
  hhmmssIst: string,
): PreOpenBreadthSnapshot | null {
  let advances = 0;
  let declines = 0;
  let unchanged = 0;

  for (const sym of activeUnderlyings) {
    const q = quotesByKey.get(sym);
    if (!q) continue;
    if (q.ltp > q.prev_close) advances += 1;
    else if (q.ltp < q.prev_close) declines += 1;
    else unchanged += 1;
  }

  if (advances + declines + unchanged === 0) {
    return null;
  }

  return {
    date: dateKey,
    advances,
    declines,
    unchanged,
    captured_at: hhmmssIst,
  };
}

export function buildMarketContextPayload(params: {
  timestamp: string;
  dataSource: MarketContextPayload['data_source'];
  quotesByKey: ReadonlyMap<string, QuoteMetrics>;
  sectorMap: Record<string, string[]>;
  activeUnderlyings: Set<string>;
  fyersSymbolByUnderlying: ReadonlyMap<string, string>;
  preOpenSnapshot: PreOpenBreadthSnapshot;
}): MarketContextPayload {
  const sectors: SectorTilePayload[] = [];
  for (const def of SECTOR_DEFINITIONS) {
    const q = params.quotesByKey.get(def.key);
    if (!q) continue;
    sectors.push({
      key: def.key,
      label: def.label,
      fyers_symbol: def.fyersSymbol,
      ...q,
    });
  }

  const byOpen = rankSectorMovers(
    sectors,
    params.quotesByKey,
    params.sectorMap,
    params.fyersSymbolByUnderlying,
    'chg_open_pct',
  );
  const byPrevClose = rankSectorMovers(
    sectors,
    params.quotesByKey,
    params.sectorMap,
    params.fyersSymbolByUnderlying,
    'chg_prev_pct',
  );
  const breadth = computeBreadthCounts(params.activeUnderlyings, params.quotesByKey);

  return {
    timestamp: params.timestamp,
    data_source: params.dataSource,
    sectors,
    sector_map: params.sectorMap,
    by_open: byOpen,
    by_prev_close: byPrevClose,
    breadth: {
      total_fno: params.activeUnderlyings.size,
      pre_open: params.preOpenSnapshot,
      live_vs_prev: breadth.live_vs_prev,
      live_vs_open: breadth.live_vs_open,
    },
  };
}
