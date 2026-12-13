import test from 'node:test';
import assert from 'node:assert/strict';
import type { CandleTuple } from './types.ts';
import type { Screener3SymbolSeries } from './screener3Types.ts';
import {
  DEFAULT_SCREENER3_RULES,
  computeLiveWilderRsi,
  computeWilderRsiSeries,
  filterScreener3Matrix,
  resample1mToDailyBars,
  serializeScreener3Csv,
} from './screener3Logic.ts';

function istEpoch(dateStr: string, timeStr: string): number {
  return Math.floor(Date.parse(`${dateStr}T${timeStr}+05:30`) / 1000);
}

test('resample1mToDailyBars aggregates 09:15..15:29 IST and captures first 15m (Close x Vol) turnover', () => {
  const candles: CandleTuple[] = [
    [istEpoch('2026-12-10', '09:08:00'), 90, 95, 89, 92, 999999], // pre-open ignored
    [istEpoch('2026-12-10', '09:15:00'), 100, 104, 99, 102, 100000],
    [istEpoch('2026-12-10', '09:29:00'), 102, 106, 101, 105, 100000], // end of first 15m: close=105, cumVol=200k => 2.10 Cr
    [istEpoch('2026-12-10', '12:00:00'), 105, 110, 101, 108, 150000],
    [istEpoch('2026-12-10', '15:29:00'), 108, 109, 106, 107, 50000],
    [istEpoch('2026-12-10', '15:35:00'), 107, 120, 107, 118, 999999], // post-close ignored
  ];

  const daily = resample1mToDailyBars(candles);
  assert.equal(daily.length, 1);
  assert.equal(daily[0].dateKey, '2026-12-10');
  assert.equal(daily[0].open, 100);
  assert.equal(daily[0].high, 110);
  assert.equal(daily[0].low, 99);
  assert.equal(daily[0].close, 107);
  assert.equal(daily[0].volume, 400000);
  assert.equal(daily[0].turnoverCr, 4.28); // (107 * 400000) / 1e7
  assert.equal(daily[0].first15mClose, 105);
  assert.equal(daily[0].first15mVolume, 200000);
  assert.equal(daily[0].first15mTurnoverCr, 2.1); // (105 * 200000) / 1e7
  assert.equal(daily[0].first15mMaxTurnoverCr, 2.12); // (106 * 200000) / 1e7
});

test('computeWilderRsiSeries computes Wilder RSI(9) accurately and supports O(1) live updates', () => {
  const closes = [100, 101, 102, 103, 102, 104, 105, 106, 105, 107, 108, 110];
  const res = computeWilderRsiSeries(closes, 9);
  assert.equal(res.rsiValues[8], null);
  assert.ok(res.rsiValues[9] !== null && res.rsiValues[9]! > 70 && res.rsiValues[9]! < 95);
  assert.ok(res.rsiValues[11] !== null && res.rsiValues[11]! > res.rsiValues[9]!);

  const liveRsiHigher = computeLiveWilderRsi(
    res.lastClose,
    res.lastAvgGain,
    res.lastAvgLoss,
    9,
    115,
  );
  assert.ok(liveRsiHigher !== null && liveRsiHigher >= res.rsiValues[11]!);
});

test('filterScreener3Matrix enforces first 15m turnover threshold, toggles, and computes T+1 / T+5 returns', () => {
  const dates = [
    '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
    '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13',
    '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20',
    '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27',
    '2026-11-30', // index 20: breakout day!
    '2026-12-01', // index 21: T+1
    '2026-12-02', // index 22
    '2026-12-03', // index 23
    '2026-12-04', // index 24
    '2026-12-07', // index 25: T+5
  ];

  // Construct 20 flat/slightly declining closes so RSI(9) stays <= 60 before breakout,
  // and Vol[T-1] >= Vol[T-2] so vol contraction would reject it if toggled ON
  const bars = dates.map((dateKey, idx) => {
    if (idx < 20) {
      const baseClose = 100 - (idx % 3); // stays in 98..100 range, highs <= 102
      return {
        dateKey,
        open: baseClose,
        high: 102,
        low: 97,
        close: idx === 19 ? 100 : baseClose,
        volume: idx === 18 ? 1_000_000 : idx === 19 ? 1_200_000 : 1_000_000, // T-1 > T-2
        turnoverCr: 10,
        first15mClose: baseClose,
        first15mVolume: 300_000,
        first15mTurnoverCr: 3,
        first15mMaxTurnoverCr: 3.06,
      };
    }
    if (idx === 20) {
      // Breakout day: first15mClose = 105 (> 102 20D high, > 100*1.02, first15mTurnover = 25.0 Cr > 20 Cr)
      // EOD close = 108; T+1 = 111.24 (+5.94% vs 105), T+5 = 118.8 (+13.14% vs 105)
      return {
        dateKey,
        open: 101,
        high: 109,
        low: 100,
        close: 108,
        volume: 4_000_000,
        turnoverCr: 43.2,
        first15mClose: 105,
        first15mVolume: 2_380_953,
        first15mTurnoverCr: 25,
        first15mMaxTurnoverCr: 25.24,
      };
    }
    if (idx === 21) {
      return {
        dateKey,
        open: 108,
        high: 112,
        low: 107,
        close: 111.24,
        volume: 1_500_000,
        turnoverCr: 16.69,
        first15mClose: 109,
        first15mVolume: 500_000,
        first15mTurnoverCr: 5.45,
        first15mMaxTurnoverCr: 5.5,
      };
    }
    if (idx === 25) {
      return {
        dateKey,
        open: 112,
        high: 119,
        low: 111,
        close: 118.8,
        volume: 1_500_000,
        turnoverCr: 17.82,
        first15mClose: 113,
        first15mVolume: 500_000,
        first15mTurnoverCr: 5.65,
        first15mMaxTurnoverCr: 5.7,
      };
    }
    return {
      dateKey,
      open: 110,
      high: 112,
      low: 109,
      close: 110,
      volume: 1_200_000,
      turnoverCr: 13.2,
      first15mClose: 110,
      first15mVolume: 400_000,
      first15mTurnoverCr: 4.4,
      first15mMaxTurnoverCr: 4.48,
    };
  });

  const series: Screener3SymbolSeries[] = [
    {
      symbol: 'NSE:TEST-EQ',
      underlying: 'TEST',
      name: 'TEST LTD',
      lotSize: 100,
      bars,
    },
  ];

  const latestEpoch = istEpoch('2026-12-07', '15:29:00');
  const defaultRes = filterScreener3Matrix(series, dates, DEFAULT_SCREENER3_RULES, {
    days: 90,
    latestGlobalEpoch: latestEpoch,
  });

  assert.equal(defaultRes.backtestHistory.total_triggers, 1);
  const ev = defaultRes.backtestHistory.events[0];
  assert.equal(ev.dateKey, '2026-11-30');
  assert.equal(ev.triggerTime, '09:30:00 IST');
  assert.equal(ev.first15mClose, 105);
  assert.equal(ev.highLookbackLevel, 102);
  assert.equal(ev.change1dPct, 5); // (105 - 100) / 100 * 100
  assert.equal(ev.first15mTurnoverCr, 25);
  assert.equal(ev.t1ReturnPct, 5.94); // (111.24 - 105) / 105 * 100
  assert.equal(ev.t5ReturnPct, 13.14); // (118.8 - 105) / 105 * 100
  assert.equal(defaultRes.backtestHistory.avg_t1_return_pct, 5.94);
  assert.equal(defaultRes.backtestHistory.avg_t5_return_pct, 13.14);

  // Toggling vol contraction ON filters it out since Vol[19]=1.2M > Vol[18]=1.0M
  const volFiltered = filterScreener3Matrix(
    series,
    dates,
    { ...DEFAULT_SCREENER3_RULES, enable_vol_contraction: true },
    { days: 90, latestGlobalEpoch: latestEpoch },
  );
  assert.equal(volFiltered.backtestHistory.total_triggers, 0);

  // Increasing min turnover above first15mTurnoverCr (25 Cr) filters it out even though full-day is 43.2 Cr
  const turnoverFiltered = filterScreener3Matrix(
    series,
    dates,
    { ...DEFAULT_SCREENER3_RULES, min_turnover_cr: 30 },
    { days: 90, latestGlobalEpoch: latestEpoch },
  );
  assert.equal(turnoverFiltered.backtestHistory.total_triggers, 0);

  // CSV formula injection escaping check
  const csv = serializeScreener3Csv([{ ...ev, symbol: '=HYPERLINK("bad")' }]);
  assert.ok(csv.includes("\"'=HYPERLINK"));
  assert.ok(csv.includes('First 15m Turnover (Rs Cr)'));
  assert.ok(csv.includes('First 15m Close'));
});

test('findFirstIntradayTriggerSnapshot strictly scans 09:15..09:29 IST and ignores post-09:29 breakouts', async () => {
  const { findFirstIntradayTriggerSnapshot, findFirstIntradayTriggerTime } = await import(
    './screener3Logic.ts'
  );
  const ctx = {
    symbol: 'NSE:TEST-EQ',
    dateKey: '2026-11-30',
    prevClose: 100,
    prevHigh: 101,
    highLookbackLevel: 102,
    volT1: 1_200_000,
    volT2: 1_000_000,
    rsiPrevClose: 100,
    rsiPrevAvgGain: 2,
    rsiPrevAvgLoss: 1,
    passedAtEodClose: true,
    t1Close: 109,
    t5Close: 112,
  };

  // Case 1: Breakout happens inside 09:15..09:29 (at 09:24) -> triggers at 09:24:00 IST
  const opening15mTrigger = findFirstIntradayTriggerTime(
    [
      [istEpoch('2026-11-30', '09:15:00'), 100, 101.5, 99, 101, 1_000_000],
      [istEpoch('2026-11-30', '09:24:00'), 101, 106, 101, 105, 1_500_000], // 105 * 2.5M = 26.25 Cr > 20.1 Cr
      [istEpoch('2026-11-30', '15:29:00'), 106, 108, 105, 107, 500_000],
    ],
    ctx,
    { ...DEFAULT_SCREENER3_RULES, min_turnover_cr: 20.1 },
  );
  assert.equal(opening15mTrigger, '09:24:00 IST');

  // Case 2: First 15m fails 20D high (closes 101.5 <= 102), and price only clears 20D high at 10:18 -> MUST return null
  const post15mRejected = findFirstIntradayTriggerSnapshot(
    [
      [istEpoch('2026-11-30', '09:15:00'), 100, 101.5, 99, 101, 1_000_000],
      [istEpoch('2026-11-30', '09:29:00'), 101, 101.8, 100, 101.5, 1_500_000],
      [istEpoch('2026-11-30', '10:18:00'), 102, 106, 101.5, 105, 200_000],
      [istEpoch('2026-11-30', '15:29:00'), 106, 108, 105, 107, 500_000],
    ],
    ctx,
    { ...DEFAULT_SCREENER3_RULES, min_turnover_cr: 20.1 },
  );
  assert.equal(post15mRejected, null);
});

test('filterScreener3Matrix includes first-15m qualifiers that later reverse EOD, and rejects post-09:30 breakouts & failed 15m wicks', () => {
  const dates = [
    '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
    '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13',
    '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20',
    '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27',
    '2026-11-30', // index 20
    '2026-12-01', // index 21: T+1
  ];

  const makePriorBars = () =>
    dates.slice(0, 20).map((dateKey) => ({
      dateKey,
      open: 100,
      high: 102,
      low: 98,
      close: 100,
      volume: 1_000_000,
      turnoverCr: 10,
      first15mClose: 100,
      first15mVolume: 300_000,
      first15mTurnoverCr: 3,
      first15mMaxTurnoverCr: 3.06,
    }));

  const makeT1Bar = () => ({
    dateKey: dates[21],
    open: 99,
    high: 100,
    low: 97,
    close: 98,
    volume: 1_000_000,
    turnoverCr: 9.8,
    first15mClose: 99,
    first15mVolume: 300_000,
    first15mTurnoverCr: 2.97,
    first15mMaxTurnoverCr: 3,
  });

  // 1) Stock passes ALL conditions on first 15m close (105 > 102, 22.05 Cr > 20.1 Cr), then reverses to EOD close 99 -> INCLUDED as SLIPPED_BELOW
  const reversedAfter15mSeries: Screener3SymbolSeries = {
    symbol: 'NSE:REVERSED-EQ',
    underlying: 'REVERSED',
    name: 'REVERSED LTD',
    lotSize: 100,
    bars: [
      ...makePriorBars(),
      {
        dateKey: dates[20],
        open: 101,
        high: 106,
        low: 98,
        close: 99, // failed EOD
        volume: 3_000_000,
        turnoverCr: 29.7,
        first15mClose: 105, // passed first 15m candle close!
        first15mVolume: 2_100_000,
        first15mTurnoverCr: 22.05,
        first15mMaxTurnoverCr: 22.26,
      },
      makeT1Bar(),
    ],
  };

  // 2) Stock fails first 15m close (101.5 <= 102) even with >20.1 Cr 15m turnover, then breaks out later at 11:00 and closes EOD 109 -> EXCLUDED!
  const lateBreakoutSeries: Screener3SymbolSeries = {
    symbol: 'NSE:LATEONLY-EQ',
    underlying: 'LATEONLY',
    name: 'LATE ONLY LTD',
    lotSize: 100,
    bars: [
      ...makePriorBars(),
      {
        dateKey: dates[20],
        open: 100,
        high: 110,
        low: 99,
        close: 109,
        volume: 4_000_000,
        turnoverCr: 43.6,
        first15mClose: 101.5, // <= 102 20D high
        first15mVolume: 2_500_000,
        first15mTurnoverCr: 25.38,
        first15mMaxTurnoverCr: 25.5,
      },
      makeT1Bar(),
    ],
  };

  // 3) Stock spikes inside 09:15..09:29 (high 106) but its first 15m Close is 100 (<= 102) -> EXCLUDED!
  const failedWick15mSeries: Screener3SymbolSeries = {
    symbol: 'NSE:WICKFAIL-EQ',
    underlying: 'WICKFAIL',
    name: 'WICK FAIL LTD',
    lotSize: 100,
    bars: [
      ...makePriorBars(),
      {
        dateKey: dates[20],
        open: 101,
        high: 106,
        low: 98,
        close: 99,
        volume: 3_000_000,
        turnoverCr: 29.7,
        first15mClose: 100, // <= 102 20D high
        first15mVolume: 2_200_000,
        first15mTurnoverCr: 22,
        first15mMaxTurnoverCr: 23.32,
      },
      makeT1Bar(),
    ],
  };

  const res = filterScreener3Matrix(
    [reversedAfter15mSeries, lateBreakoutSeries, failedWick15mSeries],
    dates,
    { ...DEFAULT_SCREENER3_RULES, min_turnover_cr: 20.1 },
    {
      days: 90,
      latestGlobalEpoch: istEpoch('2026-12-01', '15:29:00'),
    },
  );

  assert.equal(res.backtestHistory.total_triggers, 1);
  const ev = res.backtestHistory.events[0];
  assert.equal(ev.symbol, 'NSE:REVERSED-EQ');
  assert.equal(ev.liveStatus, 'SLIPPED_BELOW');
  assert.equal(ev.first15mClose, 105);
  assert.equal(ev.close, 99);
  assert.equal(ev.triggerTime, '09:30:00 IST');
  assert.equal(ev.change1dPct, 5);
  assert.equal(ev.t1ReturnPct, -6.67); // (98 - 105) / 105 * 100
});
