import type { CandleTuple } from './types.ts';
import { epochToIstParts } from './pureLogic.ts';

export interface IntradayStructure {
  symbol: string;
  session_open: number;
  ltp: number;
  day_high: number;
  day_low: number;
  vwap: number;
  orb15_high: number | null;
  orb15_low: number | null;
  orb15_locked: boolean;
  last_5m_close: number | null;
  last_5m_low: number | null;
  last_5m_high: number | null;
}

export interface LiveIntradayTracker {
  symbol: string;
  dateKey: string;
  sessionOpen: number;
  ltp: number;
  dayHigh: number;
  dayLow: number;
  vwap: number;
  orb15High: number | null;
  orb15Low: number | null;
  orb15Locked: boolean;
  current5mBucketIdx: number | null;
  current5mHigh: number;
  current5mLow: number;
  current5mClose: number;
  last5mHigh: number | null;
  last5mLow: number | null;
  last5mClose: number | null;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

/**
 * Computes intraday VWAP, 15m ORB, and latest completed 5m candle from 1m bars.
 */
export function computeIntradayStructure(
  symbol: string,
  today1mBars: readonly CandleTuple[],
  liveLtp?: number | null,
  liveAtp?: number | null,
): IntradayStructure | null {
  if (today1mBars.length === 0) return null;

  const sorted = [...today1mBars].sort((a, b) => a[0] - b[0]);
  const sessionOpen = sorted[0][1];
  let dayHigh = -Infinity;
  let dayLow = Infinity;
  let cumPv = 0;
  let cumVol = 0;
  let orbHigh = -Infinity;
  let orbLow = Infinity;
  let hasOrb = false;
  let orb15Locked = false;

  const buckets5m = new Map<number, { o: number; h: number; l: number; c: number }>();

  for (const [epoch, o, h, l, c, v] of sorted) {
    const { hour, minute } = epochToIstParts(epoch);
    const minsFromOpen = hour * 60 + minute - (9 * 60 + 15);
    if (minsFromOpen < 0 || minsFromOpen >= 375) continue;

    if (h > dayHigh) dayHigh = h;
    if (l < dayLow) dayLow = l;

    const typical = (h + l + c) / 3;
    cumPv += typical * v;
    cumVol += v;

    if (minsFromOpen >= 0 && minsFromOpen <= 14) {
      hasOrb = true;
      if (h > orbHigh) orbHigh = h;
      if (l < orbLow) orbLow = l;
    }
    if (minsFromOpen >= 15) {
      orb15Locked = true;
    }

    const bIdx = Math.floor(minsFromOpen / 5);
    const existing = buckets5m.get(bIdx);
    if (!existing) {
      buckets5m.set(bIdx, { o, h, l, c });
    } else {
      if (h > existing.h) existing.h = h;
      if (l < existing.l) existing.l = l;
      existing.c = c;
    }
  }

  const lastClose = sorted[sorted.length - 1][4];
  const ltp = liveLtp && liveLtp > 0 ? liveLtp : lastClose;
  if (ltp > dayHigh) dayHigh = ltp;
  if (ltp < dayLow) dayLow = ltp;

  const vwap =
    liveAtp && liveAtp > 0
      ? liveAtp
      : cumVol > 0
        ? cumPv / cumVol
        : ltp;

  const sortedB = Array.from(buckets5m.keys()).sort((a, b) => a - b);
  const completedIdx = sortedB.length > 1 ? sortedB[sortedB.length - 2] : sortedB[sortedB.length - 1];
  const last5m = completedIdx !== undefined ? buckets5m.get(completedIdx) ?? null : null;

  return {
    symbol,
    session_open: round2(sessionOpen),
    ltp: round2(ltp),
    day_high: round2(dayHigh),
    day_low: round2(dayLow),
    vwap: round2(vwap),
    orb15_high: hasOrb ? round2(orbHigh) : null,
    orb15_low: hasOrb ? round2(orbLow) : null,
    orb15_locked: orb15Locked,
    last_5m_close: last5m ? round2(last5m.c) : null,
    last_5m_low: last5m ? round2(last5m.l) : null,
    last_5m_high: last5m ? round2(last5m.h) : null,
  };
}

/**
 * Updates an in-memory live intraday structure tracker from Fyers `/data/quotes` or WebSocket ticks
 * without requiring `/data/history` 1m polling during market hours.
 */
export function updateLiveIntradayTracker(
  prev: LiveIntradayTracker | undefined,
  params: {
    symbol: string;
    dateKey: string;
    secondOfDayIst: number;
    ltp: number;
    openPrice: number;
    atp: number;
    dayHigh?: number;
    dayLow?: number;
  },
): LiveIntradayTracker | null {
  const { symbol, dateKey, secondOfDayIst, ltp, openPrice, atp } = params;
  if (!Number.isFinite(ltp) || ltp <= 0) return prev ?? null;

  const minsFromOpen = Math.floor((secondOfDayIst - (9 * 3600 + 15 * 60)) / 60);
  if (minsFromOpen < 0 || minsFromOpen >= 375) return prev ?? null;

  const effectiveOpen = openPrice > 0 ? openPrice : prev?.sessionOpen ?? ltp;
  const effectiveVwap = atp > 0 ? atp : prev?.vwap ?? ltp;
  const bIdx = Math.floor(minsFromOpen / 5);

  if (!prev || prev.dateKey !== dateKey) {
    const inOrb = minsFromOpen < 15;
    return {
      symbol,
      dateKey,
      sessionOpen: effectiveOpen,
      ltp,
      dayHigh: Math.max(effectiveOpen, ltp, params.dayHigh ?? ltp),
      dayLow: Math.min(effectiveOpen, ltp, params.dayLow ?? ltp),
      vwap: effectiveVwap,
      orb15High: inOrb ? Math.max(effectiveOpen, ltp) : params.dayHigh && params.dayHigh > 0 ? params.dayHigh : ltp,
      orb15Low: inOrb ? Math.min(effectiveOpen, ltp) : params.dayLow && params.dayLow > 0 ? params.dayLow : ltp,
      orb15Locked: minsFromOpen >= 15,
      current5mBucketIdx: bIdx,
      current5mHigh: ltp,
      current5mLow: ltp,
      current5mClose: ltp,
      last5mHigh: null,
      last5mLow: null,
      last5mClose: null,
    };
  }

  let {
    orb15High,
    orb15Low,
    orb15Locked,
    current5mBucketIdx,
    current5mHigh,
    current5mLow,
    current5mClose,
    last5mHigh,
    last5mLow,
    last5mClose,
  } = prev;

  if (minsFromOpen < 15 && !orb15Locked) {
    orb15High = orb15High === null ? ltp : Math.max(orb15High, ltp);
    orb15Low = orb15Low === null ? ltp : Math.min(orb15Low, ltp);
  } else {
    orb15Locked = true;
  }

  if (current5mBucketIdx !== null && bIdx > current5mBucketIdx) {
    // Previous 5m bucket just completed
    last5mHigh = current5mHigh;
    last5mLow = current5mLow;
    last5mClose = current5mClose;
    current5mBucketIdx = bIdx;
    current5mHigh = ltp;
    current5mLow = ltp;
    current5mClose = ltp;
  } else {
    current5mBucketIdx = bIdx;
    current5mHigh = Math.max(current5mHigh, ltp);
    current5mLow = Math.min(current5mLow, ltp);
    current5mClose = ltp;
  }

  return {
    symbol,
    dateKey,
    sessionOpen: prev.sessionOpen > 0 ? prev.sessionOpen : effectiveOpen,
    ltp,
    dayHigh: Math.max(prev.dayHigh, ltp, params.dayHigh ?? ltp),
    dayLow: Math.min(prev.dayLow, ltp, params.dayLow ?? ltp),
    vwap: effectiveVwap,
    orb15High,
    orb15Low,
    orb15Locked,
    current5mBucketIdx,
    current5mHigh,
    current5mLow,
    current5mClose,
    last5mHigh,
    last5mLow,
    last5mClose,
  };
}

export function trackerToIntradayStructure(t: LiveIntradayTracker): IntradayStructure {
  return {
    symbol: t.symbol,
    session_open: round2(t.sessionOpen),
    ltp: round2(t.ltp),
    day_high: round2(t.dayHigh),
    day_low: round2(t.dayLow),
    vwap: round2(t.vwap),
    orb15_high: t.orb15High !== null ? round2(t.orb15High) : null,
    orb15_low: t.orb15Low !== null ? round2(t.orb15Low) : null,
    orb15_locked: t.orb15Locked,
    last_5m_close: t.last5mClose !== null ? round2(t.last5mClose) : round2(t.current5mClose),
    last_5m_low: t.last5mLow !== null ? round2(t.last5mLow) : round2(t.current5mLow),
    last_5m_high: t.last5mHigh !== null ? round2(t.last5mHigh) : round2(t.current5mHigh),
  };
}
