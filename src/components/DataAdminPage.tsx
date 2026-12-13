import React from 'react';
import { Pause, Play, Square } from 'lucide-react';
import type {
  ConsoleLogEvent,
  DiagnosticErrorEntry,
  StockRowView,
  SystemStatusPayload,
} from '../types';
import { ConnectionStrip } from './TopBar';
import { KpiStrip } from './KpiStrip';
import { StockTableSection } from './StockTableSection';
import { ActivityDrawer } from './ActivityDrawer';

interface DataAdminPageProps {
  status: SystemStatusPayload | null;
  stocks: StockRowView[];
  globalLookbackDays: number;
  statusFilter: string;
  setStatusFilter: (filter: string) => void;
  sectorFilterLabel?: string | null;
  sectorUnderlyings?: Set<string> | null;
  inspectedSymbol?: string | null;
  logs: ConsoleLogEvent[];
  errors: DiagnosticErrorEntry[];
  bannerNotice: { type: 'info' | 'error' | 'success'; text: string } | null;
  setBannerNotice: (val: null) => void;
  connectingOAuth: boolean;
  runningTotp: boolean;
  refreshingUniverse: boolean;
  copiedCallback: boolean;
  theme: 'light' | 'dark';
  onCopyCallback: () => void;
  onConnectOAuth: () => void;
  onTotpRefresh: () => void;
  onDisconnect: () => void;
  onRefreshUniverse: () => void;
  onSyncAll: () => void;
  onControlSync: (action: 'pause' | 'resume' | 'stop') => void;
  onApplyGlobalLookback: (days: number, applyToAll: boolean) => Promise<void>;
  onUpdateStockLookback: (symbol: string, days: number | null) => Promise<void>;
  onStartSync: (mode: 'delta' | 'full_refetch' | 'retry_errors', symbols?: string[]) => Promise<void>;
  onClearErrors: () => Promise<void>;
}

export const DataAdminPage: React.FC<DataAdminPageProps> = ({
  status,
  stocks,
  globalLookbackDays,
  statusFilter,
  setStatusFilter,
  sectorFilterLabel,
  sectorUnderlyings,
  inspectedSymbol,
  logs,
  errors,
  bannerNotice,
  setBannerNotice,
  connectingOAuth,
  runningTotp,
  refreshingUniverse,
  copiedCallback,
  theme,
  onCopyCallback,
  onConnectOAuth,
  onTotpRefresh,
  onDisconnect,
  onRefreshUniverse,
  onSyncAll,
  onControlSync,
  onApplyGlobalLookback,
  onUpdateStockLookback,
  onStartSync,
  onClearErrors,
}) => {
  const jobState = status?.sync.job_state ?? 'IDLE';

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-7 px-4 py-7 sm:px-6 lg:px-8 lg:py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--accent-primary)' }}>
            Admin Panel · Phase-1 Pipeline
          </span>
          <h1 className="font-display text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Fyers 1m Data Engine &amp; Universe Sync
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Manage Fyers authentication, sync NSE F&amp;O 1-minute historical shards, and inspect live engine telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {jobState === 'RUNNING' ? (
            <button
              type="button"
              onClick={() => onControlSync('pause')}
              className="md-btn md-btn-tonal"
            >
              <Pause className="h-4 w-4" />
              <span>Pause Sync</span>
            </button>
          ) : jobState === 'PAUSED' ? (
            <button
              type="button"
              onClick={() => onControlSync('resume')}
              className="md-btn md-btn-filled"
            >
              <Play className="h-4 w-4" />
              <span>Resume Sync</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSyncAll}
              disabled={!status || status.counts.total === 0}
              className="md-btn md-btn-filled"
            >
              <Play className="h-4 w-4" />
              <span>Sync All F&amp;O Stocks</span>
            </button>
          )}

          {(jobState === 'RUNNING' || jobState === 'PAUSED') && (
            <button
              type="button"
              onClick={() => onControlSync('stop')}
              className="md-btn md-btn-danger-tonal"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Stop Sync</span>
            </button>
          )}
        </div>
      </div>

      <ConnectionStrip
        status={status}
        connectingOAuth={connectingOAuth}
        runningTotp={runningTotp}
        refreshingUniverse={refreshingUniverse}
        copiedCallback={copiedCallback}
        onCopyCallback={onCopyCallback}
        onConnectOAuth={onConnectOAuth}
        onTotpRefresh={onTotpRefresh}
        onDisconnect={onDisconnect}
        onRefreshUniverse={onRefreshUniverse}
      />

      {bannerNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-4 rounded-xl border px-5 py-3.5 text-sm"
          style={{
            backgroundColor:
              bannerNotice.type === 'error'
                ? 'var(--status-error-bg)'
                : bannerNotice.type === 'success'
                  ? 'var(--status-success-bg)'
                  : 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color:
              bannerNotice.type === 'error'
                ? 'var(--status-error)'
                : bannerNotice.type === 'success'
                  ? 'var(--status-success)'
                  : 'var(--text-primary)',
          }}
        >
          <span>{bannerNotice.text}</span>
          <button
            type="button"
            onClick={() => setBannerNotice(null)}
            className="text-xs font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <KpiStrip status={status} onFilterByStatus={(filter) => setStatusFilter(filter)} />

      <StockTableSection
        stocks={stocks}
        globalLookbackDays={globalLookbackDays}
        lookbackCapDays={status?.lookback_cap_days ?? 365}
        statusFilter={statusFilter}
        sectorFilterLabel={sectorFilterLabel}
        sectorUnderlyings={sectorUnderlyings}
        inspectedSymbol={inspectedSymbol}
        onStatusFilterChange={setStatusFilter}
        onApplyGlobalLookback={onApplyGlobalLookback}
        onUpdateStockLookback={onUpdateStockLookback}
        onSyncStock={(symbol, mode) => onStartSync(mode, [symbol])}
        onRefreshUniverse={onRefreshUniverse}
        theme={theme}
      />

      <ActivityDrawer
        logs={logs}
        errors={errors}
        onRetryFailed={() => onStartSync('retry_errors')}
        onClearErrors={onClearErrors}
      />
    </div>
  );
};
