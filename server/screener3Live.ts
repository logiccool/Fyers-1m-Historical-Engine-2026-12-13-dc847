import type { SessionMode } from './screener1Types.ts';
import type {
  DailyOhlcvBar,
  Screener3BreakoutEvent,
  Screener3LiveStatus,
  Screener3RulesConfig,
} from './screener3Types.ts';
import { getScreener3Rules } from './config.ts';
import { telemetry } from './events.ts';
import { liveMarketHub, getIstClock, type IstClock } from './liveMarketHub.ts';
import { formatIstDateLabel } from './screener1Logic.ts';
import { rebuildScreener3DailyMatrix } from './screener3History.ts';
import {
  DEFAULT_SCREENER3_RULES,
  computeLiveWilderRsi,
  computeWilderRsiSeries,
  evaluateScreener3Candidate,
  sanitizeScreener3Rules,
} from './screener3Logic.ts';
import { getCachedUniverse } from './universe.ts';

const CRORE_DIVISOR = 10_000_000;

interface SymbolBaseline {
  symbol: string;
  underlying: string;
  name: string;
  lotSize: number;
  completedBars: DailyOhlcvBar[];
  prevClose: number;
  prevHigh: number;
  volT1: number;
  volT2: number | null;
  rsiLastClose: number | null;
  rsiLastAvgGain: number | null;
  rsiLastAvgLoss: number | null;
  todayFirst15m: {
    close: number;
    volume: number;
    turnoverCr: number;
  } | null;
}

interface LiveScreener3State {
  symbol: string;
  underlying: string;
  name: string;
  lotSize: number;
  preOpenVol: number | null;
  ltp: number;
  atp: number;
  volTradedToday: number;
  turnoverCr: number;
  first15mClose: number;
  first15mVolume: number;
  first15mTurnoverCr: number;
  first15mRsi: number | null;
  first15mLocked: boolean;
  rsiValue: number | null;
  highLookbackLevel: number;
  everTriggered: boolean;
  triggeredAt: string | null;
  triggeredPrice: number | null;
  liveStatus: Screener3LiveStatus;
  event: Screener3BreakoutEvent | null;
  updatedAt: string;
}

class Screener3LiveEngine {
  private initialized = false;
  private activeRules: Screener3RulesConfig = DEFAULT_SCREENER3_RULES;
  private activeDateKey: string | null = null;
  private lockedDateKey: string | null = null;
  private baselines = new Map<string, SymbolBaseline>();
  private symbolStates = new Map<string, LiveScreener3State>();
  private liveMatches = new Map<string, Screener3BreakoutEvent>();
  private lastEmitMs = 0;

  public start(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.activeRules = getScreener3Rules();
    this.refreshBaselines();

    liveMarketHub.registerConsumer({
      id: 'screener3',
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

  public getRules(): Screener3RulesConfig {
    return this.activeRules;
  }

  public setRules(rules: Screener3RulesConfig): void {
    const prevRsiPeriod = this.activeRules.rsi_period;
    this.activeRules = sanitizeScreener3Rules(rules);
    if (prevRsiPeriod !== this.activeRules.rsi_period || this.baselines.size === 0) {
      this.refreshBaselines();
    }
    this.reEvaluateAllStates();
  }

  public refreshBaselines(): void {
    const clock = getIstClock();
    const todayKey = clock.dateKey;
    const universeMap = new Map(getCachedUniverse().entries.map((e) => [e.symbol, e]));

    try {
      const cache = rebuildScreener3DailyMatrix(false);
      this.baselines.clear();

      for (const s of cache.series) {
        const meta = universeMap.get(s.symbol);
        const completedBars = s.bars.filter((b) => b.dateKey < todayKey);
        if (completedBars.length < 2) continue;

        const todayBar = s.bars.find((b) => b.dateKey === todayKey);
        const prevBar = completedBars[completedBars.length - 1];
        const prev2Bar = completedBars[completedBars.length - 2];
        const closes = completedBars.map((b) => b.close);
        const rsiState = computeWilderRsiSeries(closes, this.activeRules.rsi_period);

        this.baselines.set(s.symbol, {
          symbol: s.symbol,
          underlying: meta?.underlying ?? s.underlying,
          name: meta?.name ?? s.name,
          lotSize: meta?.lot_size ?? s.lotSize,
          completedBars,
          prevClose: prevBar.close,
          prevHigh: prevBar.high,
          volT1: prevBar.volume,
          volT2: prev2Bar ? prev2Bar.volume : null,
          rsiLastClose: rsiState.lastClose,
          rsiLastAvgGain: rsiState.lastAvgGain,
          rsiLastAvgLoss: rsiState.lastAvgLoss,
          todayFirst15m:
            todayBar && todayBar.first15mVolume > 0
              ? {
                  close: todayBar.first15mClose,
                  volume: todayBar.first15mVolume,
                  turnoverCr: todayBar.first15mTurnoverCr,
                }
              : null,
        });
      }
    } catch {
      // Cache may not be populated before initial sync
    }
  }

  private getHighLookbackLevel(baseline: SymbolBaseline): number | null {
    const n = this.activeRules.high_lookback_days;
    if (baseline.completedBars.length < n) return null;
    const slice = baseline.completedBars.slice(-n);
    let maxHigh = 0;
    for (const bar of slice) {
      if (bar.high > maxHigh) maxHigh = bar.high;
    }
    return maxHigh > 0 ? Number(maxHigh.toFixed(2)) : null;
  }

  private resetForNewDay(dateKey: string): void {
    this.activeDateKey = dateKey;
    this.lockedDateKey = null;
    this.symbolStates.clear();
    this.liveMatches.clear();
    this.refreshBaselines();
  }

  private handleLifecycleTick(clock: IstClock): void {
    // Refresh pre-market baseline around 08:45 AM IST once per trading morning
    if (
      clock.isWeekday &&
      clock.secondOfDay >= 8 * 3600 + 45 * 60 &&
      clock.secondOfDay <= 9 * 3600 + 14 * 60 &&
      this.baselines.size === 0
    ) {
      this.refreshBaselines();
    }

    if (
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 30 * 60 &&
      this.lockedDateKey !== clock.dateKey
    ) {
      this.lockFirst15mSession(clock.dateKey);
    }
  }

  /**
   * Locks the opening 15-minute candle at 09:30:00 IST. Only stocks whose completed
   * first 15m candle (first15mClose, first15mTurnoverCr, first15mRsi) satisfies all
   * active Screener 3 conditions remain in liveMatches for the rest of the session.
   */
  private lockFirst15mSession(dateKey: string): void {
    this.lockedDateKey = dateKey;
    this.liveMatches.clear();

    for (const [symbol, st] of this.symbolStates.entries()) {
      const baseline = this.baselines.get(symbol);
      if (!baseline) continue;
      const highLookbackLevel = this.getHighLookbackLevel(baseline);
      if (highLookbackLevel === null) continue;

      st.first15mLocked = true;
      st.highLookbackLevel = highLookbackLevel;

      if (st.first15mClose <= 0 && baseline.todayFirst15m) {
        st.first15mClose = baseline.todayFirst15m.close;
        st.first15mVolume = baseline.todayFirst15m.volume;
        st.first15mTurnoverCr = baseline.todayFirst15m.turnoverCr;
      }

      if (st.first15mClose <= 0 || st.first15mVolume <= 0) {
        st.everTriggered = false;
        st.triggeredAt = null;
        st.triggeredPrice = null;
        st.event = null;
        continue;
      }

      st.first15mRsi = computeLiveWilderRsi(
        baseline.rsiLastClose,
        baseline.rsiLastAvgGain,
        baseline.rsiLastAvgLoss,
        this.activeRules.rsi_period,
        st.first15mClose,
      );

      const passesLocked15m = evaluateScreener3Candidate(
        {
          close0: st.first15mClose,
          prevClose: baseline.prevClose,
          prevHigh: baseline.prevHigh,
          highLookbackLevel,
          rsiValue: st.first15mRsi,
          volT1: baseline.volT1,
          volT2: baseline.volT2,
          turnoverCr: st.first15mTurnoverCr,
        },
        this.activeRules,
      );

      if (passesLocked15m) {
        const isNewTrigger = !st.everTriggered;
        st.everTriggered = true;
        if (!st.triggeredAt) {
          st.triggeredAt = '09:30:00 IST';
        }
        st.triggeredPrice = st.first15mClose;

        const holdsNow = evaluateScreener3Candidate(
          {
            close0: st.ltp,
            prevClose: baseline.prevClose,
            prevHigh: baseline.prevHigh,
            highLookbackLevel,
            rsiValue: st.rsiValue,
            volT1: baseline.volT1,
            volT2: baseline.volT2,
            turnoverCr: st.first15mTurnoverCr,
          },
          this.activeRules,
        );
        st.liveStatus = holdsNow ? 'ACTIVE' : 'SLIPPED_BELOW';

        const ev = this.buildLiveBreakoutEvent(dateKey, baseline, st);
        st.event = ev;
        this.liveMatches.set(symbol, ev);

        if (isNewTrigger) {
          telemetry.log(
            'SUCCESS',
            `Screener 3 15M LOCK BREAKOUT: ${symbol} (15m Close ₹${st.first15mClose.toFixed(2)}, +${ev.change1dPct.toFixed(2)}%, 15m ₹${st.first15mTurnoverCr.toFixed(1)} Cr)`,
            symbol,
          );
          telemetry.broadcastEvent('SCREENER3_BREAKOUT', ev);
        }
      } else {
        st.everTriggered = false;
        st.triggeredAt = null;
        st.triggeredPrice = null;
        st.liveStatus = 'ACTIVE';
        st.event = null;
      }
    }

    telemetry.broadcastEvent('SCREENER3_LIVE_TICK', this.getLiveStateSnapshot());
  }

  private handleTickBatch(ticks: Array<Record<string, unknown>>, clock: IstClock): void {
    if (this.baselines.size === 0) {
      this.refreshBaselines();
    }

    const inPreOpenCapture = clock.isWeekday && clock.secondOfDay < 9 * 3600 + 15 * 60;
    const inOpening15m =
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 15 * 60 &&
      clock.secondOfDay < 9 * 3600 + 30 * 60;
    const inPost15mTracking =
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 30 * 60 &&
      clock.secondOfDay <= 15 * 3600 + 30 * 60;

    if (!inPreOpenCapture && !inOpening15m && !inPost15mTracking) return;

    if (inPost15mTracking && this.lockedDateKey !== clock.dateKey) {
      this.lockFirst15mSession(clock.dateKey);
    }

    for (const tick of ticks) {
      const symbol = typeof tick['symbol'] === 'string' ? tick['symbol'] : '';
      if (!symbol) continue;
      const baseline = this.baselines.get(symbol);
      if (!baseline) continue;

      const highLookbackLevel = this.getHighLookbackLevel(baseline);
      if (highLookbackLevel === null) continue;

      const ltp = Number(tick['ltp'] ?? tick['last_price'] ?? 0);
      const atp = Number(
        tick['avg_trade_price'] ?? tick['atp'] ?? tick['ATP'] ?? tick['vwap'] ?? 0,
      );
      const volTradedToday = Number(tick['vol_traded_today'] ?? tick['volume'] ?? 0);
      if (!Number.isFinite(ltp) || ltp <= 0 || !Number.isFinite(volTradedToday)) continue;

      const effectivePrice = Number.isFinite(atp) && atp > 0 ? atp : ltp;
      const turnoverCr = Number(((effectivePrice * volTradedToday) / CRORE_DIVISOR).toFixed(2));
      const rsiValue = computeLiveWilderRsi(
        baseline.rsiLastClose,
        baseline.rsiLastAvgGain,
        baseline.rsiLastAvgLoss,
        this.activeRules.rsi_period,
        ltp,
      );

      let st = this.symbolStates.get(symbol);
      if (!st) {
        const init15mClose = baseline.todayFirst15m?.close ?? 0;
        st = {
          symbol: baseline.symbol,
          underlying: baseline.underlying,
          name: baseline.name,
          lotSize: baseline.lotSize,
          preOpenVol: inPreOpenCapture ? volTradedToday : 0,
          ltp,
          atp: Number.isFinite(atp) ? atp : 0,
          volTradedToday,
          turnoverCr,
          first15mClose: init15mClose,
          first15mVolume: baseline.todayFirst15m?.volume ?? 0,
          first15mTurnoverCr: baseline.todayFirst15m?.turnoverCr ?? 0,
          first15mRsi:
            init15mClose > 0
              ? computeLiveWilderRsi(
                  baseline.rsiLastClose,
                  baseline.rsiLastAvgGain,
                  baseline.rsiLastAvgLoss,
                  this.activeRules.rsi_period,
                  init15mClose,
                )
              : null,
          first15mLocked: !inOpening15m && !inPreOpenCapture,
          rsiValue,
          highLookbackLevel,
          everTriggered: false,
          triggeredAt: null,
          triggeredPrice: null,
          liveStatus: 'ACTIVE',
          event: null,
          updatedAt: new Date().toISOString(),
        };
        this.symbolStates.set(symbol, st);
      } else {
        st.ltp = ltp;
        if (Number.isFinite(atp) && atp > 0) st.atp = atp;
        st.volTradedToday = volTradedToday;
        st.turnoverCr = turnoverCr;
        st.rsiValue = rsiValue;
        st.highLookbackLevel = highLookbackLevel;
        st.updatedAt = new Date().toISOString();
      }

      if (inPreOpenCapture) {
        st.preOpenVol = volTradedToday;
        continue;
      }

      if (inOpening15m) {
        const openingVol = Math.max(0, volTradedToday - (st.preOpenVol ?? 0));
        st.first15mClose = ltp;
        st.first15mVolume = openingVol;
        st.first15mTurnoverCr = Number(((ltp * openingVol) / CRORE_DIVISOR).toFixed(2));
        st.first15mRsi = rsiValue;
        st.first15mLocked = false;

        const passesNow = evaluateScreener3Candidate(
          {
            close0: ltp,
            prevClose: baseline.prevClose,
            prevHigh: baseline.prevHigh,
            highLookbackLevel,
            rsiValue,
            volT1: baseline.volT1,
            volT2: baseline.volT2,
            turnoverCr: st.first15mTurnoverCr,
          },
          this.activeRules,
        );

        if (passesNow) {
          const isFirstTrigger = !st.everTriggered;
          if (isFirstTrigger) {
            st.everTriggered = true;
            st.triggeredAt = clock.hhmmss;
            st.triggeredPrice = ltp;
          }
          st.liveStatus = 'ACTIVE';
          const ev = this.buildLiveBreakoutEvent(clock.dateKey, baseline, st);
          st.event = ev;
          this.liveMatches.set(symbol, ev);

          if (isFirstTrigger) {
            telemetry.log(
              'SUCCESS',
              `Screener 3 LIVE 15M BREAKOUT: ${symbol} (LTP ₹${ltp.toFixed(2)}, +${ev.change1dPct.toFixed(2)}%, 15m ₹${st.first15mTurnoverCr.toFixed(1)} Cr)`,
              symbol,
            );
            telemetry.broadcastEvent('SCREENER3_BREAKOUT', ev);
          }
        } else if (st.everTriggered) {
          st.liveStatus = 'SLIPPED_BELOW';
          const ev = this.buildLiveBreakoutEvent(clock.dateKey, baseline, st);
          st.event = ev;
          this.liveMatches.set(symbol, ev);
        }
        continue;
      }

      // Post-09:30 IST: never trigger new stocks; only track LTP & ACTIVE vs SLIPPED_BELOW on locked 15m matches
      st.first15mLocked = true;
      if (!this.liveMatches.has(symbol)) continue;

      const holdsNow = evaluateScreener3Candidate(
        {
          close0: ltp,
          prevClose: baseline.prevClose,
          prevHigh: baseline.prevHigh,
          highLookbackLevel,
          rsiValue,
          volT1: baseline.volT1,
          volT2: baseline.volT2,
          turnoverCr: st.first15mTurnoverCr,
        },
        this.activeRules,
      );
      st.liveStatus = holdsNow ? 'ACTIVE' : 'SLIPPED_BELOW';
      const ev = this.buildLiveBreakoutEvent(clock.dateKey, baseline, st);
      st.event = ev;
      this.liveMatches.set(symbol, ev);
    }

    const nowMs = Date.now();
    if ((inOpening15m || (inPost15mTracking && this.liveMatches.size > 0)) && nowMs - this.lastEmitMs >= 1000) {
      this.lastEmitMs = nowMs;
      telemetry.broadcastEvent('SCREENER3_LIVE_TICK', this.getLiveStateSnapshot());
    }
  }

  private reEvaluateAllStates(): void {
    const clock = getIstClock();
    const dateKey = this.activeDateKey ?? clock.dateKey;
    const inOpening15m =
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 15 * 60 &&
      clock.secondOfDay < 9 * 3600 + 30 * 60;
    const inSession =
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 15 * 60 &&
      clock.secondOfDay <= 15 * 3600 + 30 * 60;

    this.liveMatches.clear();

    for (const [symbol, st] of this.symbolStates.entries()) {
      const baseline = this.baselines.get(symbol);
      if (!baseline) continue;
      const highLookbackLevel = this.getHighLookbackLevel(baseline);
      if (highLookbackLevel === null) continue;

      st.highLookbackLevel = highLookbackLevel;
      st.rsiValue = computeLiveWilderRsi(
        baseline.rsiLastClose,
        baseline.rsiLastAvgGain,
        baseline.rsiLastAvgLoss,
        this.activeRules.rsi_period,
        st.ltp,
      );

      const evalPrice = inOpening15m ? st.ltp : st.first15mClose;
      if (evalPrice <= 0 || (!inOpening15m && st.first15mVolume <= 0)) {
        st.everTriggered = false;
        st.triggeredAt = null;
        st.triggeredPrice = null;
        st.liveStatus = 'ACTIVE';
        st.event = null;
        continue;
      }

      const evalRsi = computeLiveWilderRsi(
        baseline.rsiLastClose,
        baseline.rsiLastAvgGain,
        baseline.rsiLastAvgLoss,
        this.activeRules.rsi_period,
        evalPrice,
      );
      st.first15mRsi = evalRsi;

      const passes = evaluateScreener3Candidate(
        {
          close0: evalPrice,
          prevClose: baseline.prevClose,
          prevHigh: baseline.prevHigh,
          highLookbackLevel,
          rsiValue: evalRsi,
          volT1: baseline.volT1,
          volT2: baseline.volT2,
          turnoverCr: st.first15mTurnoverCr,
        },
        this.activeRules,
      );

      if (passes) {
        const isNewTrigger = !st.everTriggered;
        if (!st.triggeredAt) {
          st.triggeredAt = inOpening15m ? clock.hhmmss : '09:30:00 IST';
        }
        if (st.triggeredPrice === null) {
          st.triggeredPrice = evalPrice;
        }
        st.everTriggered = true;

        const holdsNow = inOpening15m
          ? true
          : evaluateScreener3Candidate(
              {
                close0: st.ltp,
                prevClose: baseline.prevClose,
                prevHigh: baseline.prevHigh,
                highLookbackLevel,
                rsiValue: st.rsiValue,
                volT1: baseline.volT1,
                volT2: baseline.volT2,
                turnoverCr: st.first15mTurnoverCr,
              },
              this.activeRules,
            );
        st.liveStatus = holdsNow ? 'ACTIVE' : 'SLIPPED_BELOW';
        const ev = this.buildLiveBreakoutEvent(dateKey, baseline, st);
        st.event = ev;
        this.liveMatches.set(symbol, ev);

        if (isNewTrigger && inOpening15m) {
          telemetry.broadcastEvent('SCREENER3_BREAKOUT', ev);
        }
      } else {
        st.everTriggered = false;
        st.triggeredAt = null;
        st.triggeredPrice = null;
        st.liveStatus = 'ACTIVE';
        st.event = null;
      }
    }

    if (inSession) {
      telemetry.broadcastEvent('SCREENER3_LIVE_TICK', this.getLiveStateSnapshot());
    }
  }

  private buildLiveBreakoutEvent(
    dateKey: string,
    baseline: SymbolBaseline,
    st: LiveScreener3State,
  ): Screener3BreakoutEvent {
    const entry15mClose = st.first15mClose > 0 ? st.first15mClose : st.ltp;
    const change1dPct =
      baseline.prevClose > 0
        ? Number((((entry15mClose - baseline.prevClose) / baseline.prevClose) * 100).toFixed(2))
        : 0;
    const pctAbove =
      st.highLookbackLevel > 0
        ? Number((((entry15mClose - st.highLookbackLevel) / st.highLookbackLevel) * 100).toFixed(2))
        : 0;
    const volumeRatio =
      baseline.volT1 > 0 ? Number((st.volTradedToday / baseline.volT1).toFixed(2)) : null;

    return {
      id: `${dateKey}::${st.symbol}`,
      dateKey,
      dayLabel: formatIstDateLabel(dateKey),
      symbol: st.symbol,
      underlying: st.underlying,
      name: st.name,
      lotSize: st.lotSize,
      triggerTime: st.triggeredAt ?? getIstClock().hhmmss,
      triggerPrice: st.triggeredPrice ?? entry15mClose,
      first15mClose: entry15mClose,
      close: st.ltp,
      prevClose: baseline.prevClose,
      change1dPct,
      highLookbackLevel: st.highLookbackLevel,
      pctAboveHighLookback: pctAbove,
      rsiValue: st.first15mRsi ?? st.rsiValue,
      volume: st.volTradedToday,
      prevVolume: baseline.volT1,
      volumeRatio,
      turnoverCr: st.turnoverCr,
      first15mTurnoverCr: st.first15mTurnoverCr,
      first15mVolume: st.first15mVolume,
      t1ReturnPct: null,
      t5ReturnPct: null,
      ltp: st.ltp,
      isLive: true,
      liveStatus: st.liveStatus,
    };
  }

  public getLiveStateSnapshot(): {
    mode: SessionMode | null;
    dateKey: string;
    dateLabel: string;
    rules: Screener3RulesConfig;
    isLiveStreaming: boolean;
    socketConnected: boolean;
    liveTickCount: number;
    matches: Screener3BreakoutEvent[];
  } {
    const clock = getIstClock();
    const hub = liveMarketHub.getStatus();
    const inLive15m =
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 15 * 60 &&
      clock.secondOfDay < 9 * 3600 + 30 * 60;
    const hasLockedToday =
      clock.isWeekday &&
      (this.lockedDateKey === clock.dateKey || clock.secondOfDay >= 9 * 3600 + 30 * 60) &&
      this.liveMatches.size > 0;

    const matches = Array.from(this.liveMatches.values()).sort((a, b) => {
      if (a.liveStatus !== b.liveStatus) {
        return a.liveStatus === 'ACTIVE' ? -1 : 1;
      }
      return b.change1dPct - a.change1dPct;
    });

    return {
      mode: inLive15m ? 'LIVE_OPEN' : hasLockedToday ? 'POST_OPEN_LOCKED' : null,
      dateKey: clock.dateKey,
      dateLabel: formatIstDateLabel(clock.dateKey),
      rules: this.activeRules,
      isLiveStreaming: inLive15m,
      socketConnected: hub.socketConnected,
      liveTickCount: hub.liveTickCount,
      matches,
    };
  }
}

export const screener3LiveEngine = new Screener3LiveEngine();
