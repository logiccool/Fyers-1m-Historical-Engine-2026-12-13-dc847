import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBackwardExpansionRange,
  computeFyersAppIdHash,
  computeForwardDeltaRange,
  computeNextFyersExpiryEpoch,
  computeTargetStartEpoch,
  detectSplitAnomaly,
  diagnoseFyersError,
  generateTotp,
  getClampedRangeToEpoch,
  getIstDateTimeEpoch,
  isRegularNseSessionCandle,
  mergeAndDedupeCandles,
  normalizeFyersAppId,
  parseFyersCsvUniverse,
  shouldTriggerLateStartCatchup,
  splitDateRangeChunks,
} from './pureLogic.ts';
import type { CandleTuple } from './types.ts';

test('normalizeFyersAppId appends -100 only when missing', () => {
  assert.equal(normalizeFyersAppId('XS47857'), 'XS47857-100');
  assert.equal(normalizeFyersAppId('XS47857-100'), 'XS47857-100');
  assert.equal(normalizeFyersAppId(''), '');
});

test('computeFyersAppIdHash computes deterministic SHA-256 hex digest', () => {
  const hash1 = computeFyersAppIdHash('XS47857', 'SECRET123');
  const hash2 = computeFyersAppIdHash('XS47857-100', 'SECRET123');
  assert.equal(hash1, hash2);
  assert.equal(hash1.length, 64);
});

test('generateTotp matches RFC 6238 SHA-1 test vector for Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', () => {
  // Official RFC 6238 vector ("12345678901234567890" -> Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ)
  // At t = 59s, TOTP-SHA1 (8 digits) = 94287082 -> 6 digits = 287082
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(generateTotp(secret, 59_000), '287082');
});

test('parseFyersCsvUniverse extracts FUTSTK stocks validated against NSE_CM and excludes indices', () => {
  const nseCm = [
    '10100000002885,RELIANCE INDUSTRIES LTD,0,1,0.05,INE002A01018,0915-1530,2026-12-12,0,NSE:RELIANCE-EQ,10,10,2885,RELIANCE,2885,0,XX,10100000002885',
    '10100000003045,STATE BANK OF INDIA,0,1,0.05,INE062A01020,0915-1530,2026-12-12,0,NSE:SBIN-EQ,10,10,3045,SBIN,3045,0,XX,10100000003045',
    '10100000026000,NIFTY 50,0,1,0.05,,0915-1530,2026-12-12,0,NSE:NIFTY50-INDEX,10,10,26000,NIFTY,26000,0,XX,10100000026000',
  ].join('\n');

  const nseFo = [
    '1011261231001,RELIANCE DEC FUT,FUTSTK,250,0.05,,0915-1530,2026-12-12,1798675200,NSE:RELIANCE26DECFUT,10,11,50001,RELIANCE,2885,0,XX,10100000002885',
    '1011261231002,SBIN DEC FUT,FUTSTK,750,0.05,,0915-1530,2026-12-12,1798675200,NSE:SBIN26DECFUT,10,11,50002,SBIN,3045,0,XX,10100000003045',
    '1011261231003,NIFTY DEC FUT,FUTIDX,75,0.05,,0915-1530,2026-12-12,1798675200,NSE:NIFTY26DECFUT,10,11,50003,NIFTY,26000,0,XX,10100000026000',
    '1011261231004,RELIANCE DEC 1300 CE,OPTSTK,250,0.05,,0915-1530,2026-12-12,1798675200,NSE:RELIANCE26DEC1300CE,10,11,50004,RELIANCE,2885,1300,CE,10100000002885',
  ].join('\n');

  const result = parseFyersCsvUniverse(nseFo, nseCm);
  assert.equal(result.length, 2);
  assert.equal(result[0].symbol, 'NSE:RELIANCE-EQ');
  assert.equal(result[0].lot_size, 250);
  assert.equal(result[1].symbol, 'NSE:SBIN-EQ');
  assert.equal(result[1].lot_size, 750);
});

test('getClampedRangeToEpoch clamps to previous completed minute start', () => {
  // 2026-12-12T10:00:45Z -> 10:00:00Z minus 60s = 09:59:00Z
  const ts = Date.UTC(2026, 11, 12, 10, 0, 45);
  assert.equal(getClampedRangeToEpoch(ts), Math.floor(Date.UTC(2026, 11, 12, 9, 59, 0) / 1000));
});

test('splitDateRangeChunks splits 365 days into 4 chunks <= 100 calendar days each', () => {
  const end = 1797069540;
  const start = end - 365 * 86400;
  const chunks = splitDateRangeChunks(start, end, 100);
  assert.equal(chunks.length, 4);
  for (const chunk of chunks) {
    assert.ok(chunk.to - chunk.from <= 100 * 86400);
  }
  assert.equal(chunks[0].from, start);
  assert.equal(chunks[chunks.length - 1].to, end);
});

test('computeForwardDeltaRange applies 120s overlap and stops when caught up', () => {
  const nowMs = Date.UTC(2026, 11, 12, 10, 0, 30);
  const clamped = getClampedRangeToEpoch(nowMs);
  const delta = computeForwardDeltaRange(clamped - 600, clamped - 86400, nowMs);
  assert.deepEqual(delta, { from: clamped - 720, to: clamped });
  assert.equal(computeForwardDeltaRange(clamped, clamped - 86400, nowMs), null);
});

test('computeBackwardExpansionRange requests only missing historical gap', () => {
  const earliest = 1790000000;
  const targetStart = earliest - 180 * 86400;
  const gap = computeBackwardExpansionRange(targetStart, earliest);
  assert.deepEqual(gap, { from: targetStart, to: earliest - 60 });
  assert.equal(computeBackwardExpansionRange(earliest + 1000, earliest), null);
});

test('isRegularNseSessionCandle filters 09:15 to 15:29 IST only', () => {
  // 2026-12-11 09:14 IST = 03:44 UTC (pre-open -> false)
  const t0914 = Math.floor(Date.UTC(2026, 11, 11, 3, 44, 0) / 1000);
  // 2026-12-11 09:15 IST = 03:45 UTC (open -> true)
  const t0915 = Math.floor(Date.UTC(2026, 11, 11, 3, 45, 0) / 1000);
  // 2026-12-11 15:29 IST = 09:59 UTC (last regular bar -> true)
  const t1529 = Math.floor(Date.UTC(2026, 11, 11, 9, 59, 0) / 1000);
  // 2026-12-11 15:30 IST = 10:00 UTC (post-close -> false)
  const t1530 = Math.floor(Date.UTC(2026, 11, 11, 10, 0, 0) / 1000);

  assert.equal(isRegularNseSessionCandle(t0914), false);
  assert.equal(isRegularNseSessionCandle(t0915), true);
  assert.equal(isRegularNseSessionCandle(t1529), true);
  assert.equal(isRegularNseSessionCandle(t1530), false);
});

test('mergeAndDedupeCandles sorts ascending and overwrites duplicate epochs cleanly', () => {
  const existing: CandleTuple[] = [
    [200, 10, 11, 9, 10.5, 100],
    [100, 9, 10, 8, 9.5, 50],
  ];
  const incoming: CandleTuple[] = [
    [200, 10, 12, 9, 11.0, 150],
    [300, 11, 12, 10, 11.5, 200],
  ];
  const merged = mergeAndDedupeCandles(existing, incoming);
  assert.deepEqual(merged, [
    [100, 9, 10, 8, 9.5, 50],
    [200, 10, 12, 9, 11.0, 150],
    [300, 11, 12, 10, 11.5, 200],
  ]);
});

test('detectSplitAnomaly flags >25% overnight jump across trading days', () => {
  const day1 = Math.floor(Date.UTC(2026, 11, 10, 9, 59, 0) / 1000); // 15:29 IST Dec 10
  const day2 = Math.floor(Date.UTC(2026, 11, 11, 3, 45, 0) / 1000); // 09:15 IST Dec 11
  const candles: CandleTuple[] = [
    [day1, 1000, 1010, 995, 1000, 5000],
    [day2, 500, 505, 495, 502, 8000], // 50% drop -> 2:1 split suspect
  ];
  const res = detectSplitAnomaly(candles);
  assert.equal(res.suspected, true);
  assert.ok((res.jumpRatio ?? 0) > 0.25);

  const normal: CandleTuple[] = [
    [day1, 1000, 1010, 995, 1000, 5000],
    [day2, 1012, 1015, 1005, 1010, 8000],
  ];
  assert.equal(detectSplitAnomaly(normal).suspected, false);
});

test('computeNextFyersExpiryEpoch resolves to next 06:00 AM IST', () => {
  // 2026-12-12 05:00 IST = 2026-12-11 23:30 UTC -> expires same day 06:00 IST = 2026-12-12 00:30 UTC
  const before6am = Date.UTC(2026, 11, 11, 23, 30, 0);
  assert.equal(computeNextFyersExpiryEpoch(before6am), Math.floor(Date.UTC(2026, 11, 12, 0, 30, 0) / 1000));

  // 2026-12-12 07:00 IST = 2026-12-12 01:30 UTC -> expires next day 06:00 IST = 2026-12-13 00:30 UTC
  const after6am = Date.UTC(2026, 11, 12, 1, 30, 0);
  assert.equal(computeNextFyersExpiryEpoch(after6am), Math.floor(Date.UTC(2026, 11, 13, 0, 30, 0) / 1000));
});

test('computeTargetStartEpoch anchors to IST midnight during 00:00–00:01 IST rollover', () => {
  // 2026-12-13 00:00:40 IST = 2026-12-12 18:30:40 UTC
  const midnightRollover = Date.UTC(2026, 11, 12, 18, 30, 40);
  const startEpoch = computeTargetStartEpoch(365, 'STANDARD', midnightRollover);
  // Must equal 2025-12-13 00:00:00 IST (= 2025-12-12 18:30:00 UTC), NOT Dec 12 23:59 IST
  const expected = Math.floor(Date.UTC(2025, 11, 12, 18, 30, 0) / 1000);
  assert.equal(startEpoch, expected);
});

test('diagnoseFyersError classifies -50 (HTTP 422) and -360 (HTTP 429) clearly', () => {
  const diag50 = diagnoseFyersError(422, -50, 'Invalid input');
  assert.match(diag50.diagnosis, /422|Code -50/i);

  const diag360 = diagnoseFyersError(429, -360, 'Standard plan limit');
  assert.match(diag360.diagnosis, /rate limit/i);
});

test('shouldTriggerLateStartCatchup triggers only post-09:30 weekdays when today data is missing', () => {
  const base = {
    isWeekday: true,
    secondOfDayIst: 10 * 3600,
    hasAuthToken: true,
    jobState: 'IDLE' as const,
    alreadyTriggeredToday: false,
    dailyRequestsUsed: 150,
    dailyHardCap: 4400,
    universeCount: 218,
    syncedTodayCount: 0,
  };

  assert.equal(shouldTriggerLateStartCatchup(base), true);
  assert.equal(shouldTriggerLateStartCatchup({ ...base, isWeekday: false }), false);
  assert.equal(shouldTriggerLateStartCatchup({ ...base, secondOfDayIst: 9 * 3600 + 20 * 60 }), false);
  assert.equal(shouldTriggerLateStartCatchup({ ...base, hasAuthToken: false }), false);
  assert.equal(shouldTriggerLateStartCatchup({ ...base, alreadyTriggeredToday: true }), false);
  assert.equal(shouldTriggerLateStartCatchup({ ...base, syncedTodayCount: 210 }), false);
  assert.equal(shouldTriggerLateStartCatchup({ ...base, dailyRequestsUsed: 4400 }), false);

  const ep = getIstDateTimeEpoch('2026-12-14', 9, 29);
  assert.equal(ep, Math.floor(Date.UTC(2026, 11, 14, 3, 59, 0) / 1000));
});

