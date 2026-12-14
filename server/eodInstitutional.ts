import fs from 'node:fs';
import path from 'node:path';
import type { CandleTuple } from './types.ts';
import type { EodHotPick, EodHotlistPayload, LateDayBias } from './superScreenTypes.ts';
import { epochToIstParts, splitCsvLine } from './pureLogic.ts';
import { rebuildScreener3DailyMatrix } from './screener3History.ts';
import { filterScreener3Matrix } from './screener3Logic.ts';
import { getScreener3Rules } from './config.ts';
import {
  DATA_ROOT,
  atomicWriteJsonSync,
  listMonthlyShardFiles,
  readJsonSafe,
  readMonthlyShard,
} from './storage.ts';
import { getCachedUniverse } from './universe.ts';
import { telemetry } from './events.ts';

export const EOD_DELIVERY_HISTORY_PATH = path.join(
  DATA_ROOT,
  'cache',
  'eod_delivery_history.json',
);
export const TOMORROWS_HOTLIST_PATH = path.join(
  DATA_ROOT,
  'cache',
  'tomorrows_hotlist.json',
);

const NSE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://www.nseindia.com/',
};

export interface DeliveryRecord {
  date: string;
  deliv_qty: number;
  deliv_pct: number;
}

export interface ParsedDeliveryMetrics {
  traded_qty: number;
  deliv_qty: number;
  deliv_pct: number;
  deliv_ratio_20d: number;
  is_delivery_spike: boolean;
}

export interface BulkBlockDealItem {
  type: 'BULK' | 'BLOCK';
  client: string;
  side: string;
  qty: string;
  price: string;
}

export interface LateDayAccumulationResult {
  underlying: string;
  close: number;
  day_chg_pct: number;
  final_45m_vol_pct: number;
  close_range_pos_pct: number;
  late_day_bias: LateDayBias;
}

/**
 * Computes institutional TWAP/VWAP accumulation or distribution in the final 45 minutes
 * (14:45–15:29 IST) from a single trading day's 1m candles.
 */
export function computeLateDayAccumulation(
  underlying: string,
  sessionBars: readonly CandleTuple[],
): LateDayAccumulationResult | null {
  if (sessionBars.length === 0) return null;

  const sorted = [...sessionBars].sort((a, b) => a[0] - b[0]);
  let totalVol = 0;
  let final45mVol = 0;
  let dayHigh = -Infinity;
  let dayLow = Infinity;
  let dayOpen: number | null = null;
  let dayClose: number | null = null;

  for (const [epoch, o, h, l, c, v] of sorted) {
    const { hour, minute } = epochToIstParts(epoch);
    const minsFromOpen = hour * 60 + minute - (9 * 60 + 15);
    if (minsFromOpen < 0 || minsFromOpen >= 375) continue;

    if (dayOpen === null) dayOpen = o;
    dayClose = c;
    totalVol += v;
    if (h > dayHigh) dayHigh = h;
    if (l < dayLow) dayLow = l;
    if (minsFromOpen >= 330) {
      // 14:45 IST onward
      final45mVol += v;
    }
  }

  if (dayOpen === null || dayClose === null || dayOpen <= 0 || totalVol <= 0 || dayHigh <= dayLow) {
    return null;
  }

  const finalSharePct = (final45mVol / totalVol) * 100;
  const dayChgPct = ((dayClose - dayOpen) / dayOpen) * 100;
  const closePosPct = ((dayClose - dayLow) / (dayHigh - dayLow)) * 100;

  let bias: LateDayBias = null;
  if (finalSharePct >= 30 && closePosPct >= 85 && dayChgPct > 0.5) {
    bias = 'BULLISH_CLOSE_ACCUMULATION';
  } else if (finalSharePct >= 30 && closePosPct <= 15 && dayChgPct < -0.5) {
    bias = 'BEARISH_CLOSE_DISTRIBUTION';
  }

  return {
    underlying,
    close: Number(dayClose.toFixed(2)),
    day_chg_pct: Number(dayChgPct.toFixed(2)),
    final_45m_vol_pct: Number(finalSharePct.toFixed(1)),
    close_range_pos_pct: Number(closePosPct.toFixed(1)),
    late_day_bias: bias,
  };
}

/**
 * Parses NSE MTO_DDMMYYYY.DAT text and updates the rolling 30-day delivery history file.
 * Supports both official MTO format (`20,SYMBOL,SERIES,TRADED_QTY,DELIV_QTY,DELIV_PCT`)
 * and common CSV uploads (`SYMBOL,SERIES,TRADED_QTY,DELIV_QTY,DELIV_PCT`).
 */
export function parseNseMtoText(
  rawText: string,
  sessionDate: string,
  activeUnderlyings: Set<string>,
  historyPath: string | null = EOD_DELIVERY_HISTORY_PATH,
): Record<string, ParsedDeliveryMetrics> {
  let history: Record<string, DeliveryRecord[]> = {};
  if (historyPath) {
    try {
      history =
        historyPath === EOD_DELIVERY_HISTORY_PATH
          ? (readJsonSafe<Record<string, DeliveryRecord[]>>(historyPath) ?? {})
          : fs.existsSync(historyPath)
            ? (JSON.parse(fs.readFileSync(historyPath, 'utf8')) as Record<string, DeliveryRecord[]>)
            : {};
    } catch {
      history = {};
    }
  }

  const todayDelivery: Record<string, ParsedDeliveryMetrics> = {};

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = splitCsvLine(line);

    let sym = '';
    let series = '';
    let tradedStr = '';
    let delivStr = '';
    let pctStr = '';

    if (parts.length >= 6 && parts[0] === '20') {
      sym = (parts[1] || '').toUpperCase();
      series = (parts[2] || '').toUpperCase();
      tradedStr = parts[3] || '';
      delivStr = parts[4] || '';
      pctStr = parts[5] || '';
    } else if (parts.length >= 5 && parts[1]?.toUpperCase() === 'EQ') {
      sym = (parts[0] || '').toUpperCase();
      series = 'EQ';
      tradedStr = parts[2] || '';
      delivStr = parts[3] || '';
      pctStr = parts[4] || '';
    } else {
      continue;
    }

    if (series !== 'EQ' || !activeUnderlyings.has(sym)) continue;

    const tradedQty = Number.parseFloat(tradedStr);
    const delivQty = Number.parseFloat(delivStr);
    const delivPct = Number.parseFloat(pctStr);
    if (!Number.isFinite(tradedQty) || !Number.isFinite(delivQty) || !Number.isFinite(delivPct)) {
      continue;
    }

    const existing = Array.isArray(history[sym]) ? history[sym] : [];
    const filtered = existing.filter((x) => x.date !== sessionDate);
    const prior20 = filtered.slice(-20).map((x) => x.deliv_qty);
    const avg20d =
      prior20.length > 0
        ? prior20.reduce((sum, val) => sum + val, 0) / prior20.length
        : delivQty;
    const delivRatio = avg20d > 0 ? delivQty / avg20d : 1;

    filtered.push({ date: sessionDate, deliv_qty: delivQty, deliv_pct: delivPct });
    history[sym] = filtered.slice(-30);

    todayDelivery[sym] = {
      traded_qty: Math.round(tradedQty),
      deliv_qty: Math.round(delivQty),
      deliv_pct: Number(delivPct.toFixed(2)),
      deliv_ratio_20d: Number(delivRatio.toFixed(2)),
      is_delivery_spike: delivRatio >= 2.0 && delivPct >= 50.0,
    };
  }

  if (historyPath && Object.keys(todayDelivery).length > 0) {
    try {
      if (historyPath === EOD_DELIVERY_HISTORY_PATH) {
        atomicWriteJsonSync(historyPath, history, false);
      } else {
        fs.mkdirSync(path.dirname(historyPath), { recursive: true });
        fs.writeFileSync(historyPath, JSON.stringify(history), 'utf8');
      }
    } catch {
      // Non-fatal cache write failure
    }
  }

  return todayDelivery;
}

export async function fetchNseEodFeeds(
  sessionDateIso: string,
  activeUnderlyings: Set<string>,
): Promise<{
  delivery: Record<string, ParsedDeliveryMetrics>;
  deals: Record<string, BulkBlockDealItem[]>;
  mtoStatus: string;
  dealsStatus: string;
}> {
  const [y, m, d] = sessionDateIso.split('-');
  const ddmmyyyy = `${d}${m}${y}`;
  const mtoUrl = `https://nsearchives.nseindia.com/archives/equities/mto/MTO_${ddmmyyyy}.DAT`;
  const dealsUrl = 'https://www.nseindia.com/api/snapshot-capital-market-largedeal';

  let delivery: Record<string, ParsedDeliveryMetrics> = {};
  const deals: Record<string, BulkBlockDealItem[]> = {};
  let mtoStatus = 'Unavailable';
  let dealsStatus = 'Unavailable';

  let cookieHeader = '';
  try {
    const homeResp = await fetch('https://www.nseindia.com', {
      headers: NSE_HEADERS,
      signal: AbortSignal.timeout(10_000),
    });
    const setCookies = homeResp.headers.getSetCookie?.() ?? [];
    if (setCookies.length > 0) {
      cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
    }
  } catch {
    // Proceed without cookies; nsearchives MTO often works directly
  }

  try {
    const rMto = await fetch(mtoUrl, {
      headers: cookieHeader ? { ...NSE_HEADERS, Cookie: cookieHeader } : NSE_HEADERS,
      signal: AbortSignal.timeout(12_000),
    });
    if (rMto.ok) {
      const txt = await rMto.text();
      if (txt.includes('20,')) {
        delivery = parseNseMtoText(txt, sessionDateIso, activeUnderlyings);
        mtoStatus = `Loaded ${Object.keys(delivery).length} F&O delivery records (${ddmmyyyy})`;
      } else {
        mtoStatus = 'NSE MTO format unrecognized';
      }
    } else {
      mtoStatus = `NSE MTO HTTP ${rMto.status} (upload fallback available)`;
    }
  } catch (err) {
    mtoStatus = `NSE MTO error: ${err instanceof Error ? err.message : 'Network error'}`;
  }

  try {
    const rDeals = await fetch(dealsUrl, {
      headers: cookieHeader ? { ...NSE_HEADERS, Cookie: cookieHeader } : NSE_HEADERS,
      signal: AbortSignal.timeout(12_000),
    });
    if (rDeals.ok) {
      const payload = (await rDeals.json()) as {
        BULK_DEALS_DATA?: Array<Record<string, unknown>>;
        BLOCK_DEALS_DATA?: Array<Record<string, unknown>>;
      };
      let totalDeals = 0;
      for (const bucket of ['BULK_DEALS_DATA', 'BLOCK_DEALS_DATA'] as const) {
        const rows = Array.isArray(payload[bucket]) ? payload[bucket]! : [];
        for (const row of rows) {
          const sym = String(row['symbol'] ?? '').trim().toUpperCase();
          if (!activeUnderlyings.has(sym)) continue;
          if (!deals[sym]) deals[sym] = [];
          deals[sym].push({
            type: bucket === 'BULK_DEALS_DATA' ? 'BULK' : 'BLOCK',
            client: String(row['clientName'] ?? 'Institutional'),
            side: String(row['buySell'] ?? ''),
            qty: String(row['qty'] ?? ''),
            price: String(row['watp'] ?? ''),
          });
          totalDeals += 1;
        }
      }
      dealsStatus = `Loaded ${totalDeals} institutional deal(s)`;
    } else {
      dealsStatus = `NSE Deals HTTP ${rDeals.status}`;
    }
  } catch (err) {
    dealsStatus = `NSE Deals error: ${err instanceof Error ? err.message : 'Network error'}`;
  }

  return { delivery, deals, mtoStatus, dealsStatus };
}

/**
 * Pure Stage-1 EOD Hotlist scorer combining 45m late-day accumulation, NSE cash delivery spikes,
 * Bulk/Block deals, and Screener 3 20D high breakout/coil proximity.
 */
export function buildTomorrowsHotlist(params: {
  sessionDate: string;
  entries: Array<{ symbol: string; underlying: string }>;
  latestSessionBarsByUnderlying: ReadonlyMap<string, CandleTuple[]>;
  deliveryMap: Record<string, ParsedDeliveryMetrics>;
  dealsMap: Record<string, BulkBlockDealItem[]>;
  screener3BreakoutUnderlyings: Set<string>;
  near20dHighUnderlyings: Set<string>;
}): EodHotPick[] {
  const hotlist: EodHotPick[] = [];

  for (const entry of params.entries) {
    const und = entry.underlying.trim().toUpperCase();
    const bars = params.latestSessionBarsByUnderlying.get(und) ?? [];
    const late = computeLateDayAccumulation(und, bars);
    if (!late) continue;

    const deliv = params.deliveryMap[und];
    const deals = params.dealsMap[und] ?? [];

    let score = 0;
    const reasons: string[] = [];

    // 1. Final 45m accumulation/distribution (Max 35 pts)
    if (late.late_day_bias === 'BULLISH_CLOSE_ACCUMULATION') {
      score += 35;
      reasons.push(`Final-45m Surge (${late.final_45m_vol_pct}% vol, closed near high)`);
    } else if (late.late_day_bias === 'BEARISH_CLOSE_DISTRIBUTION') {
      score += 35;
      reasons.push(`Final-45m Dump (${late.final_45m_vol_pct}% vol, closed near low)`);
    } else if (late.final_45m_vol_pct >= 26) {
      score += 15;
      reasons.push(`Late Vol ${late.final_45m_vol_pct}%`);
    }

    // 2. NSE Cash Delivery Spike (Max 35 pts)
    if (deliv?.is_delivery_spike) {
      score += 35;
      reasons.push(`Delivery ${deliv.deliv_ratio_20d}x (${deliv.deliv_pct}%)`);
    } else if (deliv && deliv.deliv_pct >= 55) {
      score += 15;
      reasons.push(`High Deliv ${deliv.deliv_pct}%`);
    }

    // 3. NSE Bulk / Block Deal (Max 20 pts)
    if (deals.length > 0) {
      score += 20;
      const top = deals[0];
      reasons.push(`${top.type} ${top.side} (${top.client.slice(0, 22)})`);
    }

    // 4. Daily 20D High Breakout / Proximity (Max 15 pts)
    if (params.screener3BreakoutUnderlyings.has(und)) {
      score += 15;
      reasons.push('20D High Breakout');
    } else if (params.near20dHighUnderlyings.has(und)) {
      score += 10;
      reasons.push('Within 0.8% of 20D High');
    }

    if (score >= 25 && reasons.length > 0) {
      hotlist.push({
        symbol: entry.symbol,
        underlying: und,
        tier: 'HOT_PICK',
        eod_score: score,
        bias: late.late_day_bias === 'BEARISH_CLOSE_DISTRIBUTION' ? 'BEARISH' : 'BULLISH',
        close: late.close,
        day_chg_pct: late.day_chg_pct,
        final_45m_vol_pct: late.final_45m_vol_pct,
        close_range_pos_pct: late.close_range_pos_pct,
        deliv_pct: deliv?.deliv_pct ?? null,
        deliv_ratio_20d: deliv?.deliv_ratio_20d ?? null,
        deals_count: deals.length,
        reasons,
      });
    }
  }

  hotlist.sort((a, b) => b.eod_score - a.eod_score || Math.abs(b.day_chg_pct) - Math.abs(a.day_chg_pct));
  return hotlist.slice(0, 25);
}

/**
 * Loads the latest completed session's 1m candles per stock from Phase-1 shards,
 * checks Screener 3 20D high breakouts/coils, fetches NSE EOD feeds (or parses uploaded MTO),
 * and persists `data/cache/tomorrows_hotlist.json`.
 */
export async function runEodInstitutionalScan(overrideMtoText?: string): Promise<EodHotlistPayload> {
  const { entries } = getCachedUniverse();
  const activeUnderlyings = new Set(entries.map((e) => e.underlying.trim().toUpperCase()));

  // Determine latest completed session date from Screener 3 daily matrix
  const matrix = rebuildScreener3DailyMatrix(false);
  const latestDateKey =
    matrix.evaluated_dates.length > 0
      ? matrix.evaluated_dates[matrix.evaluated_dates.length - 1]
      : null;

  if (!latestDateKey || entries.length === 0) {
    const empty: EodHotlistPayload = {
      session_date: latestDateKey,
      generated_at: new Date().toISOString(),
      mto_status: 'No synced historical session found',
      deals_status: 'Skipped',
      picks: [],
    };
    atomicWriteJsonSync(TOMORROWS_HOTLIST_PATH, empty, true);
    return empty;
  }

  const rules = getScreener3Rules();
  const s3Filtered = filterScreener3Matrix(matrix.series, matrix.evaluated_dates, rules, {
    days: 30,
    latestGlobalEpoch: matrix.latest_global_epoch,
  });
  const s3BreakoutUnderlyings = new Set(
    s3Filtered.latestCompletedMatches.map((m) => m.underlying.trim().toUpperCase()),
  );

  // Near 20D high (within 0.8%) from completed bars
  const near20dHighUnderlyings = new Set<string>();
  const lookback = rules.high_lookback_days;
  for (const s of matrix.series) {
    if (s.bars.length < lookback + 1) continue;
    const latestBar = s.bars[s.bars.length - 1];
    if (latestBar.dateKey !== latestDateKey) continue;
    const priorSlice = s.bars.slice(-(lookback + 1), -1);
    let maxHigh = 0;
    for (const b of priorSlice) {
      if (b.high > maxHigh) maxHigh = b.high;
    }
    if (maxHigh > 0 && latestBar.close <= maxHigh && latestBar.close >= maxHigh * 0.992) {
      near20dHighUnderlyings.add(s.underlying.trim().toUpperCase());
    }
  }

  // Read latest session 1m bars for each F&O stock from the single matching monthly shard
  const monthKey = latestDateKey.slice(0, 7);
  const latestBarsByUnderlying = new Map<string, CandleTuple[]>();
  for (const entry of entries) {
    const files = listMonthlyShardFiles(entry.symbol);
    const targetFile = `${monthKey}.json`;
    const shardMonth = files.includes(targetFile)
      ? monthKey
      : files.length > 0
        ? files[files.length - 1].replace('.json', '')
        : null;
    if (!shardMonth) continue;

    const candles = readMonthlyShard(entry.symbol, shardMonth);
    const sessionBars = candles.filter((c) => epochToIstParts(c[0]).dateKey === latestDateKey);
    if (sessionBars.length > 0) {
      latestBarsByUnderlying.set(entry.underlying.trim().toUpperCase(), sessionBars);
    }
  }

  let deliveryMap: Record<string, ParsedDeliveryMetrics> = {};
  let dealsMap: Record<string, BulkBlockDealItem[]> = {};
  let mtoStatus = '';
  let dealsStatus = 'Not fetched (manual MTO upload)';

  if (overrideMtoText && overrideMtoText.trim().length > 0) {
    deliveryMap = parseNseMtoText(overrideMtoText, latestDateKey, activeUnderlyings);
    mtoStatus = `Uploaded MTO parsed (${Object.keys(deliveryMap).length} F&O records)`;
  } else {
    const feeds = await fetchNseEodFeeds(latestDateKey, activeUnderlyings);
    deliveryMap = feeds.delivery;
    dealsMap = feeds.deals;
    mtoStatus = feeds.mtoStatus;
    dealsStatus = feeds.dealsStatus;
  }

  const picks = buildTomorrowsHotlist({
    sessionDate: latestDateKey,
    entries,
    latestSessionBarsByUnderlying: latestBarsByUnderlying,
    deliveryMap,
    dealsMap,
    screener3BreakoutUnderlyings: s3BreakoutUnderlyings,
    near20dHighUnderlyings,
  });

  const payload: EodHotlistPayload = {
    session_date: latestDateKey,
    generated_at: new Date().toISOString(),
    mto_status: mtoStatus,
    deals_status: dealsStatus,
    picks,
  };
  atomicWriteJsonSync(TOMORROWS_HOTLIST_PATH, payload, true);
  telemetry.log(
    'SUCCESS',
    `Stage 1 EOD Hotlist scan complete for ${latestDateKey}: ${picks.length} HOT PICK(s) (${mtoStatus}).`,
  );
  return payload;
}

export function loadCachedHotlist(): EodHotlistPayload {
  const saved = readJsonSafe<EodHotlistPayload>(TOMORROWS_HOTLIST_PATH);
  if (saved && Array.isArray(saved.picks)) {
    return saved;
  }
  return {
    session_date: null,
    generated_at: '',
    mto_status: 'Not run yet',
    deals_status: 'Not run yet',
    picks: [],
  };
}
