import type {
  EodHotlistPayload,
  InstitutionalTradePlan,
  MorningNewsPayload,
  SuperScreenConfig,
  SuperScreenDashboardPayload,
  SuperScreenOiBudgetStatus,
} from './superScreenTypes.ts';
import { getAuthState } from './auth.ts';
import { getEnvConfig, getSuperScreenConfig, updateSuperScreenConfig } from './config.ts';
import { loadCachedHotlist, runEodInstitutionalScan } from './eodInstitutional.ts';
import { telemetry } from './events.ts';
import { futuresMapper } from './futuresMapper.ts';
import {
  computeIntradayStructure,
  trackerToIntradayStructure,
  updateLiveIntradayTracker,
  type LiveIntradayTracker,
} from './intradayMetrics.ts';
import { getIstClock, liveMarketHub, type IstClock } from './liveMarketHub.ts';
import { marketContextEngine } from './marketContext.ts';
import { loadCachedMorningNews, refreshMorningNews } from './newsScraper.ts';
import { epochToIstParts } from './pureLogic.ts';
import { rateLimiter } from './rateLimiter.ts';
import { screener1LiveEngine } from './screener1Live.ts';
import { screener2LiveEngine } from './screener2Live.ts';
import { screener3LiveEngine } from './screener3Live.ts';
import { listMonthlyShardFiles, readMonthlyShard } from './storage.ts';
import {
  DEFAULT_SUPERSCREEN_CONFIG,
  evaluateInstitutionalSetup,
} from './superScreenLogic.ts';
import { getCachedUniverse } from './universe.ts';

const FYERS_DEPTH_URL = 'https://api-t1.fyers.in/data/depth';
const OI_MAX_CANDIDATES = 10;
const OI_POLL_INTERVAL_MS = 240_000; // 4 minutes
const OI_DAILY_HARD_CAP_STANDARD = 4400;
const OI_DAILY_HARD_CAP_PRIME = 90000;

interface FuturesOiSnapshot {
  oi: number;
  pdoi: number;
  updatedAtMs: number;
}

class SuperScreenEngine {
  private initialized = false;
  private config: SuperScreenConfig = DEFAULT_SUPERSCREEN_CONFIG;
  private hotlist: EodHotlistPayload = loadCachedHotlist();
  private morningNews: MorningNewsPayload = loadCachedMorningNews();
  private activeDateKey: string | null = null;
  private trackers = new Map<string, LiveIntradayTracker>();
  private futuresOi = new Map<string, FuturesOiSnapshot>();
  private activeTrades: InstitutionalTradePlan[] = [];

  private lastOiPollMs = 0;
  private lastOiPollIso: string | null = null;
  private oiPollInFlight = false;
  private oiCooldownUntilMs = 0;
  private oiPausedReason: string | null = null;

  private lastNewsWindowKey = '';
  private lastEodRunDateKey = '';
  private lastSignalSignature = '';
  private lastRecalcMs = 0;

  public start(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.config = getSuperScreenConfig();
    this.hotlist = loadCachedHotlist();
    this.morningNews = loadCachedMorningNews();
    futuresMapper.reload();
    this.hydrateLateStartFromShards();

    liveMarketHub.registerConsumer({
      id: 'super_screen',
      onNewTradingDay: (dateKey) => {
        this.onNewTradingDay(dateKey);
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

  private onNewTradingDay(dateKey: string): void {
    this.activeDateKey = dateKey;
    this.trackers.clear();
    this.futuresOi.clear();
    this.activeTrades = [];
    this.lastOiPollMs = 0;
    this.oiPausedReason = null;
    this.lastSignalSignature = '';
  }

  private handleLifecycleTick(clock: IstClock): void {
    if (!clock.isWeekday) return;
    if (this.activeDateKey !== clock.dateKey) {
      this.onNewTradingDay(clock.dateKey);
    }

    // Scheduled Morning News scans at 08:45 IST and 09:05 IST
    if (clock.minuteOfDay === 8 * 60 + 45 || clock.minuteOfDay === 9 * 60 + 5) {
      const key = `${clock.dateKey}-${clock.minuteOfDay}`;
      if (this.lastNewsWindowKey !== key) {
        this.lastNewsWindowKey = key;
        void this.triggerNewsRefresh();
      }
    }

    // Scheduled Stage 1 EOD Hotlist scan at 19:00 IST
    if (clock.minuteOfDay >= 19 * 60 && clock.minuteOfDay < 19 * 60 + 5) {
      if (this.lastEodRunDateKey !== clock.dateKey) {
        this.lastEodRunDateKey = clock.dateKey;
        void this.triggerEodScan();
      }
    }

    // Budget-safe Futures OI polling: 09:30:31 .. 15:15:00 IST every 4 min for Top 10 candidates
    const inOiWindow =
      clock.secondOfDay > 9 * 3600 + 30 * 60 + 30 &&
      clock.secondOfDay <= 15 * 3600 + 15 * 60;
    if (inOiWindow && !this.oiPollInFlight && Date.now() - this.lastOiPollMs >= OI_POLL_INTERVAL_MS) {
      void this.pollCandidateFuturesOi();
    }
  }

  private handleTickBatch(ticks: Array<Record<string, unknown>>, clock: IstClock): void {
    if (!clock.isWeekday) return;
    if (clock.secondOfDay < 9 * 3600 + 15 * 60 || clock.secondOfDay > 15 * 3600 + 15 * 60) {
      return;
    }

    let updated = false;
    for (const tick of ticks) {
      const rawSymbol = typeof tick['symbol'] === 'string' ? tick['symbol'] : '';
      if (!rawSymbol || rawSymbol.endsWith('-INDEX')) continue;
      if (!rawSymbol.startsWith('NSE:') || !rawSymbol.endsWith('-EQ')) continue;

      const ltp = Number(tick['ltp'] ?? tick['lp'] ?? tick['last_price'] ?? 0);
      const openPrice = Number(tick['open_price'] ?? tick['openingPrice'] ?? 0);
      const atp = Number(tick['avg_trade_price'] ?? tick['atp'] ?? tick['ATP'] ?? 0);
      const dayHigh = Number(tick['high_price'] ?? 0);
      const dayLow = Number(tick['low_price'] ?? 0);

      const next = updateLiveIntradayTracker(this.trackers.get(rawSymbol), {
        symbol: rawSymbol,
        dateKey: clock.dateKey,
        secondOfDayIst: clock.secondOfDay,
        ltp,
        openPrice,
        atp,
        dayHigh,
        dayLow,
      });
      if (next) {
        this.trackers.set(rawSymbol, next);
        updated = true;
      }
    }

    if (updated && Date.now() - this.lastRecalcMs >= 2000) {
      this.recalculate();
    }
  }

  private getCandidateUnderlyingsForOi(): string[] {
    const scores = new Map<string, number>();
    const addScore = (und: string, pts: number) => {
      const clean = und.trim().toUpperCase();
      if (!clean) return;
      scores.set(clean, (scores.get(clean) ?? 0) + pts);
    };

    for (const pick of this.hotlist.picks) {
      addScore(pick.underlying, 100 + pick.eod_score);
    }
    for (const und of Object.keys(this.morningNews.stocks_in_news)) {
      addScore(und, 60);
    }
    for (const m of screener1LiveEngine.getLiveStateSnapshot().matches) {
      addScore(m.underlying, 45);
    }
    for (const m of screener2LiveEngine.getLiveStateSnapshot().matches) {
      addScore(m.underlying, 45);
    }
    for (const m of screener3LiveEngine.getLiveStateSnapshot().matches) {
      addScore(m.underlying, 45);
    }

    // Boost stocks with live momentum alignment in trackers
    for (const [sym, tr] of this.trackers.entries()) {
      const und = sym.replace(/^NSE:/, '').replace(/-EQ$/, '');
      if (!scores.has(und) || tr.sessionOpen <= 0) continue;
      const chg = Math.abs(((tr.ltp - tr.sessionOpen) / tr.sessionOpen) * 100);
      addScore(und, chg * 5);
    }

    return Array.from(scores.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, OI_MAX_CANDIDATES)
      .map(([und]) => und);
  }

  private async pollCandidateFuturesOi(): Promise<void> {
    if (this.oiPollInFlight) return;
    if (Date.now() < this.oiCooldownUntilMs) return;
    const auth = getAuthState();
    const { appId, planTier } = getEnvConfig();
    if (!appId || !auth.token || auth.status === 'DISCONNECTED' || auth.status === 'EXPIRED') {
      return;
    }

    const hardCap = planTier === 'PRIME' ? OI_DAILY_HARD_CAP_PRIME : OI_DAILY_HARD_CAP_STANDARD;
    const snap = rateLimiter.getSnapshot();
    if (snap.backoff_until_epoch !== null || snap.requests_last_min >= 20) {
      // Defer OI polling whenever a sync or rate-limit cooldown is active
      this.lastOiPollMs = Date.now();
      return;
    }
    if (snap.daily_requests_used >= hardCap) {
      this.oiPausedReason = `OI polling paused at ${snap.daily_requests_used}/${hardCap} safety cap (reserving quota for Heat Map & sync)`;
      this.lastOiPollMs = Date.now();
      return;
    }

    const candidates = this.getCandidateUnderlyingsForOi();
    if (candidates.length === 0) {
      this.lastOiPollMs = Date.now();
      return;
    }

    this.oiPollInFlight = true;
    this.oiPausedReason = null;
    this.lastOiPollMs = Date.now();

    try {
      for (const und of candidates) {
        if (rateLimiter.getSnapshot().daily_requests_used >= hardCap) {
          this.oiPausedReason = `OI polling stopped at ${hardCap} daily safety cap`;
          break;
        }
        const futInfo = futuresMapper.getFutInfo(und);
        if (!futInfo) continue;

        const acquired = await rateLimiter.acquireSlot(() => false, undefined, 'normal');
        if (!acquired) break;

        try {
          const url = new URL(FYERS_DEPTH_URL);
          url.searchParams.set('symbol', futInfo.futSymbol);
          url.searchParams.set('ohlcv_flag', '1');
          const resp = await fetch(url.toString(), {
            method: 'GET',
            headers: {
              Authorization: `${appId}:${auth.token}`,
            },
            signal: AbortSignal.timeout(10_000),
          });
          if (resp.status === 429) {
            rateLimiter.triggerBackoff(60, 'Fyers Depth OI HTTP 429');
            this.oiCooldownUntilMs = Date.now() + 10 * 60 * 1000;
            this.oiPausedReason = 'Paused 10m due to HTTP 429';
            break;
          }
          if (!resp.ok) continue;

          const body = (await resp.json()) as {
            s?: string;
            d?: Record<string, { oi?: number; pdoi?: number; oiflag?: boolean }>;
          };
          const entry = body.d?.[futInfo.futSymbol];
          if (entry && typeof entry.oi === 'number' && typeof entry.pdoi === 'number') {
            this.futuresOi.set(und, {
              oi: entry.oi,
              pdoi: entry.pdoi,
              updatedAtMs: Date.now(),
            });
          }
          // Gentle pacing between /data/depth calls (~2 req/sec max)
          await new Promise((r) => setTimeout(r, 450));
        } catch {
          // Continue remaining candidates cleanly
        }
      }

      this.lastOiPollIso = new Date().toISOString();
      this.recalculate();
    } finally {
      this.oiPollInFlight = false;
    }
  }

  public hydrateLateStartFromShards(): void {
    const clock = getIstClock();
    if (!clock.isWeekday || clock.secondOfDay < 9 * 3600 + 30 * 60) return;

    const todayKey = clock.dateKey;
    const monthKey = todayKey.slice(0, 7);
    const { entries } = getCachedUniverse();
    let hydrated = 0;

    for (const entry of entries) {
      const existing = this.trackers.get(entry.symbol);
      if (existing && existing.dateKey === todayKey && existing.orb15Locked && existing.orb15High !== null) {
        continue;
      }

      const files = listMonthlyShardFiles(entry.symbol);
      if (!files.includes(`${monthKey}.json`)) continue;
      const candles = readMonthlyShard(entry.symbol, monthKey);
      const todayBars = candles.filter((c) => epochToIstParts(c[0]).dateKey === todayKey);
      if (todayBars.length === 0) continue;

      const s = computeIntradayStructure(
        entry.symbol,
        todayBars,
        existing?.ltp ?? null,
        existing?.vwap ?? null,
      );
      if (!s) continue;

      this.trackers.set(entry.symbol, {
        symbol: entry.symbol,
        dateKey: todayKey,
        sessionOpen: s.session_open,
        ltp: s.ltp,
        dayHigh: s.day_high,
        dayLow: s.day_low,
        vwap: s.vwap,
        orb15High: s.orb15_high,
        orb15Low: s.orb15_low,
        orb15Locked: s.orb15_locked,
        current5mBucketIdx: existing?.current5mBucketIdx ?? null,
        current5mHigh: s.last_5m_high ?? s.ltp,
        current5mLow: s.last_5m_low ?? s.ltp,
        current5mClose: s.last_5m_close ?? s.ltp,
        last5mHigh: s.last_5m_high,
        last5mLow: s.last_5m_low,
        last5mClose: s.last_5m_close,
      });
      hydrated += 1;
    }

    if (hydrated > 0) {
      this.recalculate();
    }
  }

  public recalculate(): InstitutionalTradePlan[] {
    this.lastRecalcMs = Date.now();
    const { entries } = getCachedUniverse();
    const lotByUnderlying = new Map<string, number>();
    for (const e of entries) {
      lotByUnderlying.set(e.underlying.trim().toUpperCase(), e.lot_size || 1);
    }

    const s1Matches = new Set(
      screener1LiveEngine.getLiveStateSnapshot().matches.map((m) => m.underlying.toUpperCase()),
    );
    const s2Matches = new Set(
      screener2LiveEngine.getLiveStateSnapshot().matches.map((m) => m.underlying.toUpperCase()),
    );
    const s3Matches = new Set(
      screener3LiveEngine.getLiveStateSnapshot().matches.map((m) => m.underlying.toUpperCase()),
    );

    const hotPickReasons = new Map<string, string[]>();
    for (const pick of this.hotlist.picks) {
      hotPickReasons.set(pick.underlying.toUpperCase(), pick.reasons);
    }

    const ctx = marketContextEngine.buildPayload();
    const sectorByUnderlying = new Map<string, { label: string; chgOpenPct: number }>();
    let sectorPctSum = 0;
    let sectorCount = 0;
    const sectorPctByKey = new Map<string, { label: string; chgOpenPct: number }>();
    for (const sec of ctx.sectors) {
      sectorPctByKey.set(sec.key, { label: sec.label, chgOpenPct: sec.chg_open_pct });
      sectorPctSum += sec.chg_open_pct;
      sectorCount += 1;
    }
    for (const [secKey, syms] of Object.entries(ctx.sector_map)) {
      const secMeta = sectorPctByKey.get(secKey);
      if (!secMeta) continue;
      for (const s of syms) {
        if (!sectorByUnderlying.has(s.toUpperCase())) {
          sectorByUnderlying.set(s.toUpperCase(), secMeta);
        }
      }
    }
    const niftyProxyChgOpenPct = sectorCount > 0 ? sectorPctSum / sectorCount : 0;

    const plans: InstitutionalTradePlan[] = [];
    for (const [symbol, tracker] of this.trackers.entries()) {
      const underlying = symbol.replace(/^NSE:/, '').replace(/-EQ$/, '').toUpperCase();
      const badges: string[] = [];
      if (s1Matches.has(underlying)) badges.push('S1 5m Vol');
      if (s2Matches.has(underlying)) badges.push('S2 15m ₹Cr');
      if (s3Matches.has(underlying)) badges.push('S3 20D High');

      const news = this.morningNews.stocks_in_news[underlying] ?? [];
      const eodReasons = hotPickReasons.get(underlying) ?? [];

      // Only evaluate setups with at least one institutional/news/screener catalyst or strong intraday alignment
      const secInfo = sectorByUnderlying.get(underlying) ?? { label: 'F&O', chgOpenPct: 0 };
      const oi = this.futuresOi.get(underlying);
      const structure = trackerToIntradayStructure(tracker);

      const plan = evaluateInstitutionalSetup({
        structure,
        underlying,
        sector: secInfo.label,
        sectorChgOpenPct: secInfo.chgOpenPct,
        niftyChgOpenPct: niftyProxyChgOpenPct,
        futOiCurr: oi ? oi.oi : null,
        futOiPrev: oi ? oi.pdoi : null,
        lotSize: lotByUnderlying.get(underlying) ?? 1,
        activeBadges: badges,
        newsArticles: news,
        eodReasons,
        cfg: this.config,
      });

      if (plan) {
        plans.push(plan);
      }
    }

    plans.sort((a, b) => {
      if (a.hot_tier !== b.hot_tier) {
        if (a.hot_tier === 'SUPER_HOT') return -1;
        if (b.hot_tier === 'SUPER_HOT') return 1;
        if (a.hot_tier === 'HOT_NEWS') return -1;
        if (b.hot_tier === 'HOT_NEWS') return 1;
      }
      return b.score - a.score || Math.abs(b.alpha_vs_nifty_pct) - Math.abs(a.alpha_vs_nifty_pct);
    });

    this.activeTrades = plans;

    const sig = plans.map((p) => `${p.symbol}:${p.hot_tier}:${p.score}:${p.direction}`).join('|');
    if (sig && sig !== this.lastSignalSignature) {
      this.lastSignalSignature = sig;
      telemetry.broadcastEvent('superscreen_signal', this.buildDashboardPayload());
    }

    return plans;
  }

  public updateConfig(partial: Partial<SuperScreenConfig>): SuperScreenConfig {
    updateSuperScreenConfig(partial);
    this.config = getSuperScreenConfig();
    this.recalculate();
    return this.config;
  }

  public async triggerEodScan(overrideMtoText?: string): Promise<EodHotlistPayload> {
    this.hotlist = await runEodInstitutionalScan(overrideMtoText);
    this.recalculate();
    telemetry.broadcastEvent('superscreen_signal', this.buildDashboardPayload());
    return this.hotlist;
  }

  public async triggerNewsRefresh(): Promise<MorningNewsPayload> {
    this.morningNews = await refreshMorningNews();
    this.recalculate();
    telemetry.broadcastEvent('superscreen_signal', this.buildDashboardPayload());
    return this.morningNews;
  }

  public getOiBudgetStatus(): SuperScreenOiBudgetStatus {
    const { planTier } = getEnvConfig();
    const snap = rateLimiter.getSnapshot();
    const hardCap = planTier === 'PRIME' ? OI_DAILY_HARD_CAP_PRIME : OI_DAILY_HARD_CAP_STANDARD;
    return {
      enabled: true,
      max_candidates: OI_MAX_CANDIDATES,
      poll_interval_sec: Math.round(OI_POLL_INTERVAL_MS / 1000),
      daily_hard_cap: hardCap,
      daily_requests_used: snap.daily_requests_used,
      daily_quota_limit: snap.daily_quota_limit,
      last_poll_at: this.lastOiPollIso,
      tracked_futures_count: this.futuresOi.size,
      paused_reason: this.oiPausedReason,
    };
  }

  public buildDashboardPayload(): SuperScreenDashboardPayload {
    return {
      generated_at: new Date().toISOString(),
      active_trades: this.activeTrades,
      tomorrows_hotlist: this.hotlist,
      morning_news: this.morningNews,
      config: this.config,
      oi_budget_status: this.getOiBudgetStatus(),
    };
  }
}

export const superScreenEngine = new SuperScreenEngine();
