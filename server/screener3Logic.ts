import type { CandleTuple } from './types.ts';
import type {
  DailyOhlcvBar,
  Screener3BreakoutEvent,
  Screener3DailyChartPoint,
  Screener3DashboardPayload,
  Screener3RulesConfig,
  Screener3SymbolSeries,
} from './screener3Types.ts';
import { epochToIstParts, isRegularNseSessionCandle } from './pureLogic.ts';
import { escapeCsvCell, formatIstDateLabel, formatShortDateLabel } from './screener1Logic.ts';

const CRORE_DIVISOR = 10_000_000;
const MIN_0915 = 9 * 60 + 15; // 555
const MIN_0929 = 9 * 60 + 29; // 569
const MIN_0930 = 9 * 60 + 30; // 570

export const DEFAULT_SCREENER3_RULES: Screener3RulesConfig = {
  high_lookback_days: 20,
  enable_20d_high: true,
  enable_rsi: false,
  rsi_period: 9,
  rsi_min: 60,
  enable_vol_contraction: false,
  enable_min_gain: true,
  min_gain_multiplier: 1.02,
  enable_prev_high: true,
  enable_min_turnover: true,
  min_turnover_cr: 20.0,
};

function clampNumber(val: unknown, fallback: number, min: number, max: number, decimals?: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(min, Math.min(max, n));
  return decimals !== undefined ? Number(clamped.toFixed(decimals)) : clamped;
}

export function sanitizeScreener3Rules(
  input?: Partial<Screener3RulesConfig> | null,
  base: Screener3RulesConfig = DEFAULT_SCREENER3_RULES,
): Screener3RulesConfig {
  const src = input ?? {};
  return {
    high_lookback_days: Math.round(clampNumber(src.high_lookback_days, base.high_lookback_days, 2, 250)),
    enable_20d_high: typeof src.enable_20d_high === 'boolean' ? src.enable_20d_high : base.enable_20d_high,
    enable_rsi: typeof src.enable_rsi === 'boolean' ? src.enable_rsi : base.enable_rsi,
    rsi_period: Math.round(clampNumber(src.rsi_period, base.rsi_period, 2, 50)),
    rsi_min: clampNumber(src.rsi_min, base.rsi_min, 1, 99, 1),
    enable_vol_contraction:
      typeof src.enable_vol_contraction === 'boolean'
        ? src.enable_vol_contraction
        : base.enable_vol_contraction,
    enable_min_gain: typeof src.enable_min_gain === 'boolean' ? src.enable_min_gain : base.enable_min_gain,
    min_gain_multiplier: clampNumber(src.min_gain_multiplier, base.min_gain_multiplier, 0.5, 2.0, 4),
    enable_prev_high: typeof src.enable_prev_high === 'boolean' ? src.enable_prev_high : base.enable_prev_high,
    enable_min_turnover:
      typeof src.enable_min_turnover === 'boolean' ? src.enable_min_turnover : base.enable_min_turnover,
    min_turnover_cr: clampNumber(src.min_turnover_cr, base.min_turnover_cr, 0.1, 10000, 2),
  };
}

/**
 * Resamples regular NSE session (09:15 - 15:29 IST) 1m candles into ascending Daily OHLCV bars.
 * Captures both full-day turnover and First 15m Turnover = (09:29 Close * 09:15..09:29 Volume) / 10,000,000 in Rs Crores.
 */
export function resample1mToDailyBars(candles: CandleTuple[]): DailyOhlcvBar[] {
  const byDay = new Map<
    string,
    {
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      first15mHigh: number;
      first15mClose: number;
      first15mVolume: number;
    }
  >();

  const sorted = [...candles].sort((a, b) => a[0] - b[0]);

  for (const row of sorted) {
    const [epoch, open, high, low, close, volume] = row;
    if (!isRegularNseSessionCandle(epoch)) continue;
    const parts = epochToIstParts(epoch);
    const minuteOfDay = parts.hour * 60 + parts.minute;
    const isFirst15m = minuteOfDay >= MIN_0915 && minuteOfDay <= MIN_0929;
    const posVol = Math.max(0, volume);

    const existing = byDay.get(parts.dateKey);
    if (!existing) {
      byDay.set(parts.dateKey, {
        open,
        high,
        low,
        close,
        volume: posVol,
        first15mHigh: isFirst15m ? high : 0,
        first15mClose: isFirst15m ? close : 0,
        first15mVolume: isFirst15m ? posVol : 0,
      });
    } else {
      if (high > existing.high) existing.high = high;
      if (low < existing.low) existing.low = low;
      existing.close = close;
      existing.volume += posVol;
      if (isFirst15m) {
        if (high > existing.first15mHigh) existing.first15mHigh = high;
        existing.first15mClose = close;
        existing.first15mVolume += posVol;
      }
    }
  }

  const bars: DailyOhlcvBar[] = [];
  const sortedDates = Array.from(byDay.keys()).sort((a, b) => a.localeCompare(b));
  for (const dateKey of sortedDates) {
    const day = byDay.get(dateKey)!;
    if (day.close <= 0 || day.volume <= 0) continue;
    const first15mTurnoverCr =
      day.first15mClose > 0 && day.first15mVolume > 0
        ? Number(((day.first15mClose * day.first15mVolume) / CRORE_DIVISOR).toFixed(2))
        : 0;
    const first15mMaxTurnoverCr =
      day.first15mHigh > 0 && day.first15mVolume > 0
        ? Number(((day.first15mHigh * day.first15mVolume) / CRORE_DIVISOR).toFixed(2))
        : 0;

    bars.push({
      dateKey,
      open: day.open,
      high: day.high,
      low: day.low,
      close: day.close,
      volume: day.volume,
      turnoverCr: Number(((day.close * day.volume) / CRORE_DIVISOR).toFixed(2)),
      first15mClose: day.first15mClose,
      first15mVolume: day.first15mVolume,
      first15mTurnoverCr,
      first15mMaxTurnoverCr,
    });
  }

  return bars;
}

export interface WilderRsiState {
  rsiValues: Array<number | null>;
  avgGains: Array<number | null>;
  avgLosses: Array<number | null>;
  lastAvgGain: number | null;
  lastAvgLoss: number | null;
  lastClose: number | null;
}

/**
 * Computes Wilder's Relative Strength Index (alpha = 1 / period).
 * Returns null for indices < period, and preserves per-bar (avgGain, avgLoss)
 * plus final (avgGain, avgLoss, lastClose) for O(1) intraday & live RSI updates.
 */
export function computeWilderRsiSeries(closes: number[], period = 9): WilderRsiState {
  const p = Math.max(2, Math.round(period));
  const rsiValues: Array<number | null> = new Array(closes.length).fill(null);
  const avgGains: Array<number | null> = new Array(closes.length).fill(null);
  const avgLosses: Array<number | null> = new Array(closes.length).fill(null);

  if (closes.length <= p) {
    return {
      rsiValues,
      avgGains,
      avgLosses,
      lastAvgGain: null,
      lastAvgLoss: null,
      lastClose: closes.length > 0 ? closes[closes.length - 1] : null,
    };
  }

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= p; i++) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gainSum += delta;
    else lossSum += -delta;
  }

  let avgGain = gainSum / p;
  let avgLoss = lossSum / p;

  const calcRsi = (ag: number, al: number): number => {
    if (al === 0 && ag === 0) return 50;
    if (al === 0) return 100;
    const rs = ag / al;
    return Number((100 - 100 / (1 + rs)).toFixed(2));
  };

  rsiValues[p] = calcRsi(avgGain, avgLoss);
  avgGains[p] = avgGain;
  avgLosses[p] = avgLoss;

  for (let i = p + 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;
    rsiValues[i] = calcRsi(avgGain, avgLoss);
    avgGains[i] = avgGain;
    avgLosses[i] = avgLoss;
  }

  return {
    rsiValues,
    avgGains,
    avgLosses,
    lastAvgGain: avgGain,
    lastAvgLoss: avgLoss,
    lastClose: closes[closes.length - 1],
  };
}

export function computeLiveWilderRsi(
  lastClose: number | null,
  lastAvgGain: number | null,
  lastAvgLoss: number | null,
  period: number,
  liveLtp: number,
): number | null {
  if (
    lastClose === null ||
    lastAvgGain === null ||
    lastAvgLoss === null ||
    !Number.isFinite(liveLtp) ||
    liveLtp <= 0
  ) {
    return null;
  }
  const p = Math.max(2, Math.round(period));
  const delta = liveLtp - lastClose;
  const gain = delta > 0 ? delta : 0;
  const loss = delta < 0 ? -delta : 0;
  const nextGain = (lastAvgGain * (p - 1) + gain) / p;
  const nextLoss = (lastAvgLoss * (p - 1) + loss) / p;
  if (nextLoss === 0 && nextGain === 0) return 50;
  if (nextLoss === 0) return 100;
  const rs = nextGain / nextLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

export interface Screener3CandidateContext {
  close0: number;
  prevClose: number;
  prevHigh: number;
  highLookbackLevel: number;
  rsiValue: number | null;
  volT1: number | null;
  volT2: number | null;
  turnoverCr: number;
}

export function evaluateScreener3Candidate(
  ctx: Screener3CandidateContext,
  rules: Screener3RulesConfig,
): boolean {
  if (ctx.close0 <= 0 || ctx.prevClose <= 0) return false;
  if (rules.enable_20d_high && !(ctx.close0 > ctx.highLookbackLevel)) return false;
  if (rules.enable_rsi) {
    if (ctx.rsiValue === null || !(ctx.rsiValue > rules.rsi_min)) return false;
  }
  if (rules.enable_vol_contraction) {
    if (ctx.volT1 === null || ctx.volT2 === null || !(ctx.volT1 < ctx.volT2)) return false;
  }
  if (rules.enable_min_gain && !(ctx.close0 > ctx.prevClose * rules.min_gain_multiplier)) {
    return false;
  }
  if (rules.enable_prev_high && !(ctx.close0 > ctx.prevHigh)) return false;
  if (rules.enable_min_turnover && !(ctx.turnoverCr > rules.min_turnover_cr)) return false;
  return true;
}

export interface Screener3TriggerContext {
  symbol: string;
  dateKey: string;
  prevClose: number;
  prevHigh: number;
  highLookbackLevel: number;
  volT1: number;
  volT2: number | null;
  rsiPrevClose: number | null;
  rsiPrevAvgGain: number | null;
  rsiPrevAvgLoss: number | null;
  passedAtEodClose: boolean;
  t1Close: number | null;
  t5Close: number | null;
}

export interface Screener3IntradaySnapshot {
  triggerTime: string;
  triggerPrice: number;
  turnoverCr: number;
  rsiValue: number | null;
}

/**
 * Walks ascending 1m regular-session candles for a single trading day strictly inside the
 * opening 15-minute candle (09:15..09:29 IST) and returns the earliest 1m snapshot when
 * all active Screener 3 rules were satisfied, or null if not satisfied inside 09:15..09:29.
 */
export function findFirstIntradayTriggerSnapshot(
  dayCandles: CandleTuple[],
  ctx: Screener3TriggerContext,
  rules: Screener3RulesConfig,
): Screener3IntradaySnapshot | null {
  if (dayCandles.length === 0) return null;

  let cumVol15m = 0;

  for (const row of dayCandles) {
    const [epoch, _open, high, _low, close, volume] = row;
    if (!isRegularNseSessionCandle(epoch)) continue;
    const parts = epochToIstParts(epoch);
    if (parts.dateKey !== ctx.dateKey) continue;

    const minuteOfDay = parts.hour * 60 + parts.minute;
    if (minuteOfDay > MIN_0929) break;
    if (minuteOfDay < MIN_0915) continue;

    cumVol15m += Math.max(0, volume);
    if (cumVol15m <= 0 || close <= 0 || high <= 0) continue;

    const closeTurnoverCr = Number(((close * cumVol15m) / CRORE_DIVISOR).toFixed(2));
    const closeRsi = rules.enable_rsi
      ? computeLiveWilderRsi(
          ctx.rsiPrevClose,
          ctx.rsiPrevAvgGain,
          ctx.rsiPrevAvgLoss,
          rules.rsi_period,
          close,
        )
      : null;

    if (
      evaluateScreener3Candidate(
        {
          close0: close,
          prevClose: ctx.prevClose,
          prevHigh: ctx.prevHigh,
          highLookbackLevel: ctx.highLookbackLevel,
          rsiValue: closeRsi,
          volT1: ctx.volT1,
          volT2: ctx.volT2,
          turnoverCr: closeTurnoverCr,
        },
        rules,
      )
    ) {
      return {
        triggerTime: `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}:00 IST`,
        triggerPrice: close,
        turnoverCr: closeTurnoverCr,
        rsiValue: closeRsi,
      };
    }

    if (high > close) {
      const highTurnoverCr = Number(((high * cumVol15m) / CRORE_DIVISOR).toFixed(2));
      const highRsi = rules.enable_rsi
        ? computeLiveWilderRsi(
            ctx.rsiPrevClose,
            ctx.rsiPrevAvgGain,
            ctx.rsiPrevAvgLoss,
            rules.rsi_period,
            high,
          )
        : null;

      if (
        evaluateScreener3Candidate(
          {
            close0: high,
            prevClose: ctx.prevClose,
            prevHigh: ctx.prevHigh,
            highLookbackLevel: ctx.highLookbackLevel,
            rsiValue: highRsi,
            volT1: ctx.volT1,
            volT2: ctx.volT2,
            turnoverCr: highTurnoverCr,
          },
          rules,
        )
      ) {
        return {
          triggerTime: `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}:00 IST`,
          triggerPrice: high,
          turnoverCr: highTurnoverCr,
          rsiValue: highRsi,
        };
      }
    }
  }

  return null;
}

export function findFirstIntradayTriggerTime(
  dayCandles: CandleTuple[],
  ctx: Screener3TriggerContext,
  rules: Screener3RulesConfig,
): string | null {
  return findFirstIntradayTriggerSnapshot(dayCandles, ctx, rules)?.triggerTime ?? null;
}

export function summarizeScreener3Backtest(
  days: number,
  datesInWindow: string[],
  events: Screener3BreakoutEvent[],
): Screener3DashboardPayload['backtest_history'] {
  const sortedEvents = [...events].sort((a, b) => {
    const cmp = b.dateKey.localeCompare(a.dateKey);
    if (cmp !== 0) return cmp;
    return b.change1dPct - a.change1dPct;
  });

  const dailyChart = buildScreener3DailyChartSeries(datesInWindow, sortedEvents);

  let t1Sum = 0;
  let t1Count = 0;
  let t5Sum = 0;
  let t5Count = 0;
  for (const ev of sortedEvents) {
    if (ev.t1ReturnPct !== null) {
      t1Sum += ev.t1ReturnPct;
      t1Count++;
    }
    if (ev.t5ReturnPct !== null) {
      t5Sum += ev.t5ReturnPct;
      t5Count++;
    }
  }

  const totalTriggers = sortedEvents.length;
  const tradingDaysEvaluated = datesInWindow.length;
  const avgTriggersPerDay =
    tradingDaysEvaluated > 0 ? Number((totalTriggers / tradingDaysEvaluated).toFixed(1)) : 0;

  return {
    days,
    trading_days_evaluated: tradingDaysEvaluated,
    total_triggers: totalTriggers,
    avg_triggers_per_day: avgTriggersPerDay,
    avg_t1_return_pct: t1Count > 0 ? Number((t1Sum / t1Count).toFixed(2)) : null,
    avg_t5_return_pct: t5Count > 0 ? Number((t5Sum / t5Count).toFixed(2)) : null,
    daily_chart: dailyChart,
    events: sortedEvents,
  };
}

/**
 * Evaluates Screener 3 conditions strictly on each day's FIRST 15-minute candle (09:15–09:29 IST):
 * - first15mClose > 1 day ago Max(N, Daily High)
 * - RSI(period) at first15mClose > rsi_min (if enabled)
 * - 1 day ago Volume < 2 days ago Volume (if enabled)
 * - first15mClose > 1 day ago Close * min_gain_multiplier (if enabled)
 * - first15mClose > 1 day ago High (if enabled)
 * - first15mTurnoverCr > min_turnover_cr (if enabled)
 * Any stock passing at the first 15m candle close stays included in backtest results even if it
 * reverses later in the session (`liveStatus: 'SLIPPED_BELOW'`).
 */
export function filterScreener3Matrix(
  seriesList: Screener3SymbolSeries[],
  evaluatedDates: string[],
  rulesInput: Screener3RulesConfig,
  options: {
    days: number;
    latestGlobalEpoch: number;
  },
): {
  rules: Screener3RulesConfig;
  days: number;
  datesInWindow: string[];
  latestCompletedDateKey: string | null;
  latestCompletedMatches: Screener3BreakoutEvent[];
  backtestHistory: Screener3DashboardPayload['backtest_history'];
  triggerContexts: Map<string, Screener3TriggerContext>;
} {
  const rules = sanitizeScreener3Rules(rulesInput);
  const days = Math.max(7, Math.min(365, Math.round(options.days || 90)));
  const sortedDates = Array.from(new Set(evaluatedDates)).sort((a, b) => a.localeCompare(b));
  const latestCompletedDateKey =
    sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : null;

  const refEpoch =
    options.latestGlobalEpoch > 0 ? options.latestGlobalEpoch : Math.floor(Date.now() / 1000);
  const cutoffDateKey = epochToIstParts(refEpoch - days * 86400).dateKey;
  const datesInWindow = sortedDates.filter((d) => d >= cutoffDateKey);

  const events: Screener3BreakoutEvent[] = [];
  const latestCompletedMatches: Screener3BreakoutEvent[] = [];
  const triggerContexts = new Map<string, Screener3TriggerContext>();
  const lookback = rules.high_lookback_days;

  for (const symSeries of seriesList) {
    const bars = symSeries.bars;
    if (bars.length < lookback + 1) continue;

    const closes = bars.map((b) => b.close);
    const { rsiValues, avgGains, avgLosses } = computeWilderRsiSeries(closes, rules.rsi_period);

    for (let i = lookback; i < bars.length; i++) {
      const bar = bars[i];
      const isLatestSession = Boolean(latestCompletedDateKey && bar.dateKey === latestCompletedDateKey);
      const isInWindow = bar.dateKey >= cutoffDateKey;
      if (!isLatestSession && !isInWindow) continue;
      if (bar.first15mClose <= 0 || bar.first15mVolume <= 0) continue;

      const prevBar = bars[i - 1];
      const prev2Bar = i >= 2 ? bars[i - 2] : null;

      let highLookbackLevel = 0;
      for (let k = i - lookback; k < i; k++) {
        if (bars[k].high > highLookbackLevel) {
          highLookbackLevel = bars[k].high;
        }
      }

      const first15mTurnoverCr = bar.first15mTurnoverCr ?? 0;
      const rsiAt15m = computeLiveWilderRsi(
        prevBar.close,
        avgGains[i - 1] ?? null,
        avgLosses[i - 1] ?? null,
        rules.rsi_period,
        bar.first15mClose,
      );

      const passesFirst15m = evaluateScreener3Candidate(
        {
          close0: bar.first15mClose,
          prevClose: prevBar.close,
          prevHigh: prevBar.high,
          highLookbackLevel,
          rsiValue: rsiAt15m,
          volT1: prevBar.volume,
          volT2: prev2Bar ? prev2Bar.volume : null,
          turnoverCr: first15mTurnoverCr,
        },
        rules,
      );

      if (!passesFirst15m) continue;

      const passesEod = evaluateScreener3Candidate(
        {
          close0: bar.close,
          prevClose: prevBar.close,
          prevHigh: prevBar.high,
          highLookbackLevel,
          rsiValue: rsiValues[i] ?? null,
          volT1: prevBar.volume,
          volT2: prev2Bar ? prev2Bar.volume : null,
          turnoverCr: first15mTurnoverCr,
        },
        rules,
      );

      const change1dPct =
        prevBar.close > 0
          ? Number((((bar.first15mClose - prevBar.close) / prevBar.close) * 100).toFixed(2))
          : 0;
      const pctAboveHigh =
        highLookbackLevel > 0
          ? Number((((bar.first15mClose - highLookbackLevel) / highLookbackLevel) * 100).toFixed(2))
          : 0;
      const volumeRatio =
        prevBar.volume > 0 ? Number((bar.volume / prevBar.volume).toFixed(2)) : null;

      const t1Bar = i + 1 < bars.length ? bars[i + 1] : null;
      const t5Bar = i + 5 < bars.length ? bars[i + 5] : null;
      const t1ReturnPct =
        t1Bar && bar.first15mClose > 0
          ? Number((((t1Bar.close - bar.first15mClose) / bar.first15mClose) * 100).toFixed(2))
          : null;
      const t5ReturnPct =
        t5Bar && bar.first15mClose > 0
          ? Number((((t5Bar.close - bar.first15mClose) / bar.first15mClose) * 100).toFixed(2))
          : null;

      const eventId = `${bar.dateKey}::${symSeries.symbol}`;
      triggerContexts.set(eventId, {
        symbol: symSeries.symbol,
        dateKey: bar.dateKey,
        prevClose: prevBar.close,
        prevHigh: prevBar.high,
        highLookbackLevel,
        volT1: prevBar.volume,
        volT2: prev2Bar ? prev2Bar.volume : null,
        rsiPrevClose: prevBar.close,
        rsiPrevAvgGain: avgGains[i - 1] ?? null,
        rsiPrevAvgLoss: avgLosses[i - 1] ?? null,
        passedAtEodClose: passesEod,
        t1Close: t1Bar ? t1Bar.close : null,
        t5Close: t5Bar ? t5Bar.close : null,
      });

      const ev: Screener3BreakoutEvent = {
        id: eventId,
        dateKey: bar.dateKey,
        dayLabel: formatIstDateLabel(bar.dateKey),
        symbol: symSeries.symbol,
        underlying: symSeries.underlying,
        name: symSeries.name,
        lotSize: symSeries.lotSize,
        triggerTime: '09:30:00 IST',
        triggerPrice: bar.first15mClose,
        first15mClose: bar.first15mClose,
        close: bar.close,
        prevClose: prevBar.close,
        change1dPct,
        highLookbackLevel: Number(highLookbackLevel.toFixed(2)),
        pctAboveHighLookback: pctAboveHigh,
        rsiValue: rsiAt15m,
        volume: bar.volume,
        prevVolume: prevBar.volume,
        volumeRatio,
        turnoverCr: bar.turnoverCr,
        first15mTurnoverCr,
        first15mVolume: bar.first15mVolume ?? 0,
        t1ReturnPct,
        t5ReturnPct,
        isLive: false,
        liveStatus: passesEod ? 'ACTIVE' : 'SLIPPED_BELOW',
      };

      if (isLatestSession) {
        latestCompletedMatches.push(ev);
      }
      if (isInWindow) {
        events.push(ev);
      }
    }
  }

  latestCompletedMatches.sort((a, b) => {
    if (a.liveStatus !== b.liveStatus) {
      return a.liveStatus === 'ACTIVE' ? -1 : 1;
    }
    return b.change1dPct - a.change1dPct;
  });

  const backtestHistory = summarizeScreener3Backtest(days, datesInWindow, events);

  return {
    rules,
    days,
    datesInWindow,
    latestCompletedDateKey,
    latestCompletedMatches,
    triggerContexts,
    backtestHistory,
  };
}

export function buildScreener3DailyChartSeries(
  evaluatedDateKeys: string[],
  events: Screener3BreakoutEvent[],
): Screener3DailyChartPoint[] {
  const uniqueDates = Array.from(new Set(evaluatedDateKeys)).sort((a, b) => a.localeCompare(b));
  const byDate = new Map<string, Screener3BreakoutEvent[]>();

  for (const ev of events) {
    const list = byDate.get(ev.dateKey);
    if (list) list.push(ev);
    else byDate.set(ev.dateKey, [ev]);
  }

  return uniqueDates.map((dateKey) => {
    const dayEvents = byDate.get(dateKey) ?? [];
    let topEvent: Screener3BreakoutEvent | null = null;
    for (const ev of dayEvents) {
      const evVal = ev.first15mTurnoverCr ?? ev.turnoverCr;
      const topVal = topEvent ? (topEvent.first15mTurnoverCr ?? topEvent.turnoverCr) : -1;
      if (!topEvent || evVal > topVal) {
        topEvent = ev;
      }
    }
    return {
      dateKey,
      dayLabel: formatIstDateLabel(dateKey),
      shortLabel: formatShortDateLabel(dateKey),
      totalTriggers: dayEvents.length,
      topSymbol: topEvent ? topEvent.underlying : null,
      topTurnoverCr: topEvent ? (topEvent.first15mTurnoverCr ?? topEvent.turnoverCr) : null,
    };
  });
}

export function serializeScreener3Csv(events: Screener3BreakoutEvent[]): string {
  const header = [
    'Date',
    'Symbol',
    'Trigger Time',
    'First 15m Close',
    'EOD Close / LTP',
    'Status',
    'First 15m % Move',
    'N-Day High Level',
    '% Above N-Day High',
    'RSI (at 15m)',
    'First 15m Volume',
    'Daily Volume',
    'Vol Ratio vs T-1',
    'First 15m Turnover (Rs Cr)',
    'Daily Turnover (Rs Cr)',
    'T+1 Return %',
    'T+5 Return %',
  ];

  const rows = events.map((ev) => [
    ev.dateKey,
    ev.symbol,
    ev.triggerTime,
    ev.first15mClose ?? ev.triggerPrice ?? ev.close,
    ev.close,
    ev.liveStatus === 'SLIPPED_BELOW' ? 'REVERSED' : 'HELD',
    `${ev.change1dPct}%`,
    ev.highLookbackLevel,
    `${ev.pctAboveHighLookback}%`,
    ev.rsiValue !== null ? ev.rsiValue.toFixed(2) : '',
    ev.first15mVolume ?? '',
    ev.volume,
    ev.volumeRatio !== null ? `${ev.volumeRatio.toFixed(2)}x` : '',
    (ev.first15mTurnoverCr ?? ev.turnoverCr).toFixed(2),
    ev.turnoverCr.toFixed(2),
    ev.t1ReturnPct !== null ? `${ev.t1ReturnPct}%` : '',
    ev.t5ReturnPct !== null ? `${ev.t5ReturnPct}%` : '',
  ]);

  return [header, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
}
