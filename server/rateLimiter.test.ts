import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { FyersRateLimiter } from './rateLimiter.ts';

test('FyersRateLimiter persists daily counter across restarts and resets on next IST day', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fyers-rl-'));
  const statePath = path.join(tmpDir, 'rate_limiter_state.json');

  try {
    const day1Ms = Date.parse('2026-12-14T04:00:00.000Z'); // 09:30 IST on 2026-12-14
    const limiter1 = new FyersRateLimiter(statePath);
    assert.equal(await limiter1.acquireSlot(() => false, day1Ms), true);
    assert.equal(await limiter1.acquireSlot(() => false, day1Ms + 10), true);
    assert.equal(limiter1.getSnapshot(day1Ms + 20).daily_requests_used, 2);
    limiter1.flushSync();

    // Simulate server restart later on the same IST trading day
    const limiter2 = new FyersRateLimiter(statePath);
    const snap2 = limiter2.getSnapshot(day1Ms + 3_600_000);
    assert.equal(snap2.daily_requests_used, 2);
    assert.equal(await limiter2.acquireSlot(() => false, day1Ms + 3_600_000), true);
    assert.equal(limiter2.getSnapshot(day1Ms + 3_600_010).daily_requests_used, 3);
    limiter2.flushSync();

    // Simulate rollover to next IST day (2026-12-15 00:05 IST = 2026-12-14T18:35:00Z)
    const day2Ms = Date.parse('2026-12-14T18:35:00.000Z');
    const limiter3 = new FyersRateLimiter(statePath);
    assert.equal(limiter3.getSnapshot(day2Ms).daily_requests_used, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FyersRateLimiter stops acquiring slots once daily quota is exhausted', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fyers-rl-cap-'));
  const statePath = path.join(tmpDir, 'rate_limiter_state.json');

  try {
    fs.writeFileSync(
      statePath,
      JSON.stringify({
        date_key: '2026-12-14',
        daily_count: 5000,
        updated_at: '2026-12-14T09:00:00.000Z',
      }),
      'utf8',
    );

    const day1Ms = Date.parse('2026-12-14T04:00:00.000Z');
    const limiter = new FyersRateLimiter(statePath);
    assert.equal(limiter.isDailyQuotaExhausted(day1Ms), true);
    assert.equal(await limiter.acquireSlot(() => false, day1Ms), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FyersRateLimiter gives high priority callers (Heat Map) precedence over normal sync', async () => {
  const limiter = new FyersRateLimiter(null);
  // Fill the 3 req/sec Standard window so both callers must wait for the next 1s slice
  for (let i = 0; i < 3; i++) {
    assert.equal(await limiter.acquireSlot(() => false, undefined, 'normal'), true);
  }

  const order: string[] = [];
  const pNormal = limiter.acquireSlot(() => false, undefined, 'normal').then((ok) => {
    if (ok) order.push('normal');
  });
  const pHigh = limiter.acquireSlot(() => false, undefined, 'high').then((ok) => {
    if (ok) order.push('high');
  });

  await Promise.all([pNormal, pHigh]);
  assert.equal(order[0], 'high');
});
