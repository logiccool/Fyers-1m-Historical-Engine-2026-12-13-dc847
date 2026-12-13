import React from 'react';
import type { SystemStatusPayload } from '../types';
import { formatBytes, formatCompactNumber, formatEta } from '../lib/formatters';

interface KpiStripProps {
  status: SystemStatusPayload | null;
  onFilterByStatus: (filter: 'SPLIT_WARN' | 'ERROR') => void;
}

export const KpiStrip: React.FC<KpiStripProps> = ({ status, onFilterByStatus }) => {
  const totalStocks = status?.counts.total ?? 0;
  const syncedStocks = status?.counts.synced ?? 0;
  const coveragePct = totalStocks > 0 ? Math.round((syncedStocks / totalStocks) * 100) : 0;

  const rpm = status?.rate_limiter.requests_last_min ?? 0;
  const rpmCap = status?.rate_limiter.max_per_min ?? 45;
  const dailyUsed = status?.rate_limiter.daily_requests_used ?? 0;
  const dailyLimit = status?.rate_limiter.daily_quota_limit ?? 5000;
  const rpmPct = rpmCap > 0 ? Math.min(100, Math.round((rpm / rpmCap) * 100)) : 0;

  const totalBytes = status?.storage.total_bytes ?? 0;
  const totalCandles = status?.storage.total_candles ?? 0;
  const activeSymbols = status?.storage.active_symbols ?? 0;
  const archivedSymbols = status?.storage.archived_symbols ?? 0;

  const warnings = status?.counts.warnings ?? 0;
  const errors = status?.counts.errors ?? 0;

  const sync = status?.sync;
  const isActive = sync?.job_state === 'RUNNING' || sync?.job_state === 'PAUSED';

  return (
    <section
      id="overview"
      aria-label="Operational Telemetry"
      className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4"
    >
      {/* Card 1: Universe Coverage */}
      <div className="surface-card flex flex-col justify-between gap-4 p-6">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
            Universe Coverage
          </span>
          <span
            className="font-mono text-xs tabular-nums"
            style={{ color: 'var(--text-secondary)' }}
          >
            {coveragePct}%
          </span>
        </div>

        <div className="font-display text-2xl font-bold tabular-nums">
          {syncedStocks}{' '}
          <span className="text-base font-normal" style={{ color: 'var(--text-secondary)' }}>
            / {totalStocks} Stocks Synced
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <div
            className="h-2 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--bg-surface-elevated)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${coveragePct}%`,
                backgroundColor: 'var(--accent-primary)',
              }}
            />
          </div>
          <div className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
            {isActive && sync
              ? `${sync.current_symbol ?? 'Preparing'} (${sync.completed_in_queue}/${sync.total_in_queue}) · ${formatEta(sync.eta_seconds)}`
              : totalStocks === 0
                ? 'Click Refresh F&O Universe to load stocks'
                : 'Ready for delta sync'}
          </div>
        </div>
      </div>

      {/* Card 2: API Rate Monitor */}
      <div className="surface-card flex flex-col justify-between gap-4 p-6">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
            API Rate Monitor
          </span>
          <span className="font-mono text-xs" style={{ color: 'var(--text-secondary)' }}>
            {status?.plan_tier ?? 'STANDARD'}
          </span>
        </div>

        <div className="font-display text-2xl font-bold tabular-nums">
          {rpm}{' '}
          <span className="text-base font-normal" style={{ color: 'var(--text-secondary)' }}>
            / {rpmCap} req/min
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <div
            className="h-2 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--bg-surface-elevated)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${rpmPct}%`,
                backgroundColor:
                  status?.rate_limiter.backoff_until_epoch
                    ? 'var(--status-warning)'
                    : 'var(--status-success)',
              }}
            />
          </div>
          <div className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
            {status?.rate_limiter.backoff_until_epoch
              ? `Rate-limit pause active (${status.rate_limiter.backoff_reason})`
              : `Daily Quota: ${dailyUsed.toLocaleString()} / ${dailyLimit.toLocaleString()}`}
          </div>
        </div>
      </div>

      {/* Card 3: Local Storage Footprint */}
      <div className="surface-card flex flex-col justify-between gap-4 p-6">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
            Local Storage Footprint
          </span>
          <span className="font-mono text-xs" style={{ color: 'var(--text-secondary)' }}>
            1m JSON
          </span>
        </div>

        <div className="font-display text-2xl font-bold tabular-nums">
          {formatBytes(totalBytes)}
        </div>

        <div
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span>{formatCompactNumber(totalCandles)} 1m candles</span>
          <span aria-hidden="true">·</span>
          <span>{activeSymbols} active</span>
          <span aria-hidden="true">·</span>
          <span>{archivedSymbols} archived</span>
        </div>
      </div>

      {/* Card 4: Health & Error Counter */}
      <div className="surface-card flex flex-col justify-between gap-4 p-6">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
            Health &amp; Anomalies
          </span>
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Click to filter
          </span>
        </div>

        <div className="flex items-baseline gap-6">
          <button
            type="button"
            onClick={() => onFilterByStatus('SPLIT_WARN')}
            className="text-left transition-opacity hover:opacity-80 cursor-pointer"
          >
            <div
              className="font-display text-2xl font-bold tabular-nums"
              style={{ color: warnings > 0 ? 'var(--status-warning)' : 'var(--text-primary)' }}
            >
              {warnings}
            </div>
            <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Split Warnings
            </div>
          </button>

          <button
            type="button"
            onClick={() => onFilterByStatus('ERROR')}
            className="text-left transition-opacity hover:opacity-80 cursor-pointer"
          >
            <div
              className="font-display text-2xl font-bold tabular-nums"
              style={{ color: errors > 0 ? 'var(--status-error)' : 'var(--text-primary)' }}
            >
              {errors}
            </div>
            <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Sync Errors
            </div>
          </button>
        </div>

        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {warnings === 0 && errors === 0
            ? 'All monitored shards nominal'
            : 'Inspect Error & Anomaly drawer below'}
        </div>
      </div>
    </section>
  );
};
