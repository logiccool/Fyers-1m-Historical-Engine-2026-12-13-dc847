import fs from 'node:fs';
import path from 'node:path';
import { getAuthState } from './auth.ts';
import { getEnvConfig } from './config.ts';
import { telemetry } from './events.ts';
import { getIstClock, liveMarketHub, type IstClock } from './liveMarketHub.ts';
import {
  SECTOR_DEFINITIONS,
  buildMarketContextPayload,
  computePreOpenSnapshot,
  computeQuoteMetrics,
  filterSectorMapAgainstUniverse,
  getQuotePollPolicy,
  isInPreOpenCaptureWindow,
  resolveContextSymbolKey,
  type MarketContextPayload,
  type PreOpenBreadthSnapshot,
  type QuoteMetrics,
} from './marketContextLogic.ts';
import { rateLimiter } from './rateLimiter.ts';
import { DATA_ROOT, atomicWriteJsonSync, readJsonSafe } from './storage.ts';
import { getCachedUniverse } from './universe.ts';

const SECTOR_MAP_PATH = path.resolve(process.cwd(), 'server', 'data', 'fno_sector_map.json');
const BREADTH_CACHE_PATH = path.join(DATA_ROOT, 'breadth_cache.json');
const CONTEXT_SNAPSHOT_PATH = path.join(DATA_ROOT, 'cache', 'market_context_snapshot.json');
const FYERS_QUOTES_URL = 'https://api-t1.fyers.in/data/quotes';

interface PersistedQuotesSnapshot {
  updated_at: string;
  quotes: Record<string, QuoteMetrics>;
}

class MarketContextEngine {
  private initialized = false;
  private rawSectorMap: Record<string, string[]> = {};
  private sectorMap: Record<string, string[]> = {};
  private activeUnderlyings = new Set<string>();
  private fyersSymbolByUnderlying = new Map<string, string>();
  private allSubscriptionSymbols: string[] = [];
  private quotes = new Map<string, QuoteMetrics>();
  private dataSource: MarketContextPayload['data_source'] = 'UNAVAILABLE';
  private preOpenSnapshot: PreOpenBreadthSnapshot = {
    date: getIstClock().dateKey,
    advances: 0,
    declines: 0,
    unchanged: 0,
    captured_at: null,
  };
  private lastEmitMs = 0;
  private lastRestFetchMs = 0;
  private restFetchInFlight: Promise<boolean> | null = null;

  public start(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.loadRawSectorMap();
    this.reloadUniverse();
    this.preOpenSnapshot = this.loadTodayPreOpen();
    this.loadPersistedSnapshot();

    liveMarketHub.registerConsumer({
      id: 'market_context',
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

    // Non-blocking startup hydration from real Fyers REST Quotes when connected
    setTimeout(() => {
      void this.refreshFromFyersQuotes(false);
    }, 800);
  }

  private loadRawSectorMap(): void {
    try {
      const raw = fs.readFileSync(SECTOR_MAP_PATH, 'utf8');
      this.rawSectorMap = JSON.parse(raw) as Record<string, string[]>;
    } catch {
      this.rawSectorMap = {};
    }
  }

  public reloadUniverse(): void {
    const { entries } = getCachedUniverse();
    const underlyings = new Set<string>();
    const byUnderlying = new Map<string, string>();
    const allSyms: string[] = SECTOR_DEFINITIONS.map((d) => d.fyersSymbol);

    for (const entry of entries) {
      const underlying = entry.underlying.trim().toUpperCase();
      underlyings.add(underlying);
      byUnderlying.set(underlying, entry.symbol);
      allSyms.push(entry.symbol);
    }

    this.activeUnderlyings = underlyings;
    this.fyersSymbolByUnderlying = byUnderlying;
    this.allSubscriptionSymbols = allSyms;
    this.sectorMap = filterSectorMapAgainstUniverse(this.rawSectorMap, underlyings);
  }

  private loadTodayPreOpen(): PreOpenBreadthSnapshot {
    const today = getIstClock().dateKey;
    const saved = readJsonSafe<PreOpenBreadthSnapshot>(BREADTH_CACHE_PATH);
    if (saved && saved.date === today && saved.captured_at) {
      return saved;
    }
    return {
      date: today,
      advances: 0,
      declines: 0,
      unchanged: 0,
      captured_at: null,
    };
  }

  private loadPersistedSnapshot(): void {
    const saved = readJsonSafe<PersistedQuotesSnapshot>(CONTEXT_SNAPSHOT_PATH);
    if (!saved || !saved.quotes) return;
    let count = 0;
    for (const [key, q] of Object.entries(saved.quotes)) {
      if (q && typeof q.ltp === 'number' && q.ltp > 0) {
        this.quotes.set(key, q);
        count += 1;
      }
    }
    if (count > 0 && this.dataSource === 'UNAVAILABLE') {
      this.dataSource = 'CACHED_REST';
    }
  }

  private persistSnapshot(): void {
    if (this.quotes.size === 0) return;
    const obj: Record<string, QuoteMetrics> = {};
    for (const [key, q] of this.quotes.entries()) {
      obj[key] = q;
    }
    try {
      atomicWriteJsonSync(
        CONTEXT_SNAPSHOT_PATH,
        {
          updated_at: new Date().toISOString(),
          quotes: obj,
        },
        false,
      );
    } catch {
      // Ignore transient disk snapshot errors
    }
  }

  private onNewTradingDay(dateKey: string): void {
    this.preOpenSnapshot = {
      date: dateKey,
      advances: 0,
      declines: 0,
      unchanged: 0,
      captured_at: null,
    };
    this.lastRestFetchMs = 0;
  }

  public updateQuote(
    rawSymbol: string,
    ltp: number,
    openPrice: number,
    prevClose: number,
  ): boolean {
    const key = resolveContextSymbolKey(rawSymbol);
    if (!key) return false;
    const existing = this.quotes.get(key);
    const effOpen = Number.isFinite(openPrice) && openPrice > 0 ? openPrice : (existing?.open ?? 0);
    const effPrev = Number.isFinite(prevClose) && prevClose > 0 ? prevClose : (existing?.prev_close ?? 0);
    const metrics = computeQuoteMetrics(ltp, effOpen, effPrev);
    if (!metrics) return false;
    this.quotes.set(key, metrics);
    return true;
  }

  public maybeCapturePreOpenBreadth(clock = getIstClock()): void {
    if (!clock.isWeekday) return;
    if (this.preOpenSnapshot.date !== clock.dateKey) {
      this.preOpenSnapshot = {
        date: clock.dateKey,
        advances: 0,
        declines: 0,
        unchanged: 0,
        captured_at: null,
      };
    }
    if (this.preOpenSnapshot.captured_at) return;
    if (!isInPreOpenCaptureWindow(clock.minuteOfDay)) return;

    const captured = computePreOpenSnapshot(
      this.activeUnderlyings,
      this.quotes,
      clock.dateKey,
      clock.hhmmss,
    );
    if (!captured) return;

    this.preOpenSnapshot = captured;
    try {
      atomicWriteJsonSync(BREADTH_CACHE_PATH, captured, true);
      telemetry.log(
        'INFO',
        `Frozen 09:08–09:14 Pre-Open F&O Breadth: ${captured.advances} Adv / ${captured.declines} Dec / ${captured.unchanged} Unch @ ${captured.captured_at}`,
      );
    } catch {
      // Ignore transient write errors
    }
  }

  private handleLifecycleTick(clock: IstClock): void {
    const { planTier } = getEnvConfig();
    const hubStatus = liveMarketHub.getStatus();
    const policy = getQuotePollPolicy({
      isWeekday: clock.isWeekday,
      secondOfDay: clock.secondOfDay,
      planTier,
      socketConnected: hubStatus.socketConnected,
    });
    if (policy.mode === 'OFF') return;

    const ageMs = Date.now() - this.lastRestFetchMs;
    if (policy.mode === 'PRE_OPEN' && !this.preOpenSnapshot.captured_at && this.quotes.size === 0) {
      void this.refreshFromFyersQuotes(true);
      return;
    }

    if (ageMs >= policy.intervalMs) {
      void this.refreshFromFyersQuotes(true);
    }
  }

  private handleTickBatch(ticks: Array<Record<string, unknown>>, clock: IstClock): void {
    let updatedAny = false;
    for (const tick of ticks) {
      const symbol = typeof tick['symbol'] === 'string' ? tick['symbol'] : '';
      if (!symbol) continue;

      const ltp = Number(tick['ltp'] ?? tick['lp'] ?? tick['last_price'] ?? 0);
      const openPrice = Number(
        tick['open_price'] ?? tick['openingPrice'] ?? tick['open'] ?? 0,
      );
      const prevClose = Number(
        tick['prev_close_price'] ?? tick['prev_close'] ?? tick['ic'] ?? 0,
      );

      if (this.updateQuote(symbol, ltp, openPrice, prevClose)) {
        updatedAny = true;
      }
    }

    if (!updatedAny) return;
    this.dataSource = 'LIVE_WS';

    if (isInPreOpenCaptureWindow(clock.minuteOfDay)) {
      this.maybeCapturePreOpenBreadth(clock);
    }

    const nowMs = Date.now();
    const inLiveContextWindow =
      clock.isWeekday &&
      clock.secondOfDay >= 9 * 3600 + 8 * 60 &&
      clock.secondOfDay <= 15 * 3600 + 31 * 60;

    if (inLiveContextWindow && nowMs - this.lastEmitMs >= 2000) {
      this.lastEmitMs = nowMs;
      telemetry.broadcastEvent('market_context_update', this.buildPayload());
    }
  }

  public async refreshFromFyersQuotes(force = false): Promise<boolean> {
    if (this.restFetchInFlight) {
      return this.restFetchInFlight;
    }

    const nowMs = Date.now();
    const missingEquities =
      this.activeUnderlyings.size > 0 && this.quotes.size <= SECTOR_DEFINITIONS.length;
    if (!force && !missingEquities && this.quotes.size > 0 && nowMs - this.lastRestFetchMs < 60_000) {
      return false;
    }

    const auth = getAuthState();
    const { appId } = getEnvConfig();
    if (!auth.token || !appId || auth.status === 'DISCONNECTED' || auth.status === 'EXPIRED') {
      return false;
    }

    const symbols =
      this.allSubscriptionSymbols.length > 0
        ? this.allSubscriptionSymbols
        : SECTOR_DEFINITIONS.map((d) => d.fyersSymbol);

    this.restFetchInFlight = (async () => {
      this.lastRestFetchMs = Date.now();
      let updatedCount = 0;
      const restTicks: Array<Record<string, unknown>> = [];

      for (let i = 0; i < symbols.length; i += 50) {
        const acquired = await rateLimiter.acquireSlot(() => false, undefined, 'high');
        if (!acquired) {
          if (rateLimiter.isDailyQuotaExhausted()) {
            telemetry.log(
              'WARNING',
              'Daily Fyers API quota limit reached; pausing REST Quotes polling.',
            );
          }
          break;
        }

        const batch = symbols.slice(i, i + 50);
        try {
          const url = new URL(FYERS_QUOTES_URL);
          url.searchParams.set('symbols', batch.join(','));
          const resp = await fetch(url.toString(), {
            method: 'GET',
            headers: {
              Authorization: `${appId}:${auth.token}`,
            },
            signal: AbortSignal.timeout(10_000),
          });
          if (resp.status === 429) {
            rateLimiter.triggerBackoff(60, 'Fyers Quotes HTTP 429');
            telemetry.log(
              'RATE-LIMIT',
              'Fyers Quotes returned HTTP 429; backing off REST polling for 60s.',
            );
            break;
          }
          if (resp.status === 401) {
            telemetry.log(
              'WARNING',
              'Fyers Quotes returned HTTP 401; re-authenticate Fyers account.',
            );
            break;
          }
          if (!resp.ok) continue;

          const body = (await resp.json()) as {
            s?: string;
            d?: Array<{
              n?: string;
              s?: string;
              v?: {
                symbol?: string;
                lp?: number;
                ltp?: number;
                open_price?: number;
                prev_close_price?: number;
                volume?: number;
                atp?: number;
              };
            }>;
          };

          if (Array.isArray(body.d)) {
            for (const item of body.d) {
              const v = item.v;
              const sym = item.n || v?.symbol || '';
              if (!sym || !v) continue;
              const ltp = Number(v.lp ?? v.ltp ?? 0);
              const openPrice = Number(v.open_price ?? 0);
              const prevClose = Number(v.prev_close_price ?? 0);
              if (this.updateQuote(sym, ltp, openPrice, prevClose)) {
                updatedCount += 1;
              }
              if (Number.isFinite(ltp) && ltp > 0) {
                restTicks.push({
                  symbol: sym,
                  ltp,
                  open_price: openPrice,
                  prev_close_price: prevClose,
                  vol_traded_today: Number(v.volume ?? 0),
                  avg_trade_price: Number(v.atp ?? 0),
                });
              }
            }
          }
        } catch {
          // Continue remaining batches cleanly
        }
      }

      this.lastRestFetchMs = Date.now();
      const clock = getIstClock();
      if (restTicks.length > 0) {
        liveMarketHub.ingestRestTicks(restTicks, clock);
      }

      if (updatedCount > 0) {
        if (this.dataSource !== 'LIVE_WS' || !liveMarketHub.getStatus().socketConnected) {
          this.dataSource = 'FYERS_REST';
        }
        this.maybeCapturePreOpenBreadth(clock);
        this.persistSnapshot();
        telemetry.broadcastEvent('market_context_update', this.buildPayload());
        return true;
      }
      return false;
    })();

    try {
      return await this.restFetchInFlight;
    } finally {
      this.restFetchInFlight = null;
    }
  }

  public buildPayload(): MarketContextPayload {
    return buildMarketContextPayload({
      timestamp: new Date().toISOString(),
      dataSource: this.dataSource,
      quotesByKey: this.quotes,
      sectorMap: this.sectorMap,
      activeUnderlyings: this.activeUnderlyings,
      fyersSymbolByUnderlying: this.fyersSymbolByUnderlying,
      preOpenSnapshot: this.preOpenSnapshot,
    });
  }
}

export const marketContextEngine = new MarketContextEngine();
