import type {
  Screener1ApproachingItem,
  Screener1BaselineCache,
  Screener1BaselineEntry,
  Screener1BreakoutEvent,
  SessionMode,
} from './screener1Types.ts';
import { telemetry } from './events.ts';
import { getIstClock, liveMarketHub, type IstClock } from './liveMarketHub.ts';
import {
  computeAndSaveScreener1Baseline,
  readScreener1BaselineCache,
} from './screener1Baseline.ts';
import { formatIstDateLabel } from './screener1Logic.ts';

export { getIstClock };

interface LiveSymbolState {
  preOpenVol: number | null;
  open0915: number | null;
  high0915: number | null;
  low0915: number | null;
  ltp: number;
  volTradedToday: number;
  openingVol0915: number;
  triggeredAt: string | null;
  triggeredEvent: Screener1BreakoutEvent | null;
  updatedAt: string;
}

class Screener1LiveEngine {
  private initialized = false;
  private activeDateKey: string | null = null;
  private baseline: Screener1BaselineCache | null = null;
  private symbolStates = new Map<string, LiveSymbolState>();
  private liveMatches = new Map<string, Screener1BreakoutEvent>();
  private lockedDateKey: string | null = null;
  private lastEmitMs = 0;

  public startScheduler(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.baseline = readScreener1BaselineCache();

    liveMarketHub.registerConsumer({
      id: 'screener1',
      onNewTradingDay: (dateKey) => {
        this.resetForNewDay(dateKey);
      },
      onLifecycleTick: (clock) => {
        this.tickLifecycle(clock);
      },
      onTickBatch: (ticks, clock) => {
        this.handleSocketMessage(ticks, clock);
      },
    });
    liveMarketHub.startScheduler();
    this.tickLifecycle(getIstClock());
  }

  public stopScheduler(): void {
    liveMarketHub.stopScheduler();
  }

  public refreshBaseline(excludeDateKey?: string): Screener1BaselineCache {
    this.baseline = computeAndSaveScreener1Baseline(excludeDateKey);
    return this.baseline;
  }

  private resetForNewDay(dateKey: string): void {
    this.activeDateKey = dateKey;
    this.symbolStates.clear();
    this.liveMatches.clear();
    this.lockedDateKey = null;
  }

  private tickLifecycle(clock: IstClock): void {
    if (!clock.isWeekday) return;

    if (this.activeDateKey !== clock.dateKey) {
      this.resetForNewDay(clock.dateKey);
    }

    // Pre-market warm-up: 08:45 .. 09:19 IST
    if (clock.minuteOfDay >= 8 * 60 + 45 && clock.minuteOfDay < 9 * 60 + 20) {
      const baselineComputedToday =
        this.baseline &&
        getIstClock(Date.parse(this.baseline.computed_at)).dateKey === clock.dateKey;
      if (!baselineComputedToday) {
        try {
          this.refreshBaseline(clock.dateKey);
          telemetry.log(
            'INFO',
            `Screener 1 pre-market 3-day baseline computed for ${Object.keys(this.baseline?.entries ?? {}).length} F&O symbols.`,
          );
        } catch {
          // Ignore transient shard read issues
        }
      }
    }

    if (clock.secondOfDay > 9 * 3600 + 20 * 60 + 25) {
      if (this.liveMatches.size > 0 || this.symbolStates.size > 0) {
        this.lockedDateKey = clock.dateKey;
      }
    }
  }

  private handleSocketMessage(items: Array<Record<string, unknown>>, clock: IstClock): void {
    if (!this.baseline || Object.keys(this.baseline.entries).length === 0) {
      try {
        this.refreshBaseline(clock.dateKey);
      } catch {
        return;
      }
    }

    const inPreOpenCapture = clock.secondOfDay < 9 * 3600 + 15 * 60;
    const inOpeningCandle =
      clock.secondOfDay >= 9 * 3600 + 15 * 60 && clock.secondOfDay < 9 * 3600 + 20 * 60;

    for (const tick of items) {
      const symbol = typeof tick['symbol'] === 'string' ? tick['symbol'] : '';
      if (!symbol || !this.baseline?.entries[symbol]) continue;

      const base = this.baseline.entries[symbol];
      const ltp = Number(tick['ltp'] ?? tick['last_price'] ?? 0);
      const volTradedToday = Number(tick['vol_traded_today'] ?? tick['volume'] ?? 0);
      if (!Number.isFinite(ltp) || ltp <= 0 || !Number.isFinite(volTradedToday)) continue;

      let st = this.symbolStates.get(symbol);
      if (!st) {
        st = {
          preOpenVol: inPreOpenCapture ? volTradedToday : 0,
          open0915: null,
          high0915: null,
          low0915: null,
          ltp,
          volTradedToday,
          openingVol0915: 0,
          triggeredAt: null,
          triggeredEvent: null,
          updatedAt: new Date().toISOString(),
        };
        this.symbolStates.set(symbol, st);
      }

      if (inPreOpenCapture) {
        st.preOpenVol = volTradedToday;
        st.ltp = ltp;
        st.volTradedToday = volTradedToday;
        st.updatedAt = new Date().toISOString();
        continue;
      }

      if (!inOpeningCandle) {
        // Post-09:20: keep LTP updated for follow-through if stock already triggered today
        st.ltp = ltp;
        if (st.triggeredEvent) {
          st.triggeredEvent.ltp = ltp;
          if (st.triggeredEvent.close0915 > 0) {
            st.triggeredEvent.followThroughPct = Number(
              (((ltp - st.triggeredEvent.close0915) / st.triggeredEvent.close0915) * 100).toFixed(2),
            );
          }
        }
        continue;
      }

      const preOpen = st.preOpenVol ?? 0;
      const openingVol = Math.max(0, volTradedToday - preOpen);
      const tickOpen = Number(tick['open_price'] ?? ltp) || ltp;
      if (st.open0915 === null) st.open0915 = tickOpen;
      st.high0915 = st.high0915 === null ? ltp : Math.max(st.high0915, ltp);
      st.low0915 = st.low0915 === null ? ltp : Math.min(st.low0915, ltp);
      st.ltp = ltp;
      st.volTradedToday = volTradedToday;
      st.openingVol0915 = openingVol;
      st.updatedAt = new Date().toISOString();

      if (openingVol > base.max_5m_vol_3d) {
        const isFirstTrigger = !st.triggeredAt;
        if (isFirstTrigger) {
          st.triggeredAt = clock.hhmmss;
        }
        const ev = this.buildLiveBreakoutEvent(clock.dateKey, base, st);
        st.triggeredEvent = ev;
        this.liveMatches.set(symbol, ev);

        if (isFirstTrigger) {
          telemetry.log(
            'SUCCESS',
            `Screener 1 LIVE BREAKOUT: ${symbol} (${ev.breakoutRatio.toFixed(2)}x @ ${ev.triggerTime})`,
            symbol,
          );
          telemetry.broadcastEvent('SCREENER1_BREAKOUT', ev);
        }
      }
    }

    const nowMs = Date.now();
    if (inOpeningCandle && nowMs - this.lastEmitMs >= 1500) {
      this.lastEmitMs = nowMs;
      telemetry.broadcastEvent('SCREENER1_LIVE_TICK', this.getLiveStateSnapshot());
    }
  }

  private buildLiveBreakoutEvent(
    dateKey: string,
    base: Screener1BaselineEntry,
    st: LiveSymbolState,
  ): Screener1BreakoutEvent {
    const open = st.open0915 ?? st.ltp;
    const close = st.ltp;
    const changePct = open > 0 ? ((close - open) / open) * 100 : 0;
    const ratio = base.max_5m_vol_3d > 0 ? st.openingVol0915 / base.max_5m_vol_3d : 0;

    return {
      id: `${dateKey}::${base.symbol}`,
      dateKey,
      dayLabel: formatIstDateLabel(dateKey),
      symbol: base.symbol,
      underlying: base.underlying,
      name: base.name,
      lotSize: base.lot_size,
      triggerTime: st.triggeredAt ?? getIstClock().hhmmss,
      open0915: open,
      high0915: st.high0915 ?? open,
      low0915: st.low0915 ?? open,
      close0915: close,
      candleChangePct: Number(changePct.toFixed(2)),
      bias: close >= open ? 'BULLISH' : 'BEARISH',
      volume0915: st.openingVol0915,
      maxVol3d: base.max_5m_vol_3d,
      maxVol3dDate: base.max_5m_date,
      maxVol3dTime: base.max_5m_time,
      breakoutRatio: Number(ratio.toFixed(2)),
      baselineDates: base.baseline_dates,
      open0920: null,
      close1529: null,
      followThroughPct: null,
      ltp: st.ltp,
      isLive: true,
    };
  }

  public getLiveStateSnapshot(): {
    mode: SessionMode | null;
    dateKey: string;
    dateLabel: string;
    baselineDates: string[];
    isLiveStreaming: boolean;
    socketConnected: boolean;
    liveTickCount: number;
    matches: Screener1BreakoutEvent[];
    approaching: Screener1ApproachingItem[];
  } {
    const clock = getIstClock();
    const hub = liveMarketHub.getStatus();
    const inLiveOpen =
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 15 * 60 &&
      clock.secondOfDay < 9 * 3600 + 20 * 60;
    const hasLockedToday =
      clock.isWeekday &&
      this.lockedDateKey === clock.dateKey &&
      this.liveMatches.size > 0;

    const matches = Array.from(this.liveMatches.values()).sort(
      (a, b) => b.breakoutRatio - a.breakoutRatio,
    );

    const approaching: Screener1ApproachingItem[] = [];
    if (inLiveOpen && this.baseline) {
      for (const [symbol, st] of this.symbolStates.entries()) {
        if (this.liveMatches.has(symbol)) continue;
        const base = this.baseline.entries[symbol];
        if (!base || base.max_5m_vol_3d <= 0) continue;
        const ratio = st.openingVol0915 / base.max_5m_vol_3d;
        if (ratio >= 0.8 && ratio <= 1.0) {
          const open = st.open0915 ?? st.ltp;
          const changePct = open > 0 ? ((st.ltp - open) / open) * 100 : 0;
          approaching.push({
            symbol,
            underlying: base.underlying,
            name: base.name,
            ltp: st.ltp,
            open0915: open,
            candleChangePct: Number(changePct.toFixed(2)),
            currentVol0915: st.openingVol0915,
            maxVol3d: base.max_5m_vol_3d,
            maxVol3dDate: base.max_5m_date,
            maxVol3dTime: base.max_5m_time,
            progressRatio: Number(ratio.toFixed(2)),
            updatedAt: st.updatedAt,
          });
        }
      }
      approaching.sort((a, b) => b.progressRatio - a.progressRatio);
    }

    return {
      mode: inLiveOpen ? 'LIVE_OPEN' : hasLockedToday ? 'POST_OPEN_LOCKED' : null,
      dateKey: clock.dateKey,
      dateLabel: formatIstDateLabel(clock.dateKey),
      baselineDates: this.baseline?.reference_dates ?? [],
      isLiveStreaming: inLiveOpen,
      socketConnected: hub.socketConnected,
      liveTickCount: hub.liveTickCount,
      matches,
      approaching,
    };
  }
}

export const screener1LiveEngine = new Screener1LiveEngine();
