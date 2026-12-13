import type { CandleTuple, FnoUniverseEntry } from './types.ts';
import type { CandleBias } from './screener1Types.ts';
import type {
  Screener2BreakoutEvent,
  Screener2DailyChartPoint,
  Screener2DashboardPayload,
  Screener2MatrixRow,
} from './screener2Types.ts';
import { epochToIstParts, isRegularNseSessionCandle } from './pureLogic.ts';
import { escapeCsvCell, formatIstDateLabel, formatShortDateLabel } from './screener1Logic.ts';

const CRORE_DIVISOR = 10_000_000;
const MIN_0915 = 9 * 60 + 15; // 555
const MIN_0929 = 9 * 60 + 29; // 569
const MIN_0930 = 9 * 60 + 30; // 570

/**
 * Computes live intrabar 15m opening turnover (in ₹ Crores) from Fyers tick ATP (VWAP) or LTP fallback.
 */
export function computeLiveOpeningTurnoverCr(
  atp: number,
  ltp: number,
  opening15mVolume: number,
): number {
  if (!Number.isFinite(opening15mVolume) || opening15mVolume <= 0) return 0;
  const effectivePrice = Number.isFinite(atp) && atp > 0 ? atp : Number.isFinite(ltp) && ltp > 0 ? ltp : 0;
  if (effectivePrice <= 0) return 0;
  return Number(((effectivePrice * opening15mVolume) / CRORE_DIVISOR).toFixed(2));
}

/**
 * Aggregates regular-session 1m candles per trading day into Opening 15m Turnover summaries.
 * Turnover = sum_{09:15..09:29} (((High + Low + Close) / 3) * Volume) / 10,000,000.
 * Rest-of-day follow-through = (15:29 Close - 09:30 Open) / 09:30 Open * 100.
 */
export function compute15mOpeningSummaries(
  meta: Pick<FnoUniverseEntry, 'symbol' | 'underlying' | 'name' | 'lot_size'>,
  candles: CandleTuple[],
): {
  rows: Screener2MatrixRow[];
  evaluatedDates: string[];
} {
  const byDay = new Map<
    string,
    {
      open0915: number | null;
      close0929: number | null;
      vol15m: number;
      turnoverInr: number;
      open0930: number | null;
      close1529: number | null;
      hasOpeningBars: boolean;
    }
  >();

  for (const row of candles) {
    const [epoch, open, high, low, close, volume] = row;
    if (!isRegularNseSessionCandle(epoch)) continue;
    const parts = epochToIstParts(epoch);
    const minuteOfDay = parts.hour * 60 + parts.minute;

    let day = byDay.get(parts.dateKey);
    if (!day) {
      day = {
        open0915: null,
        close0929: null,
        vol15m: 0,
        turnoverInr: 0,
        open0930: null,
        close1529: null,
        hasOpeningBars: false,
      };
      byDay.set(parts.dateKey, day);
    }

    if (minuteOfDay >= MIN_0915 && minuteOfDay <= MIN_0929) {
      day.hasOpeningBars = true;
      if (day.open0915 === null) day.open0915 = open;
      day.close0929 = close;
      day.vol15m += volume;
      const typicalPrice = (high + low + close) / 3;
      day.turnoverInr += typicalPrice * volume;
    } else if (minuteOfDay >= MIN_0930) {
      if (day.open0930 === null) day.open0930 = open;
      day.close1529 = close;
    }
  }

  const rows: Screener2MatrixRow[] = [];
  const evaluatedDates: string[] = [];

  for (const [dateKey, day] of byDay.entries()) {
    if (!day.hasOpeningBars || day.open0915 === null || day.close0929 === null || day.vol15m <= 0) {
      continue;
    }
    evaluatedDates.push(dateKey);

    const turnoverCr = Number((day.turnoverInr / CRORE_DIVISOR).toFixed(2));
    const bias: CandleBias = day.close0929 >= day.open0915 ? 'BULLISH' : 'BEARISH';
    const candleChangePct =
      day.open0915 > 0 ? ((day.close0929 - day.open0915) / day.open0915) * 100 : 0;
    const followThroughPct =
      day.open0930 !== null && day.open0930 > 0 && day.close1529 !== null
        ? ((day.close1529 - day.open0930) / day.open0930) * 100
        : null;

    rows.push({
      dateKey,
      symbol: meta.symbol,
      underlying: meta.underlying,
      name: meta.name,
      lotSize: meta.lot_size,
      open0915: day.open0915,
      close0929: day.close0929,
      candleChangePct: Number(candleChangePct.toFixed(2)),
      bias,
      volume15m: day.vol15m,
      turnoverCr,
      followThroughPct: followThroughPct !== null ? Number(followThroughPct.toFixed(2)) : null,
    });
  }

  evaluatedDates.sort((a, b) => a.localeCompare(b));
  rows.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  return { rows, evaluatedDates };
}

function toScreener2BreakoutEvent(
  row: Screener2MatrixRow,
  minTurnoverCr: number,
): Screener2BreakoutEvent {
  const ratio = minTurnoverCr > 0 ? row.turnoverCr / minTurnoverCr : 0;
  return {
    id: `${row.dateKey}::${row.symbol}`,
    dateKey: row.dateKey,
    dayLabel: formatIstDateLabel(row.dateKey),
    symbol: row.symbol,
    underlying: row.underlying,
    name: row.name,
    lotSize: row.lotSize,
    triggerTime: '09:30:00 IST',
    open0915: row.open0915,
    close0929: row.close0929,
    candleChangePct: row.candleChangePct,
    bias: row.bias,
    volume15m: row.volume15m,
    turnoverCr: row.turnoverCr,
    thresholdRatio: Number(ratio.toFixed(2)),
    followThroughPct: row.followThroughPct,
    isLive: false,
  };
}

/**
 * Pure Stage-2 in-memory filter across pre-computed Opening 15m Turnover matrix.
 * Evaluates both latest session and N-day backtest history in < 5ms.
 */
export function filterScreener2Matrix(
  allRows: Screener2MatrixRow[],
  evaluatedDates: string[],
  options: {
    minTurnoverCr: number;
    days: number;
    latestGlobalEpoch: number;
  },
): {
  latestCompletedDateKey: string | null;
  latestCompletedMatches: Screener2BreakoutEvent[];
  backtestHistory: Screener2DashboardPayload['backtest_history'];
} {
  const minTurnoverCr = Math.max(0.1, options.minTurnoverCr);
  const days = Math.max(7, Math.min(365, Math.round(options.days || 90)));
  const sortedDates = Array.from(new Set(evaluatedDates)).sort((a, b) => a.localeCompare(b));

  const latestCompletedDateKey =
    sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : null;

  const refEpoch =
    options.latestGlobalEpoch > 0 ? options.latestGlobalEpoch : Math.floor(Date.now() / 1000);
  const cutoffDateKey = epochToIstParts(refEpoch - days * 86400).dateKey;

  const datesInWindow = sortedDates.filter((d) => d >= cutoffDateKey);
  const events: Screener2BreakoutEvent[] = [];
  const latestCompletedMatches: Screener2BreakoutEvent[] = [];

  for (const row of allRows) {
    if (row.turnoverCr < minTurnoverCr) continue;

    if (latestCompletedDateKey && row.dateKey === latestCompletedDateKey) {
      latestCompletedMatches.push(toScreener2BreakoutEvent(row, minTurnoverCr));
    }
    if (row.dateKey >= cutoffDateKey) {
      events.push(toScreener2BreakoutEvent(row, minTurnoverCr));
    }
  }

  latestCompletedMatches.sort((a, b) => b.turnoverCr - a.turnoverCr);
  events.sort((a, b) => {
    const cmp = b.dateKey.localeCompare(a.dateKey);
    if (cmp !== 0) return cmp;
    return b.turnoverCr - a.turnoverCr;
  });

  const dailyChart = buildScreener2DailyChartSeries(datesInWindow, events);

  let bullishCount = 0;
  let highestTurnover: Screener2DashboardPayload['backtest_history']['highest_turnover'] = null;
  for (const ev of events) {
    if (ev.bias === 'BULLISH') bullishCount++;
    if (!highestTurnover || ev.turnoverCr > highestTurnover.turnoverCr) {
      highestTurnover = {
        symbol: ev.symbol,
        underlying: ev.underlying,
        turnoverCr: ev.turnoverCr,
        dateKey: ev.dateKey,
      };
    }
  }

  const totalTriggers = events.length;
  const tradingDaysEvaluated = datesInWindow.length;
  const avgTriggersPerDay =
    tradingDaysEvaluated > 0 ? Number((totalTriggers / tradingDaysEvaluated).toFixed(1)) : 0;
  const bullishPct = totalTriggers > 0 ? Math.round((bullishCount / totalTriggers) * 100) : 0;
  const bearishPct = totalTriggers > 0 ? 100 - bullishPct : 0;

  return {
    latestCompletedDateKey,
    latestCompletedMatches,
    backtestHistory: {
      days,
      trading_days_evaluated: tradingDaysEvaluated,
      total_triggers: totalTriggers,
      avg_triggers_per_day: avgTriggersPerDay,
      bullish_pct: bullishPct,
      bearish_pct: bearishPct,
      highest_turnover: highestTurnover,
      daily_chart: dailyChart,
      events,
    },
  };
}

export function buildScreener2DailyChartSeries(
  evaluatedDateKeys: string[],
  events: Screener2BreakoutEvent[],
): Screener2DailyChartPoint[] {
  const uniqueDates = Array.from(new Set(evaluatedDateKeys)).sort((a, b) => a.localeCompare(b));
  const byDate = new Map<string, Screener2BreakoutEvent[]>();

  for (const ev of events) {
    const list = byDate.get(ev.dateKey);
    if (list) list.push(ev);
    else byDate.set(ev.dateKey, [ev]);
  }

  return uniqueDates.map((dateKey) => {
    const dayEvents = byDate.get(dateKey) ?? [];
    let bullishCount = 0;
    let bearishCount = 0;
    let topEvent: Screener2BreakoutEvent | null = null;

    for (const ev of dayEvents) {
      if (ev.bias === 'BULLISH') bullishCount++;
      else bearishCount++;
      if (!topEvent || ev.turnoverCr > topEvent.turnoverCr) {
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
      topTurnoverCr: topEvent ? topEvent.turnoverCr : null,
    };
  });
}

export function serializeScreener2Csv(events: Screener2BreakoutEvent[]): string {
  const header = [
    'Date',
    'Symbol',
    'Trigger Time',
    '15m Bias',
    '09:15 Open',
    '09:29 Close',
    '15m % Move',
    '15m Volume',
    '15m Turnover (Rs Cr)',
    'Threshold Multiple',
    '09:30->15:29 Follow-Through %',
  ];

  const rows = events.map((ev) => [
    ev.dateKey,
    ev.symbol,
    ev.triggerTime,
    ev.bias,
    ev.open0915,
    ev.close0929,
    `${ev.candleChangePct}%`,
    ev.volume15m,
    ev.turnoverCr.toFixed(2),
    `${ev.thresholdRatio.toFixed(2)}x`,
    ev.followThroughPct !== null ? `${ev.followThroughPct}%` : '',
  ]);

  return [header, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
}
