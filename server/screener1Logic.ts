import type { CandleTuple, FnoUniverseEntry } from './types.ts';
import type {
  CandleBias,
  FiveMinBar,
  Screener1BaselineEntry,
  Screener1BreakoutEvent,
  Screener1DailyChartPoint,
} from './screener1Types.ts';
import { epochToIstParts, isRegularNseSessionCandle } from './pureLogic.ts';

const IST_OFFSET_SEC = 5 * 3600 + 30 * 60;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export interface DaySessionData {
  dateKey: string;
  fiveMinBars: FiveMinBar[];
  openingOneMinBars: CandleTuple[];
  open0920: number | null;
  close1529: number | null;
  lastClose: number;
}

export function formatIstDateLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  if (!y || !m || !d) return dateKey;
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const wd = WEEKDAY_NAMES[utcDate.getUTCDay()];
  const mon = MONTH_NAMES[m - 1] ?? '';
  return `${wd}, ${String(d).padStart(2, '0')} ${mon} ${y}`;
}

export function formatShortDateLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  if (!y || !m || !d) return dateKey;
  return `${String(d).padStart(2, '0')} ${MONTH_NAMES[m - 1] ?? ''}`;
}

/**
 * Computes the 5m bar bucket start epoch & minute-of-day anchored at 09:15 IST.
 * 09:15..09:19 -> 09:15 (555), 09:20..09:24 -> 09:20 (560), ..., 15:25..15:29 -> 15:25 (925).
 */
export function getFiveMinBucketInfo(epochSec: number): {
  dateKey: string;
  bucketEpoch: number;
  bucketMinuteOfDay: number;
  timeLabel: string;
} {
  const parts = epochToIstParts(epochSec);
  const minuteOfDay = parts.hour * 60 + parts.minute;
  const offsetFromOpen = Math.max(0, minuteOfDay - (9 * 60 + 15));
  const bucketIndex = Math.floor(offsetFromOpen / 5);
  const bucketMinuteOfDay = 9 * 60 + 15 + bucketIndex * 5;
  const bh = Math.floor(bucketMinuteOfDay / 60);
  const bm = bucketMinuteOfDay % 60;
  const istDayStartUtcSec =
    Math.floor((epochSec + IST_OFFSET_SEC) / 86400) * 86400 - IST_OFFSET_SEC;
  const bucketEpoch = istDayStartUtcSec + bucketMinuteOfDay * 60;
  const timeLabel = `${String(bh).padStart(2, '0')}:${String(bm).padStart(2, '0')} IST`;
  return {
    dateKey: parts.dateKey,
    bucketEpoch,
    bucketMinuteOfDay,
    timeLabel,
  };
}

/**
 * Resamples regular-session 1m candles (sorted ascending) into per-day 5m bar sessions.
 */
export function groupCandlesIntoTradingDays(candles: CandleTuple[]): DaySessionData[] {
  const dayMap = new Map<
    string,
    {
      barsByBucket: Map<number, FiveMinBar>;
      openingOneMinBars: CandleTuple[];
      open0920: number | null;
      close1529: number | null;
      lastClose: number;
    }
  >();

  for (const row of candles) {
    const [epoch, open, high, low, close, volume] = row;
    if (!isRegularNseSessionCandle(epoch)) continue;
    const parts = epochToIstParts(epoch);
    const minuteOfDay = parts.hour * 60 + parts.minute;
    const { dateKey, bucketEpoch, bucketMinuteOfDay, timeLabel } = getFiveMinBucketInfo(epoch);

    let dayEntry = dayMap.get(dateKey);
    if (!dayEntry) {
      dayEntry = {
        barsByBucket: new Map<number, FiveMinBar>(),
        openingOneMinBars: [],
        open0920: null,
        close1529: null,
        lastClose: close,
      };
      dayMap.set(dateKey, dayEntry);
    }

    dayEntry.lastClose = close;
    if (minuteOfDay >= 9 * 60 + 15 && minuteOfDay <= 9 * 60 + 19) {
      dayEntry.openingOneMinBars.push(row);
    }
    if (minuteOfDay >= 9 * 60 + 20 && dayEntry.open0920 === null) {
      dayEntry.open0920 = open;
    }
    if (minuteOfDay >= 9 * 60 + 20) {
      dayEntry.close1529 = close;
    }

    const existingBar = dayEntry.barsByBucket.get(bucketEpoch);
    if (!existingBar) {
      dayEntry.barsByBucket.set(bucketEpoch, {
        dateKey,
        bucketEpoch,
        bucketMinuteOfDay,
        timeLabel,
        open,
        high,
        low,
        close,
        volume,
      });
    } else {
      if (high > existingBar.high) existingBar.high = high;
      if (low < existingBar.low) existingBar.low = low;
      existingBar.close = close;
      existingBar.volume += volume;
    }
  }

  const days: DaySessionData[] = [];
  for (const [dateKey, entry] of dayMap.entries()) {
    const fiveMinBars = Array.from(entry.barsByBucket.values()).sort(
      (a, b) => a.bucketEpoch - b.bucketEpoch,
    );
    const openingOneMinBars = [...entry.openingOneMinBars].sort((a, b) => a[0] - b[0]);
    days.push({
      dateKey,
      fiveMinBars,
      openingOneMinBars,
      open0920: entry.open0920,
      close1529: entry.close1529,
      lastClose: entry.lastClose,
    });
  }

  days.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  return days;
}

/**
 * Computes the peak 5m candle volume across 3 prior completed trading days (T-3, T-2, T-1).
 */
export function computeThreeDayMax5mVol(priorThreeDays: DaySessionData[]): {
  maxVol3d: number;
  maxDate: string;
  maxTime: string;
  baselineDates: [string, string, string];
} | null {
  if (priorThreeDays.length < 3) return null;
  let maxVol = -1;
  let maxDate = '';
  let maxTime = '';

  for (const day of priorThreeDays) {
    for (const bar of day.fiveMinBars) {
      if (bar.volume > maxVol) {
        maxVol = bar.volume;
        maxDate = day.dateKey;
        maxTime = bar.timeLabel;
      }
    }
  }

  if (maxVol <= 0 || !maxDate) return null;
  return {
    maxVol3d: maxVol,
    maxDate,
    maxTime,
    baselineDates: [
      priorThreeDays[0].dateKey,
      priorThreeDays[1].dateKey,
      priorThreeDays[2].dateKey,
    ],
  };
}

/**
 * Determines the first minute timestamp inside 09:15..09:19 IST where cumulative volume exceeded maxVol3d.
 */
export function findOpeningMinuteTriggerTime(
  openingOneMinBars: CandleTuple[],
  maxVol3d: number,
): string {
  let cumulative = 0;
  for (const bar of openingOneMinBars) {
    cumulative += bar[5];
    if (cumulative > maxVol3d) {
      const parts = epochToIstParts(bar[0]);
      return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}:00 IST`;
    }
  }
  return '09:19:00 IST';
}

/**
 * Evaluates a single stock's sorted DaySessionData[] across [cutoffDateKey..latest]
 * and returns all Opening 5m High Volume Breakout events + latest baseline entry.
 */
export function evaluateStockScreener1(
  meta: Pick<FnoUniverseEntry, 'symbol' | 'underlying' | 'name' | 'lot_size'>,
  days: DaySessionData[],
  cutoffDateKey: string | null = null,
): {
  events: Screener1BreakoutEvent[];
  latestBaseline: Screener1BaselineEntry | null;
  evaluatedDateKeys: string[];
} {
  const events: Screener1BreakoutEvent[] = [];
  const evaluatedDateKeys: string[] = [];

  for (let i = 3; i < days.length; i++) {
    const t0 = days[i];
    if (cutoffDateKey && t0.dateKey < cutoffDateKey) continue;

    const openingBar = t0.fiveMinBars.find((b) => b.bucketMinuteOfDay === 9 * 60 + 15);
    if (!openingBar || openingBar.volume <= 0) continue;

    evaluatedDateKeys.push(t0.dateKey);

    const priorThree = [days[i - 3], days[i - 2], days[i - 1]];
    const peak = computeThreeDayMax5mVol(priorThree);
    if (!peak) continue;

    if (openingBar.volume > peak.maxVol3d) {
      const bias: CandleBias = openingBar.close >= openingBar.open ? 'BULLISH' : 'BEARISH';
      const candleChangePct =
        openingBar.open > 0
          ? ((openingBar.close - openingBar.open) / openingBar.open) * 100
          : 0;
      const followThroughPct =
        t0.open0920 && t0.open0920 > 0 && t0.close1529 !== null
          ? ((t0.close1529 - t0.open0920) / t0.open0920) * 100
          : null;
      const triggerTime = findOpeningMinuteTriggerTime(t0.openingOneMinBars, peak.maxVol3d);
      const ratio = openingBar.volume / peak.maxVol3d;

      events.push({
        id: `${t0.dateKey}::${meta.symbol}`,
        dateKey: t0.dateKey,
        dayLabel: formatIstDateLabel(t0.dateKey),
        symbol: meta.symbol,
        underlying: meta.underlying,
        name: meta.name,
        lotSize: meta.lot_size,
        triggerTime,
        open0915: openingBar.open,
        high0915: openingBar.high,
        low0915: openingBar.low,
        close0915: openingBar.close,
        candleChangePct: Number(candleChangePct.toFixed(2)),
        bias,
        volume0915: openingBar.volume,
        maxVol3d: peak.maxVol3d,
        maxVol3dDate: peak.maxDate,
        maxVol3dTime: peak.maxTime,
        breakoutRatio: Number(ratio.toFixed(2)),
        baselineDates: peak.baselineDates,
        open0920: t0.open0920,
        close1529: t0.close1529,
        followThroughPct: followThroughPct !== null ? Number(followThroughPct.toFixed(2)) : null,
        isLive: false,
      });
    }
  }

  let latestBaseline: Screener1BaselineEntry | null = null;
  if (days.length >= 3) {
    const lastThree = days.slice(-3);
    const peak = computeThreeDayMax5mVol(lastThree);
    if (peak) {
      latestBaseline = {
        symbol: meta.symbol,
        underlying: meta.underlying,
        name: meta.name,
        lot_size: meta.lot_size,
        baseline_dates: peak.baselineDates,
        max_5m_vol_3d: peak.maxVol3d,
        max_5m_date: peak.maxDate,
        max_5m_time: peak.maxTime,
        prev_close: lastThree[2].lastClose ?? null,
      };
    }
  }

  return { events, latestBaseline, evaluatedDateKeys };
}

/**
 * Builds daily Chartink-style bar chart counts sorted oldest -> newest across all evaluated trading days.
 */
export function buildDailyChartSeries(
  allEvaluatedDateKeys: string[],
  events: Screener1BreakoutEvent[],
): Screener1DailyChartPoint[] {
  const uniqueDates = Array.from(new Set(allEvaluatedDateKeys)).sort((a, b) => a.localeCompare(b));
  const byDate = new Map<string, Screener1BreakoutEvent[]>();

  for (const ev of events) {
    const bucket = byDate.get(ev.dateKey);
    if (bucket) bucket.push(ev);
    else byDate.set(ev.dateKey, [ev]);
  }

  return uniqueDates.map((dateKey) => {
    const dayEvents = byDate.get(dateKey) ?? [];
    let bullishCount = 0;
    let bearishCount = 0;
    let topEvent: Screener1BreakoutEvent | null = null;

    for (const ev of dayEvents) {
      if (ev.bias === 'BULLISH') bullishCount++;
      else bearishCount++;
      if (!topEvent || ev.breakoutRatio > topEvent.breakoutRatio) {
        topEvent = ev;
      }
    }

    return {
      dateKey,
      dayLabel: formatIstDateLabel(dateKey),
      shortLabel: formatShortDateLabel(dateKey),
      totalTriggers: dayEvents.length,
      bullishCount,
      bearishCount,
      topSymbol: topEvent ? topEvent.underlying : null,
      topRatio: topEvent ? topEvent.breakoutRatio : null,
    };
  });
}

/**
 * Escapes CSV cells cleanly and mitigates spreadsheet formula injection (=, +, -, @, \t, \r).
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeScreener1Csv(events: Screener1BreakoutEvent[]): string {
  const header = [
    'Date',
    'Symbol',
    'Trigger Time',
    'Bias',
    '09:15 Open',
    '09:15 Close',
    '09:15 % Move',
    '09:15 Volume',
    '3D Peak 5m Vol',
    '3D Peak Date',
    '3D Peak Time',
    'Breakout Ratio',
    '09:20->15:29 Follow-Through %',
  ];

  const rows = events.map((ev) => [
    ev.dateKey,
    ev.symbol,
    ev.triggerTime,
    ev.bias,
    ev.open0915,
    ev.close0915,
    `${ev.candleChangePct}%`,
    ev.volume0915,
    ev.maxVol3d,
    ev.maxVol3dDate,
    ev.maxVol3dTime,
    `${ev.breakoutRatio}x`,
    ev.followThroughPct !== null ? `${ev.followThroughPct}%` : '',
  ]);

  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}
