import type {
  Screener2ApproachingItem,
  Screener2BreakoutEvent,
} from './screener2Types.ts';
import type { SessionMode } from './screener1Types.ts';
import { getScreener2ThresholdCr } from './config.ts';
import { telemetry } from './events.ts';
import { liveMarketHub, getIstClock, type IstClock } from './liveMarketHub.ts';
import { formatIstDateLabel } from './screener1Logic.ts';
import { computeLiveOpeningTurnoverCr } from './screener2Logic.ts';
import { getCachedUniverse } from './universe.ts';

interface LiveScreener2State {
  symbol: string;
  underlying: string;
  name: string;
  lotSize: number;
  preOpenVol: number | null;
  open0915: number | null;
  ltp: number;
  atp: number;
  volTradedToday: number;
  openingVol15m: number;
  turnoverCr: number;
  triggeredAt: string | null;
  triggeredEvent: Screener2BreakoutEvent | null;
  updatedAt: string;
}

class Screener2LiveEngine {
  private initialized = false;
  private activeThresholdCr = 20.0;
  private activeDateKey: string | null = null;
  private lockedDateKey: string | null = null;
  private symbolStates = new Map<string, LiveScreener2State>();
  private liveMatches = new Map<string, Screener2BreakoutEvent>();
  private universeBySymbol = new Map<
    string,
    { symbol: string; underlying: string; name: string; lot_size: number }
  >();
  private lastEmitMs = 0;

  public start(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.activeThresholdCr = getScreener2ThresholdCr();
    this.refreshUniverseMap();

    liveMarketHub.registerConsumer({
      id: 'screener2',
      onNewTradingDay: (dateKey) => {
        this.resetForNewDay(dateKey);
      },
      onLifecycleTick: (clock) => {
        this.handleLifecycleTick(clock);
      },
      onTickBatch: (ticks, clock) => {
        this.handleTickBatch(ticks, clock);
      },
    });
    liveMarketHub.startScheduler();
  }

  public getThresholdCr(): number {
    return this.activeThresholdCr;
  }

  /**
   * Dynamically updates the live ₹ Crore threshold in memory and immediately re-evaluates
   * all tracked symbol states so lowering/raising threshold during market open updates live results instantaneously.
   */
  public setThresholdCr(minTurnoverCr: number): void {
    const clamped = Math.max(0.1, Math.min(10000, Number(minTurnoverCr) || 20.0));
    this.activeThresholdCr = Number(clamped.toFixed(2));
    this.reEvaluateAllStates();
  }

  private refreshUniverseMap(): void {
    this.universeBySymbol.clear();
    for (const entry of getCachedUniverse().entries) {
      this.universeBySymbol.set(entry.symbol, entry);
    }
  }

  private resetForNewDay(dateKey: string): void {
    this.activeDateKey = dateKey;
    this.lockedDateKey = null;
    this.symbolStates.clear();
    this.liveMatches.clear();
    this.refreshUniverseMap();
  }

  private handleLifecycleTick(clock: IstClock): void {
    if (clock.secondOfDay >= 9 * 3600 + 30 * 60) {
      if (this.liveMatches.size > 0 || this.symbolStates.size > 0) {
        this.lockedDateKey = clock.dateKey;
      }
    }
  }

  private handleTickBatch(ticks: Array<Record<string, unknown>>, clock: IstClock): void {
    if (this.universeBySymbol.size === 0) {
      this.refreshUniverseMap();
    }
    const inPreOpenCapture = clock.secondOfDay < 9 * 3600 + 15 * 60;
    const inOpening15m =
      clock.secondOfDay >= 9 * 3600 + 15 * 60 && clock.secondOfDay < 9 * 3600 + 30 * 60;

    for (const tick of ticks) {
      const symbol = typeof tick['symbol'] === 'string' ? tick['symbol'] : '';
      if (!symbol) continue;
      const meta = this.universeBySymbol.get(symbol);
      if (!meta) continue;

      const ltp = Number(tick['ltp'] ?? tick['last_price'] ?? 0);
      const atp = Number(
        tick['avg_trade_price'] ?? tick['atp'] ?? tick['ATP'] ?? tick['vwap'] ?? 0,
      );
      const volTradedToday = Number(tick['vol_traded_today'] ?? tick['volume'] ?? 0);
      if (!Number.isFinite(ltp) || ltp <= 0 || !Number.isFinite(volTradedToday)) continue;

      let st = this.symbolStates.get(symbol);
      if (!st) {
        st = {
          symbol: meta.symbol,
          underlying: meta.underlying,
          name: meta.name,
          lotSize: meta.lot_size,
          preOpenVol: inPreOpenCapture ? volTradedToday : 0,
          open0915: null,
          ltp,
          atp: Number.isFinite(atp) ? atp : 0,
          volTradedToday,
          openingVol15m: 0,
          turnoverCr: 0,
          triggeredAt: null,
          triggeredEvent: null,
          updatedAt: new Date().toISOString(),
        };
        this.symbolStates.set(symbol, st);
      }

      if (inPreOpenCapture) {
        st.preOpenVol = volTradedToday;
        st.ltp = ltp;
        st.atp = Number.isFinite(atp) ? atp : st.atp;
        st.volTradedToday = volTradedToday;
        st.updatedAt = new Date().toISOString();
        continue;
      }

      if (!inOpening15m) {
        // Post-09:30: keep LTP updated for follow-through on matched stocks
        st.ltp = ltp;
        if (st.triggeredEvent) {
          st.triggeredEvent.ltp = ltp;
          if (st.triggeredEvent.close0929 > 0) {
            st.triggeredEvent.followThroughPct = Number(
              (((ltp - st.triggeredEvent.close0929) / st.triggeredEvent.close0929) * 100).toFixed(2),
            );
          }
        }
        continue;
      }

      const preOpen = st.preOpenVol ?? 0;
      const openingVol = Math.max(0, volTradedToday - preOpen);
      const tickOpen = Number(tick['open_price'] ?? ltp) || ltp;
      if (st.open0915 === null) st.open0915 = tickOpen;
      st.ltp = ltp;
      if (Number.isFinite(atp) && atp > 0) st.atp = atp;
      st.volTradedToday = volTradedToday;
      st.openingVol15m = openingVol;
      st.turnoverCr = computeLiveOpeningTurnoverCr(st.atp, st.ltp, openingVol);
      st.updatedAt = new Date().toISOString();

      if (st.turnoverCr >= this.activeThresholdCr) {
        const isFirstTrigger = !st.triggeredAt;
        if (isFirstTrigger) {
          st.triggeredAt = clock.hhmmss;
        }
        const ev = this.buildLiveBreakoutEvent(clock.dateKey, st);
        st.triggeredEvent = ev;
        this.liveMatches.set(symbol, ev);

        if (isFirstTrigger) {
          telemetry.log(
            'SUCCESS',
            `Screener 2 LIVE BREAKOUT: ${symbol} (₹${ev.turnoverCr.toFixed(2)} Cr @ ${ev.triggerTime})`,
            symbol,
          );
          telemetry.broadcastEvent('SCREENER2_BREAKOUT', ev);
        }
      }
    }

    const nowMs = Date.now();
    if (inOpening15m && nowMs - this.lastEmitMs >= 1000) {
      this.lastEmitMs = nowMs;
      telemetry.broadcastEvent('SCREENER2_LIVE_TICK', this.getLiveStateSnapshot());
    }
  }

  private reEvaluateAllStates(): void {
    const clock = getIstClock();
    const dateKey = this.activeDateKey ?? clock.dateKey;
    const inLive15m =
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 15 * 60 &&
      clock.secondOfDay < 9 * 3600 + 30 * 60;

    this.liveMatches.clear();

    for (const [symbol, st] of this.symbolStates.entries()) {
      if (st.turnoverCr >= this.activeThresholdCr) {
        const isNewTrigger = !st.triggeredAt;
        if (isNewTrigger) {
          st.triggeredAt = inLive15m ? clock.hhmmss : '09:30:00 IST';
        }
        const ev = this.buildLiveBreakoutEvent(dateKey, st);
        st.triggeredEvent = ev;
        this.liveMatches.set(symbol, ev);

        if (isNewTrigger && inLive15m) {
          telemetry.broadcastEvent('SCREENER2_BREAKOUT', ev);
        }
      }
    }

    if (inLive15m) {
      telemetry.broadcastEvent('SCREENER2_LIVE_TICK', this.getLiveStateSnapshot());
    }
  }

  private buildLiveBreakoutEvent(dateKey: string, st: LiveScreener2State): Screener2BreakoutEvent {
    const open = st.open0915 ?? st.ltp;
    const close = st.ltp;
    const changePct = open > 0 ? ((close - open) / open) * 100 : 0;
    const ratio = this.activeThresholdCr > 0 ? st.turnoverCr / this.activeThresholdCr : 0;

    return {
      id: `${dateKey}::${st.symbol}`,
      dateKey,
      dayLabel: formatIstDateLabel(dateKey),
      symbol: st.symbol,
      underlying: st.underlying,
      name: st.name,
      lotSize: st.lotSize,
      triggerTime: st.triggeredAt ?? getIstClock().hhmmss,
      open0915: open,
      close0929: close,
      candleChangePct: Number(changePct.toFixed(2)),
      bias: close >= open ? 'BULLISH' : 'BEARISH',
      volume15m: st.openingVol15m,
      turnoverCr: st.turnoverCr,
      thresholdRatio: Number(ratio.toFixed(2)),
      followThroughPct: null,
      ltp: st.ltp,
      isLive: true,
    };
  }

  public getLiveStateSnapshot(): {
    mode: SessionMode | null;
    dateKey: string;
    dateLabel: string;
    activeThresholdCr: number;
    isLiveStreaming: boolean;
    socketConnected: boolean;
    liveTickCount: number;
    matches: Screener2BreakoutEvent[];
    approaching: Screener2ApproachingItem[];
  } {
    const clock = getIstClock();
    const hub = liveMarketHub.getStatus();
    const inLive15m =
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 15 * 60 &&
      clock.secondOfDay < 9 * 3600 + 30 * 60;
    const hasLockedToday =
      clock.isWeekday &&
      this.lockedDateKey === clock.dateKey &&
      this.liveMatches.size > 0;

    const matches = Array.from(this.liveMatches.values()).sort(
      (a, b) => b.turnoverCr - a.turnoverCr,
    );

    const approaching: Screener2ApproachingItem[] = [];
    if (inLive15m) {
      for (const [symbol, st] of this.symbolStates.entries()) {
        if (this.liveMatches.has(symbol)) continue;
        if (this.activeThresholdCr <= 0) continue;
        const ratio = st.turnoverCr / this.activeThresholdCr;
        if (ratio >= 0.8 && ratio < 1.0) {
          const open = st.open0915 ?? st.ltp;
          const changePct = open > 0 ? ((st.ltp - open) / open) * 100 : 0;
          approaching.push({
            symbol,
            underlying: st.underlying,
            name: st.name,
            ltp: st.ltp,
            open0915: open,
            candleChangePct: Number(changePct.toFixed(2)),
            currentVol15m: st.openingVol15m,
            currentTurnoverCr: st.turnoverCr,
            thresholdCr: this.activeThresholdCr,
            progressRatio: Number(ratio.toFixed(2)),
            updatedAt: st.updatedAt,
          });
        }
      }
      approaching.sort((a, b) => b.progressRatio - a.progressRatio);
    }

    return {
      mode: inLive15m ? 'LIVE_OPEN' : hasLockedToday ? 'POST_OPEN_LOCKED' : null,
      dateKey: clock.dateKey,
      dateLabel: formatIstDateLabel(clock.dateKey),
      activeThresholdCr: this.activeThresholdCr,
      isLiveStreaming: inLive15m,
      socketConnected: hub.socketConnected,
      liveTickCount: hub.liveTickCount,
      matches,
      approaching,
    };
  }
}

export const screener2LiveEngine = new Screener2LiveEngine();
