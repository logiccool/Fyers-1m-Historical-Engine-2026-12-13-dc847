import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SECTOR_DEFINITIONS,
  STANDARD_WS_SYMBOL_CAP,
  buildMarketContextPayload,
  computeBreadthCounts,
  computePreOpenSnapshot,
  computeQuoteMetrics,
  filterSectorMapAgainstUniverse,
  getQuotePollPolicy,
  getSocketSubscriptionSymbols,
  isHeatMapOnlyWindow,
  isInPreOpenCaptureWindow,
  rankSectorMovers,
  resolveContextSymbolKey,
  type QuoteMetrics,
  type SectorTilePayload,
} from './marketContextLogic.ts';

test('resolveContextSymbolKey maps sector index tickers and F&O equity tickers accurately', () => {
  assert.equal(resolveContextSymbolKey('NSE:NIFTYBANK-INDEX'), 'NIFTYBANK');
  assert.equal(resolveContextSymbolKey('NSE:FINNIFTY-INDEX'), 'FINNIFTY');
  assert.equal(resolveContextSymbolKey('NSE:SBIN-EQ'), 'SBIN');
  assert.equal(resolveContextSymbolKey('NSE:M&M-EQ'), 'M&M');
  assert.equal(resolveContextSymbolKey('TATASTEEL'), 'TATASTEEL');
});

test('filterSectorMapAgainstUniverse filters excluded symbols against active F&O universe', () => {
  const raw = JSON.parse(
    fs.readFileSync(path.resolve('server/data/fno_sector_map.json'), 'utf8'),
  ) as Record<string, string[]>;
  const active = new Set(['HDFCBANK', 'SBIN', 'TCS', 'INFY', 'TMPV']);
  const filtered = filterSectorMapAgainstUniverse(raw, active);

  assert.deepEqual(filtered['NIFTYBANK'], ['HDFCBANK', 'SBIN']);
  assert.deepEqual(filtered['NIFTYIT'], ['TCS', 'INFY']);
  assert.deepEqual(filtered['NIFTYAUTO'], ['TMPV']);
  assert.deepEqual(filtered['NIFTYMEDIA'], []);
  assert.equal(Object.keys(filtered).length, SECTOR_DEFINITIONS.length);
});

test('computeQuoteMetrics distinguishes gap-down intraday rally vs prev close', () => {
  // Opened gap down at 98.8 (prev close 100), rallied intraday to 100.0 => +1.21% vs open, 0% vs prev close
  const rallyFromOpen = computeQuoteMetrics(100, 98.8, 100);
  assert.ok(rallyFromOpen);
  assert.equal(rallyFromOpen.chg_open_pct, 1.21);
  assert.equal(rallyFromOpen.chg_prev_pct, 0);

  // Fallback to prev_close when open_price is 0
  const preOpenZero = computeQuoteMetrics(102, 0, 100);
  assert.ok(preOpenZero);
  assert.equal(preOpenZero.open, 100);
  assert.equal(preOpenZero.chg_open_pct, 2);
  assert.equal(preOpenZero.chg_prev_pct, 2);
});

test('rankSectorMovers picks top 3 gainers (desc) and top 3 losers (weakest first)', () => {
  const defs = SECTOR_DEFINITIONS.slice(0, 7);
  const openChanges = [2.4, -1.8, 0.9, 1.6, -2.5, 0.2, -0.4];
  const sectors: SectorTilePayload[] = defs.map((d, idx) => ({
    key: d.key,
    label: d.label,
    fyers_symbol: d.fyersSymbol,
    ltp: 100 + openChanges[idx],
    open: 100,
    prev_close: 100,
    chg_open_pct: openChanges[idx],
    chg_prev_pct: openChanges[idx],
  }));

  const quotes = new Map<string, QuoteMetrics>();
  const addQuote = (sym: string, chgOpen: number) => {
    quotes.set(sym, {
      ltp: 100 + chgOpen,
      open: 100,
      prev_close: 100,
      chg_open_pct: chgOpen,
      chg_prev_pct: chgOpen,
    });
  };
  addQuote('HDFCBANK', 3.1);
  addQuote('SBIN', 1.9);
  addQuote('AXISBANK', 2.4);
  addQuote('ICICIBANK', 0.8);
  addQuote('TATASTEEL', -3.2);
  addQuote('SAIL', -2.7);
  addQuote('HINDALCO', -1.5);
  addQuote('VEDL', -4.1);

  const sectorMap: Record<string, string[]> = {
    NIFTYBANK: ['HDFCBANK', 'SBIN', 'AXISBANK', 'ICICIBANK'],
    NIFTYFMCG: ['TATASTEEL', 'SAIL', 'HINDALCO', 'VEDL'],
  };
  const fyersMap = new Map<string, string>([['HDFCBANK', 'NSE:HDFCBANK-EQ']]);

  const ranked = rankSectorMovers(sectors, quotes, sectorMap, fyersMap, 'chg_open_pct');
  assert.deepEqual(
    ranked.top_gainers.map((g) => g.key),
    ['NIFTYBANK', 'NIFTYPHARMA', 'NIFTYAUTO'],
  );
  assert.deepEqual(
    ranked.top_gainers[0].stocks.map((s) => s.symbol),
    ['HDFCBANK', 'AXISBANK', 'SBIN'],
  );

  assert.deepEqual(
    ranked.top_losers.map((l) => l.key),
    ['NIFTYFMCG', 'NIFTYIT', 'NIFTYENERGY'],
  );
  assert.deepEqual(
    ranked.top_losers[0].stocks.map((s) => s.symbol),
    ['VEDL', 'TATASTEEL', 'SAIL'],
  );
});

test('computeBreadthCounts and computePreOpenSnapshot track pre-open vs live open/prev-close', () => {
  const quotes = new Map<string, QuoteMetrics>([
    ['SBIN', { ltp: 810, open: 800, prev_close: 820, chg_open_pct: 1.25, chg_prev_pct: -1.22 }],
    ['TCS', { ltp: 4050, open: 4000, prev_close: 4020, chg_open_pct: 1.25, chg_prev_pct: 0.75 }],
    ['INFY', { ltp: 1800, open: 1800, prev_close: 1810, chg_open_pct: 0, chg_prev_pct: -0.55 }],
  ]);
  const active = new Set(['SBIN', 'TCS', 'INFY']);

  const breadth = computeBreadthCounts(active, quotes);
  // vs prev_close: TCS up, SBIN & INFY down
  assert.deepEqual(breadth.live_vs_prev, { advances: 1, declines: 2, unchanged: 0 });
  // vs open: SBIN & TCS up, INFY unchanged
  assert.deepEqual(breadth.live_vs_open, { advances: 2, declines: 0, unchanged: 1 });

  assert.equal(isInPreOpenCaptureWindow(9 * 60 + 7), false);
  assert.equal(isInPreOpenCaptureWindow(9 * 60 + 8), true);
  assert.equal(isInPreOpenCaptureWindow(9 * 60 + 14), true);
  assert.equal(isInPreOpenCaptureWindow(9 * 60 + 15), false);

  const preOpen = computePreOpenSnapshot(active, quotes, '2026-12-14', '09:09:12 IST');
  assert.deepEqual(preOpen, {
    date: '2026-12-14',
    advances: 1,
    declines: 2,
    unchanged: 0,
    captured_at: '09:09:12 IST',
  });

  const payload = buildMarketContextPayload({
    timestamp: '2026-12-14T09:09:12+05:30',
    dataSource: 'FYERS_REST',
    quotesByKey: quotes,
    sectorMap: { NIFTYIT: ['TCS', 'INFY'] },
    activeUnderlyings: active,
    fyersSymbolByUnderlying: new Map([['TCS', 'NSE:TCS-EQ']]),
    preOpenSnapshot: preOpen!,
  });
  assert.equal(payload.breadth.total_fno, 3);
  assert.equal(payload.breadth.pre_open.advances, 1);
  assert.equal(payload.breadth.live_vs_open.advances, 2);
});

test('getSocketSubscriptionSymbols respects Fyers Standard 100-symbol cap', () => {
  const fnoSymbols = Array.from({ length: 218 }, (_, i) => `NSE:STOCK${i}-EQ`);
  const sectorSymbols = SECTOR_DEFINITIONS.map((d) => d.fyersSymbol);

  const std = getSocketSubscriptionSymbols('STANDARD', fnoSymbols, sectorSymbols);
  assert.equal(std.length, sectorSymbols.length);
  assert.ok(std.length <= STANDARD_WS_SYMBOL_CAP);
  assert.deepEqual(std, sectorSymbols);

  const prime = getSocketSubscriptionSymbols('PRIME', fnoSymbols, sectorSymbols);
  assert.equal(prime.length, fnoSymbols.length + sectorSymbols.length);
});

test('isHeatMapOnlyWindow and getQuotePollPolicy gate post-15m updates accurately', () => {
  const sec = (h: number, m: number, s = 0) => h * 3600 + m * 60 + s;

  assert.equal(isHeatMapOnlyWindow(true, sec(9, 30, 30)), false);
  assert.equal(isHeatMapOnlyWindow(true, sec(9, 30, 31)), true);
  assert.equal(isHeatMapOnlyWindow(true, sec(15, 30, 30)), true);
  assert.equal(isHeatMapOnlyWindow(true, sec(15, 30, 31)), false);
  assert.equal(isHeatMapOnlyWindow(false, sec(11, 0, 0)), false);

  assert.deepEqual(
    getQuotePollPolicy({ isWeekday: true, secondOfDay: sec(9, 8, 0), planTier: 'STANDARD', socketConnected: false }),
    { mode: 'PRE_OPEN', intervalMs: 15_000 },
  );
  assert.deepEqual(
    getQuotePollPolicy({ isWeekday: true, secondOfDay: sec(9, 15, 0), planTier: 'STANDARD', socketConnected: true }),
    { mode: 'OPENING_15M', intervalMs: 8_000 },
  );
  assert.deepEqual(
    getQuotePollPolicy({ isWeekday: true, secondOfDay: sec(9, 30, 31), planTier: 'STANDARD', socketConnected: true }),
    { mode: 'HEATMAP_ONLY', intervalMs: 45_000 },
  );
  assert.deepEqual(
    getQuotePollPolicy({ isWeekday: true, secondOfDay: sec(15, 31, 0), planTier: 'STANDARD', socketConnected: false }),
    { mode: 'OFF', intervalMs: 0 },
  );
});
