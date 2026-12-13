import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandleTuple } from './types.ts';
import {
  buildScreener2DailyChartSeries,
  compute15mOpeningSummaries,
  computeLiveOpeningTurnoverCr,
  filterScreener2Matrix,
  serializeScreener2Csv,
} from './screener2Logic.ts';

function istEpoch(year: number, month: number, day: number, hour: number, minute: number): number {
  const utcMs = Date.UTC(year, month - 1, day, hour, minute) - (5 * 3600 + 30 * 60) * 1000;
  return Math.floor(utcMs / 1000);
}

function make15mSessionCandles(options: {
  year: number;
  month: number;
  day: number;
  open0915: number;
  highPerBar: number;
  lowPerBar: number;
  closePerBar: number;
  close0929: number;
  volPer1mBar: number;
  open0930?: number;
  close1529?: number;
}): CandleTuple[] {
  const rows: CandleTuple[] = [];
  const {
    year,
    month,
    day,
    open0915,
    highPerBar,
    lowPerBar,
    closePerBar,
    close0929,
    volPer1mBar,
    open0930,
    close1529,
  } = options;

  // 15 bars from 09:15 to 09:29 IST
  for (let m = 0; m < 15; m++) {
    rows.push([
      istEpoch(year, month, day, 9, 15 + m),
      m === 0 ? open0915 : closePerBar,
      highPerBar,
      lowPerBar,
      m === 14 ? close0929 : closePerBar,
      volPer1mBar,
    ]);
  }

  if (open0930 !== undefined) {
    rows.push([
      istEpoch(year, month, day, 9, 30),
      open0930,
      open0930 + 1,
      open0930 - 1,
      open0930 + 0.5,
      1000,
    ]);
  }
  if (close1529 !== undefined) {
    rows.push([
      istEpoch(year, month, day, 15, 29),
      close1529 - 0.5,
      close1529 + 0.5,
      close1529 - 1,
      close1529,
      1000,
    ]);
  }
  return rows;
}

test('computeLiveOpeningTurnoverCr uses ATP when available and falls back to LTP', () => {
  // 2000 * 100_000 / 10_000_000 = 20.00 Cr
  assert.equal(computeLiveOpeningTurnoverCr(2000, 2050, 100_000), 20);
  // ATP absent -> falls back to LTP: 2050 * 100_000 / 10_000_000 = 20.50 Cr
  assert.equal(computeLiveOpeningTurnoverCr(0, 2050, 100_000), 20.5);
  assert.equal(computeLiveOpeningTurnoverCr(2000, 2050, 0), 0);
});

test('compute15mOpeningSummaries calculates 1m typical price summation turnover and follow-through accurately', () => {
  // 14 bars with (H=103, L=97, C=100) => typical=100, plus 15th bar with (H=103, L=97, C=103) => typical=101
  // Let's keep all bars uniform typical price=1000 except close0929=1000 for clean math first,
  // and test bias + follow-through separately.
  const preOpen: CandleTuple = [istEpoch(2026, 12, 10, 9, 14), 1000, 1000, 1000, 1000, 500_000];
  const postClose: CandleTuple = [istEpoch(2026, 12, 10, 15, 30), 1000, 1000, 1000, 1000, 500_000];
  const session = make15mSessionCandles({
    year: 2026,
    month: 12,
    day: 10,
    open0915: 1000,
    highPerBar: 1020,
    lowPerBar: 980,
    closePerBar: 1000, // typical = (1020+980+1000)/3 = 1000
    close0929: 1030, // 15th bar typical = (1020+980+1030)/3 = 1010
    volPer1mBar: 20_000, // total 15m vol = 300,000
    open0930: 1030,
    close1529: 1081.5, // +5.00% rest-of-day move
  });

  // Expected INR turnover = 14 * (1000 * 20,000) + 1 * (1010 * 20,000)
  // = 280,000,000 + 20,200,000 = 300,200,000 = 30.02 Cr
  const { rows, evaluatedDates } = compute15mOpeningSummaries(
    { symbol: 'NSE:TRENT-EQ', underlying: 'TRENT', name: 'TRENT LTD', lot_size: 100 },
    [preOpen, ...session, postClose],
  );

  assert.deepEqual(evaluatedDates, ['2026-12-10']);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].volume15m, 300_000);
  assert.equal(rows[0].turnoverCr, 30.02);
  assert.equal(rows[0].bias, 'BULLISH');
  assert.equal(rows[0].candleChangePct, 3);
  assert.equal(rows[0].followThroughPct, 5);
});

test('filterScreener2Matrix slices dynamically by threshold and lookback window', () => {
  const day1 = make15mSessionCandles({
    year: 2026,
    month: 12,
    day: 9,
    open0915: 1000,
    highPerBar: 1000,
    lowPerBar: 1000,
    closePerBar: 1000,
    close0929: 990, // Bearish
    volPer1mBar: 20_000, // ~30 Cr
    open0930: 990,
    close1529: 980.1,
  });
  const day2 = make15mSessionCandles({
    year: 2026,
    month: 12,
    day: 10,
    open0915: 2000,
    highPerBar: 2000,
    lowPerBar: 2000,
    closePerBar: 2000,
    close0929: 2040, // Bullish
    volPer1mBar: 20_000, // ~60 Cr
    open0930: 2040,
    close1529: 2100,
  });

  const summaryA = compute15mOpeningSummaries(
    { symbol: 'NSE:SBIN-EQ', underlying: 'SBIN', name: 'SBI', lot_size: 750 },
    day1,
  );
  const summaryB = compute15mOpeningSummaries(
    { symbol: 'NSE:RELIANCE-EQ', underlying: 'RELIANCE', name: 'RELIANCE', lot_size: 250 },
    day2,
  );

  const allRows = [...summaryA.rows, ...summaryB.rows];
  const allDates = [...summaryA.evaluatedDates, ...summaryB.evaluatedDates];
  const latestEpoch = istEpoch(2026, 12, 10, 15, 29);

  // At 20 Cr threshold -> both stocks qualify
  const res20 = filterScreener2Matrix(allRows, allDates, {
    minTurnoverCr: 20,
    days: 30,
    latestGlobalEpoch: latestEpoch,
  });
  assert.equal(res20.latestCompletedDateKey, '2026-12-10');
  assert.equal(res20.latestCompletedMatches.length, 1);
  assert.equal(res20.latestCompletedMatches[0].underlying, 'RELIANCE');
  assert.equal(res20.backtestHistory.total_triggers, 2);
  assert.equal(res20.backtestHistory.bullish_pct, 50);
  assert.equal(res20.backtestHistory.bearish_pct, 50);
  assert.equal(res20.backtestHistory.highest_turnover?.underlying, 'RELIANCE');

  // Raise threshold dynamically to 50 Cr -> only RELIANCE qualifies
  const res50 = filterScreener2Matrix(allRows, allDates, {
    minTurnoverCr: 50,
    days: 30,
    latestGlobalEpoch: latestEpoch,
  });
  assert.equal(res50.backtestHistory.total_triggers, 1);
  assert.equal(res50.backtestHistory.events[0].underlying, 'RELIANCE');
  assert.equal(res50.backtestHistory.daily_chart.length, 2);
  assert.equal(res50.backtestHistory.daily_chart[0].totalTriggers, 0);
  assert.equal(res50.backtestHistory.daily_chart[1].totalTriggers, 1);
});

test('buildScreener2DailyChartSeries and serializeScreener2Csv format cleanly', () => {
  const chart = buildScreener2DailyChartSeries(['2026-12-10'], []);
  assert.equal(chart.length, 1);
  assert.equal(chart[0].totalTriggers, 0);

  const csv = serializeScreener2Csv([
    {
      id: '2026-12-10::NSE:TCS-EQ',
      dateKey: '2026-12-10',
      dayLabel: 'Thu, 10 Dec 2026',
      symbol: '=CMD()',
      underlying: 'TCS',
      name: 'TCS',
      lotSize: 175,
      triggerTime: '09:30:00 IST',
      open0915: 4000,
      close0929: 4040,
      candleChangePct: 1,
      bias: 'BULLISH',
      volume15m: 100_000,
      turnoverCr: 40.2,
      thresholdRatio: 2.01,
      followThroughPct: 0.5,
    },
  ]);
  assert.match(csv, /^Date,Symbol,Trigger Time/);
  assert.ok(csv.includes("'=CMD()"));
});
