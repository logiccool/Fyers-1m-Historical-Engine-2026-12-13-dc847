import fs from 'node:fs';
import path from 'node:path';
import { fyersDataSocket, type FyersSocketInstance } from 'fyers-api-v3';
import { ensureValidToken, getAuthState } from './auth.ts';
import { getEnvConfig, hasTotpCredentials } from './config.ts';
import { telemetry } from './events.ts';
import {
  SECTOR_DEFINITIONS,
  getSocketSubscriptionSymbols,
  isHeatMapOnlyWindow,
} from './marketContextLogic.ts';
import { DATA_ROOT } from './storage.ts';
import { getCachedUniverse } from './universe.ts';

const IST_OFFSET_MS = (5 * 3600 + 30 * 60) * 1000;

export interface IstClock {
  dateKey: string;
  weekday: number; // 0 Sun .. 6 Sat
  isWeekday: boolean;
  minuteOfDay: number;
  secondOfDay: number;
  hhmmss: string;
}

export function getIstClock(nowMs = Date.now()): IstClock {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  const second = ist.getUTCSeconds();
  const weekday = ist.getUTCDay();
  return {
    dateKey: `${year}-${month}-${day}`,
    weekday,
    isWeekday: weekday >= 1 && weekday <= 5,
    minuteOfDay: hour * 60 + minute,
    secondOfDay: hour * 3600 + minute * 60 + second,
    hhmmss: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')} IST`,
  };
}

export interface LiveMarketConsumer {
  id: string;
  onNewTradingDay?: (dateKey: string) => void;
  onLifecycleTick?: (clock: IstClock, hubStatus: LiveHubStatus) => void;
  onTickBatch: (ticks: Array<Record<string, unknown>>, clock: IstClock) => void;
}

export interface LiveHubStatus {
  socketConnected: boolean;
  liveTickCount: number;
  subscribedCount: number;
  activeDateKey: string | null;
}

/**
 * Single shared Fyers Data WebSocket Hub (`fyersDataSocket`) managing all NSE F&O
 * FullMode subscriptions across 09:14:30 – 09:30:25 IST and fanning ticks out to
 * Screener 1 (5m Vol) and Screener 2 (15m Turnover) with zero duplicate connections.
 */
class LiveMarketHub {
  private socket: FyersSocketInstance | null = null;
  private socketConnected = false;
  private subscribedCount = 0;
  private liveTickCount = 0;
  private activeDateKey: string | null = null;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private consumers = new Map<string, LiveMarketConsumer>();
  private lastAutoTotpAttemptMs = 0;
  private autoTotpInFlight = false;

  public registerConsumer(consumer: LiveMarketConsumer): void {
    this.consumers.set(consumer.id, consumer);
  }

  public getStatus(): LiveHubStatus {
    return {
      socketConnected: this.socketConnected,
      liveTickCount: this.liveTickCount,
      subscribedCount: this.subscribedCount,
      activeDateKey: this.activeDateKey,
    };
  }

  public startScheduler(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      this.tickLifecycle();
    }, 2_000);
    this.tickLifecycle();
  }

  public nudge(): void {
    this.tickLifecycle();
  }

  public stopScheduler(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.disconnectSocket();
  }

  private tickLifecycle(): void {
    const clock = getIstClock();
    if (!clock.isWeekday) {
      if (this.socket) this.disconnectSocket();
      return;
    }

    if (this.activeDateKey !== clock.dateKey) {
      this.activeDateKey = clock.dateKey;
      this.liveTickCount = 0;
      for (const consumer of this.consumers.values()) {
        consumer.onNewTradingDay?.(clock.dateKey);
      }
    }

    const status = this.getStatus();
    for (const consumer of this.consumers.values()) {
      consumer.onLifecycleTick?.(clock, status);
    }

    // Shared Live WebSocket window: 09:14:30 .. 15:30:30 IST
    // On STANDARD plan, WebSocket streams the 13 sector indices (<=100 symbol limit) while
    // F&O equities poll via rate-limited REST Quotes. On PRIME, WebSocket streams all F&O symbols.
    const inSocketWindow =
      clock.secondOfDay >= 9 * 3600 + 14 * 60 + 30 &&
      clock.secondOfDay <= 15 * 3600 + 30 * 60 + 30;

    if (inSocketWindow) {
      this.ensureSocketConnected();
    } else if (clock.secondOfDay > 15 * 3600 + 30 * 60 + 30 && this.socket) {
      this.disconnectSocket();
    }
  }

  private tryAutoRefreshToken(): void {
    if (this.autoTotpInFlight || !hasTotpCredentials()) return;
    const nowMs = Date.now();
    if (nowMs - this.lastAutoTotpAttemptMs < 5 * 60 * 1000) return;

    this.lastAutoTotpAttemptMs = nowMs;
    this.autoTotpInFlight = true;
    void ensureValidToken()
      .then(() => {
        this.tickLifecycle();
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Auto TOTP refresh failed';
        telemetry.log('WARNING', `LiveMarketHub auto TOTP refresh skipped: ${msg}`);
      })
      .finally(() => {
        this.autoTotpInFlight = false;
      });
  }

  private ensureSocketConnected(): void {
    if (this.socket) return;
    const auth = getAuthState();
    const { appId, planTier } = getEnvConfig();
    if (!appId) return;
    if (!auth.token || auth.status === 'DISCONNECTED' || auth.status === 'EXPIRED') {
      this.tryAutoRefreshToken();
      return;
    }

    const fnoSymbols = getCachedUniverse().entries.map((e) => e.symbol);
    const sectorSymbols = SECTOR_DEFINITIONS.map((d) => d.fyersSymbol);
    const symbols = getSocketSubscriptionSymbols(planTier, fnoSymbols, sectorSymbols);
    if (symbols.length === 0) return;

    const logDir = path.join(DATA_ROOT, 'cache', 'fyers_ws_logs');
    fs.mkdirSync(logDir, { recursive: true });

    try {
      const skt = fyersDataSocket.getInstance(`${appId}:${auth.token}`, logDir, false);
      if (typeof skt.autoreconnect === 'function') {
        skt.autoreconnect(6);
      }

      skt.on('connect', () => {
        this.socketConnected = true;
        this.subscribedCount = symbols.length;
        try {
          skt.mode(skt.FullMode);
          for (let i = 0; i < symbols.length; i += 50) {
            skt.subscribe(symbols.slice(i, i + 50));
          }
          const scopeLabel =
            planTier === 'PRIME'
              ? `${symbols.length} F&O + sector symbols (Prime)`
              : `${symbols.length} sector index symbols (Standard <=100 WS limit; F&O equities via rate-limited REST Quotes)`;
          telemetry.log(
            'INFO',
            `Shared LiveMarketHub WebSocket subscribed to ${scopeLabel}.`,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Subscription error';
          telemetry.log('WARNING', `LiveMarketHub WebSocket subscription warning: ${msg}`);
        }
      });

      skt.on('message', (msg) => {
        this.handleSocketMessage(msg);
      });

      skt.on('error', (err) => {
        telemetry.log('WARNING', `LiveMarketHub WebSocket error: ${String(err)}`);
      });

      skt.on('close', () => {
        this.socketConnected = false;
      });

      this.socket = skt;
      skt.connect();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize Fyers DataSocket';
      telemetry.log('WARNING', msg);
    }
  }

  private disconnectSocket(): void {
    if (!this.socket) return;
    try {
      this.socket.close();
    } catch {
      // Ignore close error
    }
    this.socket = null;
    this.socketConnected = false;
    this.subscribedCount = 0;
  }

  private handleSocketMessage(rawMsg: unknown): void {
    const rawItems = Array.isArray(rawMsg) ? rawMsg : [rawMsg];
    const validTicks: Array<Record<string, unknown>> = [];
    for (const item of rawItems) {
      if (item && typeof item === 'object') {
        validTicks.push(item as Record<string, unknown>);
      }
    }
    if (validTicks.length === 0) return;

    this.liveTickCount += validTicks.length;
    const clock = getIstClock();
    const heatMapOnly = isHeatMapOnlyWindow(clock.isWeekday, clock.secondOfDay);
    for (const consumer of this.consumers.values()) {
      if (heatMapOnly && consumer.id !== 'market_context' && consumer.id !== 'super_screen') {
        continue;
      }
      consumer.onTickBatch(validTicks, clock);
    }
  }

  /**
   * Fans normalized REST `/data/quotes` snapshots into Screener 1/2/3/SuperScreen during pre-open
   * and the opening 15-minute scan. After 09:30:30 IST, only SuperScreen (0 extra API calls)
   * and Heat Map (`market_context`) continue updating.
   */
  public ingestRestTicks(ticks: Array<Record<string, unknown>>, clock = getIstClock()): void {
    if (ticks.length === 0) return;
    this.liveTickCount += ticks.length;
    const heatMapOnly = isHeatMapOnlyWindow(clock.isWeekday, clock.secondOfDay);
    for (const consumer of this.consumers.values()) {
      if (consumer.id === 'market_context') continue;
      if (heatMapOnly && consumer.id !== 'super_screen') continue;
      consumer.onTickBatch(ticks, clock);
    }
  }
}

export const liveMarketHub = new LiveMarketHub();
