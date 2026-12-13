import type { FyersPlanTier, RateLimiterSnapshot } from './types.ts';
import { getEnvConfig } from './config.ts';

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
      maxPerSec: 4,
      maxPerMin: 45,
      dailyLimit: 5000,
    };
  }

  private prune(nowMs: number): void {
    const oneSecAgo = nowMs - 1000;
    const oneMinAgo = nowMs - 60_000;
    this.secondTimestamps = this.secondTimestamps.filter((ts) => ts > oneSecAgo);
    this.minuteTimestamps = this.minuteTimestamps.filter((ts) => ts > oneMinAgo);

    const todayKey = new Date(nowMs + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    if (todayKey !== this.dailyResetDateKey) {
      this.dailyResetDateKey = todayKey;
      this.dailyCount = 0;
    }

    if (this.backoffUntilEpoch !== null && nowMs / 1000 >= this.backoffUntilEpoch) {
      this.backoffUntilEpoch = null;
      this.backoffReason = null;
    }
  }

  public triggerBackoff(seconds: number, reason: string): void {
    this.backoffUntilEpoch = Math.floor(Date.now() / 1000) + seconds;
    this.backoffReason = reason;
  }

  public clearBackoff(): void {
    this.backoffUntilEpoch = null;
    this.backoffReason = null;
  }

  public isDailyQuotaExhausted(): boolean {
    const nowMs = Date.now();
    this.prune(nowMs);
    const { dailyLimit } = this.getLimits();
    return this.dailyCount >= dailyLimit;
  }

  public async acquireSlot(shouldAbort: () => boolean): Promise<boolean> {
    while (!shouldAbort()) {
      const nowMs = Date.now();
      this.prune(nowMs);
      const { maxPerSec, maxPerMin, dailyLimit } = this.getLimits();

      if (this.dailyCount >= dailyLimit) {
        this.backoffReason = `Daily API quota limit (${dailyLimit.toLocaleString()}) reached`;
        return false;
      }

      if (this.backoffUntilEpoch !== null) {
        const waitMs = Math.max(250, this.backoffUntilEpoch * 1000 - nowMs);
        await sleep(Math.min(waitMs, 1000));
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
      return true;
    }
    return false;
  }

  public getSnapshot(): RateLimiterSnapshot {
    const nowMs = Date.now();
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
