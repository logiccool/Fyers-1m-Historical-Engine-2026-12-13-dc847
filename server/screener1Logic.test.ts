import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandleTuple } from './types.ts';
import {
  buildDailyChartSeries,
  escapeCsvCell,
  evaluateStockScreener1,
  groupCandlesIntoTradingDays,
  serializeScreener1Csv,
} from './screener1Logic.ts';

function istEpoch(year: number, month: number, day: number, hour: number, minute: number): number {
  const utcMs = Date.UTC(year, month - 1, day, hour, minute) - (5 * 3600 + 30 * 60) * 1000;
  return Math.floor(utcMs / 1000);
}

function makeDayCandles(
  year: number,
  month: number,
  day: number,
  openVolPerMin: number,
  otherVolPerMin: number,
  openPrice = 100,
  close0919 = 102,
  open0920 = 102,
  close1529 = 105,
): CandleTuple[] {
  const rows: CandleTuple[] = [];
  // 09:15 .. 09:19 (5 bars)
  for (let m = 0; m < 5; m++) {
    rows.push([
      istEpoch(year, month, day, 9, 15 + m),
      m === 0 ? openPrice : openPrice + 0.5,
      openPrice + 3,
      openPrice - 0.5,
      m === 4 ? close0919 : openPrice + 1,
      openVolPerMin,
    ]);
  }
  // 09:20 .. 09:24 (5 bars)
  for (let m = 0; m < 5; m++) {
    rows.push([
      istEpoch(year, month, day, 9, 20 + m),
      m === 0 ? open0920 : open0920 + 0.2,
      open0920 + 1,
      open0920 - 0.5,
      open0920 + 0.4,
      otherVolPerMin,
    ]);
  }
  // 15:25 .. 15:29 (5 bars)
  for (let m = 0; m < 5; m++) {
    rows.push([
      istEpoch(year, month, day, 15, 25 + m),
      close1529 - 0.3,
      close1529 + 0.5,
      close1529 - 0.5,
      m === 4 ? close1529 : close1529 - 0.1,
      otherVolPerMin,
    ]);
  }
  return rows;
}

test('groupCandlesIntoTradingDays resamples 09:15..09:19 into 5m bar and ignores pre/post session', () => {
  const preOpen: CandleTuple = [istEpoch(2026, 12, 11, 9, 14), 100, 100, 100, 100, 999_999];
  const postClose: CandleTuple = [istEpoch(2026, 12, 11, 15, 30), 100, 100, 100, 100, 999_999];
  const dayCandles = makeDayCandles(2026, 12, 11, 1000, 500);
  const days = groupCandlesIntoTradingDays([preOpen, ...dayCandles, postClose]);

  assert.equal(days.length, 1);
  assert.equal(days[0].dateKey, '2026-12-11');
  assert.equal(days[0].fiveMinBars.length, 3);
  assert.equal(days[0].fiveMinBars[0].timeLabel, '09:15 IST');
  assert.equal(days[0].fiveMinBars[0].volume, 5000);
  assert.equal(days[0].open0920, 102);
  assert.equal(days[0].close1529, 105);
});

test('evaluateStockScreener1 triggers when T0 09:15 5m volume exceeds 3-day peak across holiday gap', () => {
  // Wed Dec 09, Thu Dec 10 (max 5m vol = 2000 * 5 = 10,000), Fri Dec 11 (holiday skipped), Mon Dec 14 (T0: 2500*5 = 12,500 > 10,000)
  // Include Tue Dec 08 too so we have 3 baseline days (Dec 08, Dec 09, Dec 10) before Mon Dec 14
  const c0 = makeDayCandles(2026, 12, 8, 1200, 800); // max 6,000
  const c1 = makeDayCandles(2026, 12, 9, 1500, 900); // max 7,500
  const c2 = makeDayCandles(2026, 12, 10, 1400, 2000); // max 10,000 at 09:20
  // T0 Mon Dec 14: 09:15 = 3000/min = 15,000 total (> 10,000). Cumulative crosses 10,000 on 4th minute (09:18:00 IST = 12,000)
  const c3 = makeDayCandles(2026, 12, 14, 3000, 1000, 200, 205, 205, 215.25);

  const days = groupCandlesIntoTradingDays([...c0, ...c1, ...c2, ...c3]);
  const res = evaluateStockScreener1(
    { symbol: 'NSE:TRENT-EQ', underlying: 'TRENT', name: 'TRENT LTD', lot_size: 100 },
    days,
  );

  assert.equal(res.events.length, 1);
  const ev = res.events[0];
  assert.equal(ev.dateKey, '2026-12-14');
  assert.equal(ev.volume0915, 15_000);
  assert.equal(ev.maxVol3d, 10_000);
  assert.equal(ev.maxVol3dDate, '2026-12-10');
  assert.equal(ev.maxVol3dTime, '09:20 IST');
  assert.equal(ev.breakoutRatio, 1.5);
  assert.equal(ev.bias, 'BULLISH');
  assert.equal(ev.triggerTime, '09:18:00 IST');
  assert.equal(ev.candleChangePct, 2.5);
  assert.equal(ev.followThroughPct, 5);
  assert.deepEqual(ev.baselineDates, ['2026-12-08', '2026-12-09', '2026-12-10']);
});

test('evaluateStockScreener1 does NOT trigger when T0 09:15 5m volume equals or is below 3-day peak', () => {
  const c0 = makeDayCandles(2026, 12, 8, 1000, 1000);
  const c1 = makeDayCandles(2026, 12, 9, 1000, 1000);
  const c2 = makeDayCandles(2026, 12, 10, 2000, 1000); // 10,000 peak
  const c3 = makeDayCandles(2026, 12, 11, 2000, 900); // exactly 10,000 (not strictly greater)

  const days = groupCandlesIntoTradingDays([...c0, ...c1, ...c2, ...c3]);
  const res = evaluateStockScreener1(
    { symbol: 'NSE:SBIN-EQ', underlying: 'SBIN', name: 'SBI', lot_size: 750 },
    days,
  );

  assert.equal(res.events.length, 0);
  assert.ok(res.latestBaseline !== null);
  assert.equal(res.latestBaseline?.max_5m_vol_3d, 10_000);
});

test('buildDailyChartSeries aggregates daily counts across evaluated trading days', () => {
  const days = groupCandlesIntoTradingDays([
    ...makeDayCandles(2026, 12, 8, 1000, 1000),
    ...makeDayCandles(2026, 12, 9, 1000, 1000),
    ...makeDayCandles(2026, 12, 10, 1000, 1000),
    ...makeDayCandles(2026, 12, 11, 3000, 1000, 100, 98), // Bearish trigger on 2026-12-11
  ]);
  const res = evaluateStockScreener1(
    { symbol: 'NSE:RELIANCE-EQ', underlying: 'RELIANCE', name: 'RELIANCE', lot_size: 250 },
    days,
  );
  const series = buildDailyChartSeries(['2026-12-10', '2026-12-11'], res.events);
  assert.equal(series.length, 2);
  assert.equal(series[0].totalTriggers, 0);
  assert.equal(series[1].totalTriggers, 1);
  assert.equal(series[1].bearishCount, 1);
  assert.equal(series[1].topSymbol, 'RELIANCE');
});

test('escapeCsvCell prevents spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(escapeCsvCell('+1.5%'), "'+1.5%");
  const csv = serializeScreener1Csv([]);
  assert.match(csv, /^Date,Symbol,Trigger Time/);
});
