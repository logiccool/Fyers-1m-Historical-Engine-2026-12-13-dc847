import type {
  CandleTuple,
  StockManifest,
  StockRowView,
  StockSyncStatus,
  SyncControlAction,
  SyncJobState,
  SyncMode,
  SyncProgressSummary,
} from './types.ts';
import { getAuthState, ensureValidToken, invalidateToken } from './auth.ts';
import { getEffectiveLookbackDays, getEnvConfig, getScreenerConfig } from './config.ts';
import { telemetry } from './events.ts';
import {
  computeBackwardExpansionRange,
  computeForwardDeltaRange,
  computeTargetStartEpoch,
  detectSplitAnomaly,
  diagnoseFyersError,
  epochToIstParts,
  getClampedRangeToEpoch,
  getIstDateTimeEpoch,
  isRegularNseSessionCandle,
  shouldTriggerLateStartCatchup,
  splitDateRangeChunks,
} from './pureLogic.ts';
import { rateLimiter } from './rateLimiter.ts';
import { clearScreener1HistoryCache } from './screener1History.ts';
import { clearScreener2MatrixCache, rebuildScreener2Matrix } from './screener2History.ts';
import { clearScreener3DailyCache, rebuildScreener3DailyMatrix } from './screener3History.ts';
import { screener3LiveEngine } from './screener3Live.ts';
import { superScreenEngine } from './superScreenEngine.ts';
import {
  clearSymbolShards,
  createDefaultManifest,
  getSymbolDiskBytes,
  listMonthlyShardFiles,
  readManifest,
  readMonthlyShard,
  recomputeSymbolBounds,
  trimSymbolBeforeCutoff,
  upsertCandlesIntoShards,
  writeManifest,
} from './storage.ts';
import { getCachedUniverse } from './universe.ts';

const FYERS_HISTORY_URL = 'https://api-t1.fyers.in/data/history';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface QueueState {
  jobState: SyncJobState;
  mode: SyncMode | null;
  queue: string[];
  queuedSet: Set<string>;
  completedCount: number;
  currentSymbol: string | null;
  currentChunk: number;
  totalChunks: number;
  startedAtMs: number | null;
}

class SyncEngine {
  private state: QueueState = {
    jobState: 'IDLE',
    mode: null,
    queue: [],
    queuedSet: new Set<string>(),
    completedCount: 0,
    currentSymbol: null,
    currentChunk: 0,
    totalChunks: 0,
    startedAtMs: null,
  };

  private onStateChanged?: () => void;
  private lateCatchupDateKey: string | null = null;

  public setStateListener(listener: () => void): void {
    this.onStateChanged = listener;
  }

  private isStopping(): boolean {
    return this.state.jobState === 'STOPPING';
  }

  private isPaused(): boolean {
    return this.state.jobState === 'PAUSED';
  }

  private notify(): void {
    if (this.onStateChanged) this.onStateChanged();
  }

  public getProgress(): SyncProgressSummary {
    const total = this.state.completedCount + this.state.queue.length + (this.state.currentSymbol ? 1 : 0);
    let etaSeconds: number | null = null;
    if (
      this.state.jobState === 'RUNNING' &&
      this.state.startedAtMs &&
      this.state.completedCount > 0
    ) {
      const elapsedSec = (Date.now() - this.state.startedAtMs) / 1000;
      const ratePerStock = elapsedSec / this.state.completedCount;
      const remaining = total - this.state.completedCount;
      etaSeconds = Math.max(0, Math.round(remaining * ratePerStock));
    }

    return {
      job_state: this.state.jobState,
      mode: this.state.mode,
      total_in_queue: total,
      completed_in_queue: this.state.completedCount,
      current_symbol: this.state.currentSymbol,
      current_chunk: this.state.currentChunk,
      total_chunks: this.state.totalChunks,
      eta_seconds: etaSeconds,
      started_at: this.state.startedAtMs ? new Date(this.state.startedAtMs).toISOString() : null,
    };
  }

  public buildStockRows(): StockRowView[] {
    const { entries } = getCachedUniverse();
    const cfg = getScreenerConfig();

    return entries.map((entry) => {
      const manifest = readManifest(entry.symbol);
      const effectiveLookback = getEffectiveLookbackDays(entry.symbol, cfg);
      const isCustom = Object.prototype.hasOwnProperty.call(
        cfg.per_stock_overrides,
        entry.symbol,
      );

      let status: StockSyncStatus = 'PENDING';
      if (this.state.currentSymbol === entry.symbol) {
        status = 'SYNCING';
      } else if (this.state.queuedSet.has(entry.symbol)) {
        status = 'QUEUED';
      } else if (manifest) {
        if (manifest.last_sync_status === 'SPLIT_SUSPECTED') status = 'SPLIT_WARN';
        else if (manifest.last_sync_status === 'ERROR') status = 'ERROR';
        else if (manifest.last_sync_status === 'SUCCESS' && manifest.total_candles > 0) status = 'SYNCED';
      }

      return {
        symbol: entry.symbol,
        underlying: entry.underlying,
        name: entry.name,
        lot_size: entry.lot_size,
        configured_lookback_days: effectiveLookback,
        is_custom_lookback: isCustom,
        earliest_epoch: manifest?.earliest_epoch ?? null,
        latest_epoch: manifest?.latest_epoch ?? null,
        total_candles: manifest?.total_candles ?? 0,
        disk_bytes: getSymbolDiskBytes(entry.symbol),
        status,
        last_error: manifest?.last_error ?? null,
        last_synced_at: manifest?.last_synced_at ?? null,
        current_chunk:
          this.state.currentSymbol === entry.symbol ? this.state.currentChunk : undefined,
        total_chunks:
          this.state.currentSymbol === entry.symbol ? this.state.totalChunks : undefined,
      };
    });
  }

  public startSync(mode: SyncMode, explicitSymbols?: string[]): { queued: number } {
    const rows = this.buildStockRows();
    let targets: string[];

    if (explicitSymbols && explicitSymbols.length > 0) {
      const validSet = new Set(rows.map((r) => r.symbol));
      targets = explicitSymbols.filter((s) => validSet.has(s));
    } else if (mode === 'retry_errors') {
      targets = rows
        .filter((r) => r.status === 'ERROR' || r.status === 'SPLIT_WARN')
        .map((r) => r.symbol);
    } else {
      targets = rows.map((r) => r.symbol);
    }

    if (targets.length === 0) {
      telemetry.log('INFO', `No matching stocks to queue for mode "${mode}".`);
      return { queued: 0 };
    }

    if (this.state.jobState === 'RUNNING' || this.state.jobState === 'PAUSED') {
      let added = 0;
      for (const sym of targets) {
        if (!this.state.queuedSet.has(sym) && this.state.currentSymbol !== sym) {
          this.state.queue.push(sym);
          this.state.queuedSet.add(sym);
          added++;
        }
      }
      telemetry.log('INFO', `Added ${added} stock(s) to active sync queue.`);
      this.notify();
      return { queued: added };
    }

    this.state = {
      jobState: 'RUNNING',
      mode,
      queue: [...targets],
      queuedSet: new Set(targets),
      completedCount: 0,
      currentSymbol: null,
      currentChunk: 0,
      totalChunks: 0,
      startedAtMs: Date.now(),
    };

    telemetry.log('INFO', `Started ${mode} sync for ${targets.length} NSE F&O stock(s).`);
    this.notify();
    void this.runLoop();
    return { queued: targets.length };
  }

  /**
   * If the app starts or authenticates after 09:30:30 IST on a weekday and today's
   * opening candles are not yet in `data/1m/`, automatically triggers a Delta Sync
   * once per day so Screener 1/2/3 and Super Screen populate without manual clicks.
   */
  public maybeTriggerLateStartCatchup(): boolean {
    const nowMs = Date.now();
    const istDate = new Date(nowMs + (5 * 3600 + 30 * 60) * 1000);
    const weekday = istDate.getUTCDay();
    const isWeekday = weekday >= 1 && weekday <= 5;
    const dateKey = istDate.toISOString().slice(0, 10);
    const secondOfDayIst =
      istDate.getUTCHours() * 3600 + istDate.getUTCMinutes() * 60 + istDate.getUTCSeconds();

    const auth = getAuthState();
    const { planTier } = getEnvConfig();
    const snap = rateLimiter.getSnapshot();
    const dailyHardCap = planTier === 'PRIME' ? 90000 : 4400;
    const { entries } = getCachedUniverse();
    const today0929Epoch = getIstDateTimeEpoch(dateKey, 9, 29);

    let syncedTodayCount = 0;
    const staleTargets: string[] = [];
    for (const entry of entries) {
      const m = readManifest(entry.symbol);
      const hasOpening = Boolean(m?.latest_epoch && m.latest_epoch >= today0929Epoch);
      let syncedPostOpenToday = false;
      if (!hasOpening && m?.last_synced_at) {
        const syncedMs = Date.parse(m.last_synced_at);
        if (Number.isFinite(syncedMs)) {
          const parts = epochToIstParts(Math.floor(syncedMs / 1000));
          if (parts.dateKey === dateKey && parts.hour * 60 + parts.minute >= 9 * 60 + 30) {
            syncedPostOpenToday = true;
          }
        }
      }
      if (hasOpening || syncedPostOpenToday) {
        syncedTodayCount += 1;
      } else {
        staleTargets.push(entry.symbol);
      }
    }

    const shouldRun = shouldTriggerLateStartCatchup({
      isWeekday,
      secondOfDayIst,
      hasAuthToken: Boolean(auth.token && auth.status !== 'DISCONNECTED' && auth.status !== 'EXPIRED'),
      jobState: this.state.jobState,
      alreadyTriggeredToday: this.lateCatchupDateKey === dateKey,
      dailyRequestsUsed: snap.daily_requests_used,
      dailyHardCap,
      universeCount: entries.length,
      syncedTodayCount,
    });

    if (!shouldRun || staleTargets.length === 0) {
      return false;
    }

    this.lateCatchupDateKey = dateKey;
    telemetry.log(
      'INFO',
      `Late start detected after 09:30:30 IST — auto-running Delta Sync for ${staleTargets.length} stock(s) to populate today's Screeners 1–3.`,
    );
    this.startSync('delta', staleTargets);
    return true;
  }

  public control(action: SyncControlAction): SyncJobState {
    if (action === 'pause' && this.state.jobState === 'RUNNING') {
      this.state.jobState = 'PAUSED';
      telemetry.log('WARNING', 'Sync queue paused by user.');
    } else if (action === 'resume' && this.state.jobState === 'PAUSED') {
      this.state.jobState = 'RUNNING';
      telemetry.log('INFO', 'Sync queue resumed.');
    } else if (action === 'stop' && this.state.jobState !== 'IDLE') {
      this.state.jobState = 'STOPPING';
      this.state.queue = [];
      this.state.queuedSet.clear();
      telemetry.log('WARNING', 'Stopping sync queue cleanly after current operation...');
    }
    this.notify();
    return this.state.jobState;
  }

  private async runLoop(): Promise<void> {
    try {
      let accessToken: string;
      try {
        accessToken = await ensureValidToken();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Fyers authentication required';
        telemetry.log('ERROR', msg);
        telemetry.recordError({
          symbol: 'AUTH',
          http_status: 401,
          fyers_code: -16,
          message: msg,
          diagnosis: 'No valid Fyers access token available for today.',
          actionable_fix: 'Click "Connect Fyers Account" or configure TOTP Secrets.',
          severity: 'ERROR',
        });
        this.resetToIdle();
        return;
      }

      while (this.state.queue.length > 0) {
        if (this.isStopping()) break;
        while (this.isPaused()) {
          await sleep(400);
          if (this.isStopping()) break;
        }
        if (this.isStopping()) break;

        const symbol = this.state.queue.shift()!;
        this.state.queuedSet.delete(symbol);
        this.state.currentSymbol = symbol;
        this.state.currentChunk = 0;
        this.state.totalChunks = 0;
        this.notify();

        const result = await this.syncSingleStock(symbol, accessToken);
        if (result === 'AUTH_EXPIRED') {
          invalidateToken();
          this.state.queue = [];
          this.state.queuedSet.clear();
          telemetry.log('ERROR', 'Fyers token rejected (-16/-17 / 401). Halting queue for re-authentication.');
          break;
        }

        if (result === 'REFRESH_TOKEN') {
          const auth = getAuthState();
          if (auth.token) accessToken = auth.token;
        }

        this.state.completedCount += 1;
        this.state.currentSymbol = null;
        this.notify();
      }
    } finally {
      const syncedCount = this.state.completedCount;
      clearScreener1HistoryCache();
      clearScreener2MatrixCache();
      clearScreener3DailyCache();
      this.resetToIdle();
      setTimeout(() => {
        try {
          rebuildScreener2Matrix(true);
          rebuildScreener3DailyMatrix(true);
          screener3LiveEngine.refreshBaselines();
          superScreenEngine.hydrateLateStartFromShards();
          if (syncedCount > 0) {
            void superScreenEngine.triggerEodScan();
          }
        } catch {
          // Rebuilt lazily on next dashboard request
        }
      }, 100);
    }
  }

  private resetToIdle(): void {
    this.state.jobState = 'IDLE';
    this.state.mode = null;
    this.state.queue = [];
    this.state.queuedSet.clear();
    this.state.currentSymbol = null;
    this.state.currentChunk = 0;
    this.state.totalChunks = 0;
    this.notify();
  }

  private async syncSingleStock(
    symbol: string,
    accessToken: string,
  ): Promise<'OK' | 'AUTH_EXPIRED' | 'REFRESH_TOKEN'> {
    const { planTier } = getEnvConfig();
    const lookbackDays = getEffectiveLookbackDays(symbol);
    let manifest: StockManifest;
    const existingManifest = readManifest(symbol);
    if (existingManifest) {
      manifest = existingManifest;
    } else {
      manifest = createDefaultManifest(symbol, lookbackDays);
      const recovered = recomputeSymbolBounds(symbol);
      if (recovered.total_candles > 0) {
        manifest.earliest_epoch = recovered.earliest_epoch;
        manifest.latest_epoch = recovered.latest_epoch;
        manifest.total_candles = recovered.total_candles;
      }
    }
    manifest.configured_lookback_days = lookbackDays;

    const targetStartEpoch = computeTargetStartEpoch(lookbackDays, planTier);

    // If full_refetch mode, clear old shards first
    if (this.state.mode === 'full_refetch') {
      clearSymbolShards(symbol);
      manifest.earliest_epoch = null;
      manifest.latest_epoch = null;
      manifest.total_candles = 0;
      manifest.last_error = null;
      telemetry.log('INFO', `Cleared cached shards for full re-fetch.`, symbol);
    } else if (manifest.earliest_epoch !== null && targetStartEpoch > manifest.earliest_epoch + 86400) {
      // Lookback decreased -> trim older shards/candles locally
      const trimmed = trimSymbolBeforeCutoff(symbol, targetStartEpoch);
      manifest.earliest_epoch = trimmed.earliest_epoch;
      manifest.latest_epoch = trimmed.latest_epoch;
      manifest.total_candles = trimmed.total_candles;
      telemetry.log('INFO', `Trimmed shards older than ${lookbackDays}d lookback.`, symbol);
    }

    const ranges: Array<{ from: number; to: number }> = [];
    const backwardGap = computeBackwardExpansionRange(targetStartEpoch, manifest.earliest_epoch);
    if (backwardGap) ranges.push(backwardGap);

    const forwardDelta = computeForwardDeltaRange(manifest.latest_epoch, targetStartEpoch);
    if (forwardDelta) ranges.push(forwardDelta);

    const allChunks = ranges.flatMap((r) => splitDateRangeChunks(r.from, r.to, 100));
    this.state.totalChunks = allChunks.length;

    if (allChunks.length === 0) {
      manifest.last_sync_status =
        manifest.last_sync_status === 'SPLIT_SUSPECTED' ? 'SPLIT_SUSPECTED' : 'SUCCESS';
      manifest.last_synced_at = new Date().toISOString();
      writeManifest(symbol, manifest);
      telemetry.log('INFO', `Already up to date (${manifest.total_candles.toLocaleString()} candles).`, symbol);
      return 'OK';
    }

    let splitFlagged = false;
    let splitReason: string | null = null;

    for (let idx = 0; idx < allChunks.length; idx++) {
      if (this.isStopping()) return 'OK';
      while (this.isPaused()) {
        await sleep(350);
        if (this.isStopping()) return 'OK';
      }

      this.state.currentChunk = idx + 1;
      this.notify();

      let chunkFrom = allChunks[idx].from;
      let chunkTo = allChunks[idx].to;
      let fetchRes: Awaited<ReturnType<SyncEngine['fetchChunkWithRetries']>> | null = null;

      for (let boundaryShift = 0; boundaryShift <= 2; boundaryShift++) {
        const acquired = await rateLimiter.acquireSlot(() => this.state.jobState === 'STOPPING');
        if (!acquired) {
          if (rateLimiter.isDailyQuotaExhausted()) {
            telemetry.log(
              'ERROR',
              'Daily Fyers API quota limit reached. Stopping sync queue to protect account.',
              symbol,
            );
            this.state.jobState = 'STOPPING';
          }
          return 'OK';
        }

        telemetry.log(
          'CHUNK',
          `Fetching chunk ${idx + 1}/${allChunks.length} (${new Date(chunkFrom * 1000).toISOString().slice(0, 10)} → ${new Date(chunkTo * 1000).toISOString().slice(0, 10)})`,
          symbol,
        );

        fetchRes = await this.fetchChunkWithRetries(symbol, chunkFrom, chunkTo, accessToken);
        if (fetchRes.kind !== 'INVALID_INPUT') {
          break;
        }

        // Self-heal HTTP 422 / Code -50 at lookback or server-clock midnight boundaries
        if (boundaryShift < 2) {
          let adjusted = false;
          if (fetchRes.serverDateMs !== null) {
            const serverClampedTo = getClampedRangeToEpoch(fetchRes.serverDateMs);
            if (chunkTo > serverClampedTo && chunkFrom <= serverClampedTo) {
              chunkTo = serverClampedTo;
              adjusted = true;
            }
          }
          if (!adjusted && chunkFrom <= targetStartEpoch + 2 * 86400 && chunkFrom + 86400 <= chunkTo) {
            chunkFrom += 86400;
            adjusted = true;
          }
          if (adjusted) {
            telemetry.log(
              'WARNING',
              `Fyers -50 boundary rejection on chunk ${idx + 1}; adjusting range to ${new Date(chunkFrom * 1000).toISOString().slice(0, 10)} → ${new Date(chunkTo * 1000).toISOString().slice(0, 10)} and retrying.`,
              symbol,
            );
            continue;
          }
        }

        // Exhausted boundary adjustments -> record diagnostic error cleanly
        const diag = diagnoseFyersError(fetchRes.httpStatus, fetchRes.fyersCode, fetchRes.message);
        telemetry.log(
          'ERROR',
          `Fyers API error (${fetchRes.fyersCode ?? fetchRes.httpStatus}): ${fetchRes.message} [range_from=${chunkFrom}, range_to=${chunkTo}]`,
          symbol,
        );
        telemetry.recordError({
          symbol,
          http_status: fetchRes.httpStatus,
          fyers_code: fetchRes.fyersCode,
          message: fetchRes.message,
          diagnosis: diag.diagnosis,
          actionable_fix: diag.actionableFix,
          severity: 'ERROR',
        });
        manifest.last_sync_status = 'ERROR';
        manifest.last_error = fetchRes.message;
        manifest.last_synced_at = new Date().toISOString();
        writeManifest(symbol, manifest);
        return 'OK';
      }

      if (!fetchRes) {
        return 'OK';
      }
      if (fetchRes.kind === 'AUTH_EXPIRED') {
        manifest.last_sync_status = 'ERROR';
        manifest.last_error = fetchRes.message;
        writeManifest(symbol, manifest);
        return 'AUTH_EXPIRED';
      }
      if (fetchRes.kind === 'ERROR') {
        manifest.last_sync_status = 'ERROR';
        manifest.last_error = fetchRes.message;
        manifest.last_synced_at = new Date().toISOString();
        writeManifest(symbol, manifest);
        return 'OK';
      }
      if (fetchRes.kind !== 'OK') {
        return 'OK';
      }

      const validCandles = fetchRes.candles.filter((c) => isRegularNseSessionCandle(c[0]));
      if (validCandles.length > 0) {
        // Determine prior close from latest shard for split check
        let prevClose: number | null = null;
        const files = listMonthlyShardFiles(symbol);
        if (files.length > 0) {
          const lastShard = readMonthlyShard(symbol, files[files.length - 1].replace('.json', ''));
          if (lastShard.length > 0) {
            prevClose = lastShard[lastShard.length - 1][4];
          }
        }

        const anomaly = detectSplitAnomaly(validCandles, prevClose);
        if (anomaly.suspected) {
          splitFlagged = true;
          splitReason = `>25% overnight jump on ${anomaly.dateKey} (${anomaly.prevClose} → ${anomaly.nextOpen}). Possible corporate action/split.`;
          telemetry.log('WARNING', splitReason, symbol);
          telemetry.recordError({
            symbol,
            http_status: 200,
            fyers_code: null,
            message: splitReason,
            diagnosis: 'Detected an abrupt >25% gap between previous close and next 09:15 open.',
            actionable_fix: 'Click "Force Re-Fetch" on this stock to pull clean split-adjusted candles.',
            severity: 'WARNING',
          });
        }

        const bounds = upsertCandlesIntoShards(symbol, validCandles);
        manifest.earliest_epoch = bounds.earliest_epoch;
        manifest.latest_epoch = bounds.latest_epoch;
        manifest.total_candles = bounds.total_candles;
        manifest.last_synced_at = new Date().toISOString();
        writeManifest(symbol, manifest);
      }
    }

    if (splitFlagged) {
      manifest.last_sync_status = 'SPLIT_SUSPECTED';
      manifest.last_error = splitReason;
    } else {
      manifest.last_sync_status = 'SUCCESS';
      manifest.last_error = null;
      telemetry.clearSymbolErrors(symbol);
    }
    manifest.last_synced_at = new Date().toISOString();
    writeManifest(symbol, manifest);
    telemetry.log(
      splitFlagged ? 'WARNING' : 'SUCCESS',
      `Sync finished (${manifest.total_candles.toLocaleString()} total 1m candles).`,
      symbol,
    );
    return 'OK';
  }

  private async fetchChunkWithRetries(
    symbol: string,
    rangeFrom: number,
    rangeTo: number,
    accessToken: string,
  ): Promise<
    | { kind: 'OK'; candles: CandleTuple[] }
    | { kind: 'AUTH_EXPIRED'; message: string }
    | {
        kind: 'INVALID_INPUT';
        httpStatus: number;
        fyersCode: number | null;
        message: string;
        serverDateMs: number | null;
      }
    | { kind: 'ERROR'; message: string }
  > {
    const { appId } = getEnvConfig();
    const backoffDelaysMs = [2000, 5000, 15000];

    for (let attempt = 0; attempt <= 3; attempt++) {
      if (this.state.jobState === 'STOPPING') {
        return { kind: 'ERROR', message: 'Sync stopped by user' };
      }

      const url = new URL(FYERS_HISTORY_URL);
      url.searchParams.set('symbol', symbol);
      url.searchParams.set('resolution', '1');
      url.searchParams.set('date_format', '0');
      url.searchParams.set('range_from', String(rangeFrom));
      url.searchParams.set('range_to', String(rangeTo));
      url.searchParams.set('cont_flag', '1');

      try {
        const resp = await fetch(url.toString(), {
          method: 'GET',
          headers: {
            Authorization: `${appId}:${accessToken}`,
          },
          signal: AbortSignal.timeout(20_000),
        });

        const dateHdr = resp.headers.get('date');
        const parsedServerDate = dateHdr ? Date.parse(dateHdr) : Number.NaN;
        const serverDateMs = Number.isFinite(parsedServerDate) ? parsedServerDate : null;

        let body: {
          s?: string;
          code?: number;
          message?: string;
          candles?: CandleTuple[];
        } = {};
        try {
          body = (await resp.json()) as typeof body;
        } catch {
          body = {};
        }

        const fyersCode = typeof body.code === 'number' ? body.code : null;
        const msg = body.message || `HTTP ${resp.status}`;

        // Token expired / unauthorized -> halt immediately
        if (resp.status === 401 || fyersCode === -16 || fyersCode === -17) {
          const diag = diagnoseFyersError(resp.status, fyersCode, msg);
          telemetry.recordError({
            symbol,
            http_status: resp.status,
            fyers_code: fyersCode,
            message: msg,
            diagnosis: diag.diagnosis,
            actionable_fix: diag.actionableFix,
            severity: 'ERROR',
          });
          return { kind: 'AUTH_EXPIRED', message: msg };
        }

        // Rate limit -> 60s pause + exponential retry
        if (resp.status === 429 || fyersCode === -429 || fyersCode === -360) {
          const pauseSec = 60 * Math.pow(2, attempt);
          rateLimiter.triggerBackoff(pauseSec, `HTTP ${resp.status} / Code ${fyersCode ?? -429} on ${symbol}`);
          telemetry.log('RATE-LIMIT', `Fyers rate limit hit (${msg}). Pausing queue for ${pauseSec}s...`, symbol);
          if (attempt < 3) {
            await sleep(pauseSec * 1000);
            continue;
          }
          const diag = diagnoseFyersError(resp.status, fyersCode, msg);
          telemetry.recordError({
            symbol,
            http_status: resp.status,
            fyers_code: fyersCode,
            message: msg,
            diagnosis: diag.diagnosis,
            actionable_fix: diag.actionableFix,
            severity: 'ERROR',
          });
          return { kind: 'ERROR', message: msg };
        }

        // 5xx -> retry 2s, 5s, 15s
        if (resp.status >= 500) {
          if (attempt < 3) {
            const waitMs = backoffDelaysMs[attempt] ?? 15000;
            telemetry.log('WARNING', `Server ${resp.status} for ${symbol}. Retrying in ${waitMs / 1000}s...`, symbol);
            await sleep(waitMs);
            continue;
          }
          const diag = diagnoseFyersError(resp.status, fyersCode, msg);
          telemetry.recordError({
            symbol,
            http_status: resp.status,
            fyers_code: fyersCode,
            message: msg,
            diagnosis: diag.diagnosis,
            actionable_fix: diag.actionableFix,
            severity: 'ERROR',
          });
          return { kind: 'ERROR', message: msg };
        }

        // No data for range is normal on holidays/newly listed
        if (body.s === 'no_data') {
          return { kind: 'OK', candles: [] };
        }

        // Invalid input (422 / -50) -> let caller clamp/adjust boundary before failing
        if (resp.status === 422 || fyersCode === -50) {
          return {
            kind: 'INVALID_INPUT',
            httpStatus: resp.status,
            fyersCode,
            message: msg,
            serverDateMs,
          };
        }

        if (!resp.ok || body.s !== 'ok') {
          const diag = diagnoseFyersError(resp.status, fyersCode, msg);
          telemetry.log('ERROR', `Fyers API error (${fyersCode ?? resp.status}): ${msg}`, symbol);
          telemetry.recordError({
            symbol,
            http_status: resp.status,
            fyers_code: fyersCode,
            message: msg,
            diagnosis: diag.diagnosis,
            actionable_fix: diag.actionableFix,
            severity: 'ERROR',
          });
          return { kind: 'ERROR', message: msg };
        }

        return {
          kind: 'OK',
          candles: Array.isArray(body.candles) ? body.candles : [],
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error';
        if (attempt < 3) {
          const waitMs = backoffDelaysMs[attempt] ?? 15000;
          telemetry.log('WARNING', `Network timeout/error (${msg}). Retrying in ${waitMs / 1000}s...`, symbol);
          await sleep(waitMs);
          continue;
        }
        const diag = diagnoseFyersError(null, null, msg);
        telemetry.log('ERROR', `Failed after 3 retries: ${msg}`, symbol);
        telemetry.recordError({
          symbol,
          http_status: null,
          fyers_code: null,
          message: msg,
          diagnosis: diag.diagnosis,
          actionable_fix: diag.actionableFix,
          severity: 'ERROR',
        });
        return { kind: 'ERROR', message: msg };
      }
    }

    return { kind: 'ERROR', message: 'Exhausted retries' };
  }
}

export const syncEngine = new SyncEngine();
