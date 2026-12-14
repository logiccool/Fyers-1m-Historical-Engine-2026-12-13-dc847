import fs from 'node:fs';
import path from 'node:path';
import type { FyersPlanTier, RateLimiterSnapshot } from './types.ts';
import { getEnvConfig } from './config.ts';
import { DATA_ROOT, atomicWriteJsonSync, readJsonSafe } from './storage.ts';

const DEFAULT_RATE_LIMITER_STATE_PATH = path.join(
  DATA_ROOT,
  'cache',
  'rate_limiter_state.json',
);

interface PersistedRateLimiterState {
  date_key: string;
  daily_count: number;
  updated_at: string;
}

function getIstDateKey(nowMs: number): string {
  return new Date(nowMs + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class FyersRateLimiter {
  private secondTimestamps: number[] = [];
  private minuteTimestamps: number[] = [];
  private dailyCount = 0;
  private dailyResetDateKey = '';
  private backoffUntilEpoch: number | null = null;
  private backoffReason: string | null = null;
  private loadedFromDisk = false;
  private dirty = false;
  private lastPersistMs = 0;
  private flushTimer: NodeJS.Timeout | null = null;
  private readonly statePath: string | null;
  private highPriorityWaiters = 0;

  constructor(statePath: string | null = DEFAULT_RATE_LIMITER_STATE_PATH) {
    this.statePath = statePath;
  }

  private getLimits(): {
    planTier: FyersPlanTier;
    maxPerSec: number;
    maxPerMin: number;
    dailyLimit: number;
  } {
    const { planTier } = getEnvConfig();
    if (planTier === 'PRIME') {
      return {
        planTier,
        maxPerSec: 8,
        maxPerMin: 400,
        dailyLimit: 100000,
      };
    }
    return {
      planTier,
      maxPerSec: 3,
      maxPerMin: 40,
      dailyLimit: 5000,
    };
  }

  private loadIfNeeded(todayKey: string): void {
    if (this.loadedFromDisk) return;
    this.loadedFromDisk = true;
    if (!this.statePath) return;

    try {
      const saved =
        this.statePath === DEFAULT_RATE_LIMITER_STATE_PATH
          ? readJsonSafe<PersistedRateLimiterState>(this.statePath)
          : fs.existsSync(this.statePath)
            ? (JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as PersistedRateLimiterState)
            : null;
      if (
        saved &&
        saved.date_key === todayKey &&
        typeof saved.daily_count === 'number' &&
        Number.isFinite(saved.daily_count) &&
        saved.daily_count >= 0
      ) {
        this.dailyResetDateKey = saved.date_key;
        this.dailyCount = Math.floor(saved.daily_count);
      }
    } catch {
      // Ignore corrupt/missing persisted state and start fresh
    }
  }

  public flushSync(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.dirty || !this.statePath || !this.dailyResetDateKey) return;

    const payload: PersistedRateLimiterState = {
      date_key: this.dailyResetDateKey,
      daily_count: this.dailyCount,
      updated_at: new Date().toISOString(),
    };
    try {
      if (this.statePath === DEFAULT_RATE_LIMITER_STATE_PATH) {
        atomicWriteJsonSync(this.statePath, payload, false);
      } else {
        fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
        fs.writeFileSync(this.statePath, JSON.stringify(payload), 'utf8');
      }
      this.dirty = false;
      this.lastPersistMs = Date.now();
    } catch {
      // Ignore transient disk write errors
    }
  }

  private schedulePersist(nowMs: number, immediate = false): void {
    if (!this.statePath) return;
    this.dirty = true;
    if (immediate || nowMs - this.lastPersistMs >= 2000) {
      this.flushSync();
      return;
    }
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushSync();
      }, 1500);
      this.flushTimer.unref?.();
    }
  }

  private prune(nowMs: number): void {
    const oneSecAgo = nowMs - 1000;
    const oneMinAgo = nowMs - 60_000;
    this.secondTimestamps = this.secondTimestamps.filter((ts) => ts > oneSecAgo);
    this.minuteTimestamps = this.minuteTimestamps.filter((ts) => ts > oneMinAgo);

    const todayKey = getIstDateKey(nowMs);
    this.loadIfNeeded(todayKey);
    if (todayKey !== this.dailyResetDateKey) {
      this.dailyResetDateKey = todayKey;
      this.dailyCount = 0;
      this.schedulePersist(nowMs, true);
    }

    if (this.backoffUntilEpoch !== null && nowMs / 1000 >= this.backoffUntilEpoch) {
      this.backoffUntilEpoch = null;
      this.backoffReason = null;
    }
  }

  public triggerBackoff(seconds: number, reason: string): void {
    this.backoffUntilEpoch = Math.floor(Date.now() / 1000) + seconds;
    this.backoffReason = reason;
    this.flushSync();
  }

  public clearBackoff(): void {
    this.backoffUntilEpoch = null;
    this.backoffReason = null;
  }

  public isDailyQuotaExhausted(nowMs = Date.now()): boolean {
    this.prune(nowMs);
    const { dailyLimit } = this.getLimits();
    return this.dailyCount >= dailyLimit;
  }

  public async acquireSlot(
    shouldAbort: () => boolean,
    nowMsOverride?: number,
    priority: 'high' | 'normal' = 'normal',
  ): Promise<boolean> {
    if (priority === 'high') {
      this.highPriorityWaiters += 1;
    }
    try {
      while (!shouldAbort()) {
        const nowMs = nowMsOverride ?? Date.now();
        this.prune(nowMs);
        const { maxPerSec, maxPerMin, dailyLimit } = this.getLimits();

        if (this.dailyCount >= dailyLimit) {
          this.backoffReason = `Daily API quota limit (${dailyLimit.toLocaleString()}) reached`;
          this.flushSync();
          return false;
        }

        if (this.backoffUntilEpoch !== null) {
          const waitMs = Math.max(250, this.backoffUntilEpoch * 1000 - nowMs);
          await sleep(Math.min(waitMs, 1000));
          continue;
        }

        if (priority === 'normal' && this.highPriorityWaiters > 0) {
          await sleep(150);
          continue;
        }

        if (this.secondTimestamps.length >= maxPerSec) {
          const oldestSec = this.secondTimestamps[0];
          const waitMs = Math.max(50, oldestSec + 1100 - nowMs);
          await sleep(waitMs);
          continue;
        }

        if (this.minuteTimestamps.length >= maxPerMin) {
          const oldestMin = this.minuteTimestamps[0];
          const waitMs = Math.max(150, Math.min(1000, oldestMin + 60_200 - nowMs));
          await sleep(waitMs);
          continue;
        }

        this.secondTimestamps.push(nowMs);
        this.minuteTimestamps.push(nowMs);
        this.dailyCount += 1;
        this.schedulePersist(nowMs);
        return true;
      }
      return false;
    } finally {
      if (priority === 'high') {
        this.highPriorityWaiters = Math.max(0, this.highPriorityWaiters - 1);
      }
    }
  }

  public getSnapshot(nowMs = Date.now()): RateLimiterSnapshot {
    this.prune(nowMs);
    const { planTier, maxPerSec, maxPerMin, dailyLimit } = this.getLimits();
    return {
      plan_tier: planTier,
      max_per_sec: maxPerSec,
      max_per_min: maxPerMin,
      daily_quota_limit: dailyLimit,
      requests_last_sec: this.secondTimestamps.length,
      requests_last_min: this.minuteTimestamps.length,
      daily_requests_used: this.dailyCount,
      backoff_until_epoch: this.backoffUntilEpoch,
      backoff_reason: this.backoffReason,
    };
  }
}

export const rateLimiter = new FyersRateLimiter();

const flushOnExit = (): void => {
  rateLimiter.flushSync();
};
process.once('beforeExit', flushOnExit);
process.once('SIGINT', () => {
  rateLimiter.flushSync();
  process.exit(0);
});
process.once('SIGTERM', () => {
  rateLimiter.flushSync();
  process.exit(0);
});
