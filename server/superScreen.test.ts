import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { CandleTuple } from './types.ts';
import type { NewsArticleMatch } from './superScreenTypes.ts';
import {
  buildTomorrowsHotlist,
  computeLateDayAccumulation,
  parseNseMtoText,
} from './eodInstitutional.ts';
import {
  computeIntradayStructure,
  trackerToIntradayStructure,
  updateLiveIntradayTracker,
} from './intradayMetrics.ts';
import {
  buildNewsMatchers,
  classifyNewsSentiment,
  parseRssXmlItems,
} from './newsScraper.ts';
import {
  DEFAULT_SUPERSCREEN_CONFIG,
  evaluateInstitutionalSetup,
} from './superScreenLogic.ts';

function istEpoch(dateStr: string, hour: number, minute: number): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hour, minute, 0) - (5 * 3600 + 30 * 60) * 1000;
  return Math.floor(utcMs / 1000);
}

test('computeLateDayAccumulation flags final-45m bullish accumulation accurately', () => {
  const bars: CandleTuple[] = [
    [istEpoch('2026-12-11', 9, 15), 100, 101, 99.5, 100.5, 10000],
    [istEpoch('2026-12-11', 11, 0), 100.5, 101.2, 100.2, 101.0, 15000],
    [istEpoch('2026-12-11', 14, 50), 101.0, 103.8, 101.0, 103.5, 25000],
    [istEpoch('2026-12-11', 15, 25), 103.5, 104.0, 103.2, 103.9, 25000],
  ];
  const res = computeLateDayAccumulation('KOTAKBANK', bars);
  assert.ok(res);
  assert.equal(res.late_day_bias, 'BULLISH_CLOSE_ACCUMULATION');
  assert.ok(res.final_45m_vol_pct > 60);
  assert.ok(res.close_range_pos_pct >= 85);
});

test('parseNseMtoText parses MTO .DAT rows and computes 20d delivery spike', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fyers-mto-'));
  const histPath = path.join(tmpDir, 'eod_delivery_history.json');
  const active = new Set(['SBIN', 'INFY']);

  try {
    fs.writeFileSync(
      histPath,
      JSON.stringify({
        SBIN: [
          { date: '2026-12-09', deliv_qty: 100000, deliv_pct: 40 },
          { date: '2026-12-10', deliv_qty: 100000, deliv_pct: 42 },
        ],
      }),
      'utf8',
    );

    const mtoRaw = [
      '10,HEADER',
      '20,SBIN,EQ,500000,300000,60.00',
      '20,INFY,EQ,200000,80000,40.00',
      '20,IGNORED,EQ,100000,90000,90.00',
    ].join('\n');

    const parsed = parseNseMtoText(mtoRaw, '2026-12-11', active, histPath);
    assert.ok(parsed['SBIN']);
    assert.equal(parsed['SBIN'].deliv_ratio_20d, 3);
    assert.equal(parsed['SBIN'].is_delivery_spike, true);
    assert.equal(parsed['INFY'].is_delivery_spike, false);
    assert.equal(parsed['IGNORED'], undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildTomorrowsHotlist scores EOD hot picks from 45m flow, delivery, deals, and 20D breakout', () => {
  const barsMap = new Map<string, CandleTuple[]>([
    [
      'BEL',
      [
        [istEpoch('2026-12-11', 9, 15), 300, 302, 299, 301, 20000],
        [istEpoch('2026-12-11', 15, 0), 305, 310, 304, 309.5, 40000],
      ],
    ],
  ]);

  const picks = buildTomorrowsHotlist({
    sessionDate: '2026-12-11',
    entries: [{ symbol: 'NSE:BEL-EQ', underlying: 'BEL' }],
    latestSessionBarsByUnderlying: barsMap,
    deliveryMap: {
      BEL: {
        traded_qty: 60000,
        deliv_qty: 36000,
        deliv_pct: 60,
        deliv_ratio_20d: 2.5,
        is_delivery_spike: true,
      },
    },
    dealsMap: {
      BEL: [{ type: 'BLOCK', client: 'FUND A', side: 'BUY', qty: '100000', price: '309' }],
    },
    screener3BreakoutUnderlyings: new Set(['BEL']),
    near20dHighUnderlyings: new Set(),
  });

  assert.equal(picks.length, 1);
  assert.equal(picks[0].underlying, 'BEL');
  assert.equal(picks[0].tier, 'HOT_PICK');
  assert.equal(picks[0].eod_score, 105);
});

test('parseRssXmlItems matches tickers and company aliases with sentiment', () => {
  const matchers = buildNewsMatchers({
    HAL: 'HINDUSTAN AERONAUTICS LIMITED',
    SBIN: 'STATE BANK OF INDIA',
  });
  const xml = `
    <rss><channel>
      <item>
        <title>Hindustan Aeronautics bags order worth Rs 2,500 crore; shares surge</title>
        <link>https://example.com/hal</link>
        <pubDate>Mon, 14 Dec 2026 08:50:00 +0530</pubDate>
      </item>
      <item>
        <title>SBIN faces minor penalty notice</title>
        <link>https://example.com/sbin</link>
        <pubDate>Mon, 14 Dec 2026 08:55:00 +0530</pubDate>
      </item>
    </channel></rss>
  `;
  const target: Record<string, NewsArticleMatch[]> = {};
  parseRssXmlItems(xml, 'NDTV Profit', matchers, new Set(), target);
  assert.equal(target['HAL']?.[0]?.sentiment, 'BULLISH');
  assert.equal(target['SBIN']?.[0]?.sentiment, 'BEARISH');
  assert.equal(classifyNewsSentiment('Brokerage upgrade and target raised'), 'BULLISH');
});

test('computeIntradayStructure, live tracker, and evaluateInstitutionalSetup build SUPER_HOT 1R trade plan', () => {
  const bars: CandleTuple[] = [
    [istEpoch('2026-12-14', 9, 15), 500, 504, 499, 503, 10000],
    [istEpoch('2026-12-14', 9, 25), 503, 508, 502, 507, 12000],
    [istEpoch('2026-12-14', 9, 30), 507, 512, 506.5, 511.5, 15000],
    [istEpoch('2026-12-14', 9, 35), 511.5, 514, 511, 513, 8000],
  ];
  const structure = computeIntradayStructure('NSE:KOTAKBANK-EQ', bars, 513.5, 508.2);
  assert.ok(structure);
  assert.equal(structure.orb15_high, 508);
  assert.equal(structure.orb15_locked, true);
  assert.equal(structure.vwap, 508.2);

  // Verify live quote tracker also rolls 5m buckets and locks 15m ORB cleanly
  let tracker = updateLiveIntradayTracker(undefined, {
    symbol: 'NSE:KOTAKBANK-EQ',
    dateKey: '2026-12-14',
    secondOfDayIst: 9 * 3600 + 16 * 60,
    ltp: 505,
    openPrice: 500,
    atp: 503,
  })!;
  tracker = updateLiveIntradayTracker(tracker, {
    symbol: 'NSE:KOTAKBANK-EQ',
    dateKey: '2026-12-14',
    secondOfDayIst: 9 * 3600 + 36 * 60,
    ltp: 513,
    openPrice: 500,
    atp: 508,
  })!;
  const liveStruct = trackerToIntradayStructure(tracker);
  assert.equal(liveStruct.orb15_high, 505);
  assert.equal(liveStruct.orb15_locked, true);

  const plan = evaluateInstitutionalSetup({
    structure,
    underlying: 'KOTAKBANK',
    sector: 'NIFTY BANK',
    sectorChgOpenPct: 0.9,
    niftyChgOpenPct: 0.4,
    futOiCurr: 1050000,
    futOiPrev: 1000000, // +5.0% OI
    lotSize: 400,
    activeBadges: ['S1 5m Vol', 'S2 15m ₹Cr'],
    newsArticles: [
      {
        source: 'NDTV Profit',
        title: 'Kotak Bank surges on institutional buying',
        url: 'https://example.com',
        published: '',
        sentiment: 'BULLISH',
      },
    ],
    eodReasons: ['Final-45m Surge (42% vol)'],
    cfg: DEFAULT_SUPERSCREEN_CONFIG,
  });

  assert.ok(plan);
  assert.equal(plan.hot_tier, 'SUPER_HOT');
  assert.equal(plan.direction, 'LONG');
  assert.equal(plan.oi_regime, 'LONG_BUILDUP');
  assert.equal(plan.orb_status, 'ORB_CONFIRMED');
  assert.ok(plan.score >= 90);
  assert.ok(plan.target_1 > plan.entry_price);
  assert.ok(plan.target_2 > plan.target_1);
  assert.ok(plan.stop_loss < plan.entry_price);
  assert.ok(plan.recommended_qty >= 1);
});
