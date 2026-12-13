import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Play,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import type { StockRowView, StockSyncStatus } from '../types';
import { formatBytes, formatEpochIstDate } from '../lib/formatters';
import { buildFyersChartTitle, buildFyersChartUrl } from '../lib/fyersChartUrl';

interface StockTableSectionProps {
  stocks: StockRowView[];
  globalLookbackDays: number;
  lookbackCapDays: number;
  statusFilter: string;
  sectorFilterLabel?: string | null;
  sectorUnderlyings?: Set<string> | null;
  inspectedSymbol?: string | null;
  theme: 'light' | 'dark';
  onStatusFilterChange: (val: string) => void;
  onApplyGlobalLookback: (days: number, applyToAll: boolean) => Promise<void>;
  onUpdateStockLookback: (symbol: string, days: number | null) => Promise<void>;
  onSyncStock: (symbol: string, mode: 'delta' | 'full_refetch') => Promise<void>;
  onRefreshUniverse: () => void;
}

const PRESET_DAYS = [30, 90, 180, 365];

function StatusBadge({ status, currentChunk, totalChunks }: {
  status: StockSyncStatus;
  currentChunk?: number;
  totalChunks?: number;
}) {
  let label: string = status;
  let color = 'var(--text-secondary)';
  let bg = 'var(--bg-surface-elevated)';

  if (status === 'SYNCED') {
    label = 'SYNCED';
    color = 'var(--status-success)';
    bg = 'var(--status-success-bg)';
  } else if (status === 'SYNCING') {
    label = totalChunks ? `SYNCING ${currentChunk ?? 1}/${totalChunks}` : 'SYNCING...';
    color = 'var(--accent-primary)';
    bg = 'color-mix(in srgb, var(--accent-primary) 12%, transparent)';
  } else if (status === 'QUEUED') {
    label = 'QUEUED';
    color = 'var(--accent-primary)';
    bg = 'color-mix(in srgb, var(--accent-primary) 10%, transparent)';
  } else if (status === 'SPLIT_WARN') {
    label = 'SPLIT_WARN';
    color = 'var(--status-warning)';
    bg = 'var(--status-warning-bg)';
  } else if (status === 'ERROR') {
    label = 'ERROR';
    color = 'var(--status-error)';
    bg = 'var(--status-error-bg)';
  }

  return (
    <span
      className="inline-flex items-center rounded-md px-2.5 py-1 font-mono text-xs font-semibold whitespace-nowrap"
      style={{ color, backgroundColor: bg }}
    >
      {label}
    </span>
  );
}

export const StockTableSection: React.FC<StockTableSectionProps> = ({
  stocks,
  globalLookbackDays,
  lookbackCapDays,
  statusFilter,
  sectorFilterLabel,
  sectorUnderlyings,
  inspectedSymbol,
  theme,
  onStatusFilterChange,
  onApplyGlobalLookback,
  onUpdateStockLookback,
  onSyncStock,
  onRefreshUniverse,
}) => {
  const [globalDraft, setGlobalDraft] = useState(String(globalLookbackDays));
  const [searchQuery, setSearchQuery] = useState('');
  const [rowsPerPage, setRowsPerPage] = useState<25 | 50>(25);
  const [page, setPage] = useState(1);
  const [rowDrafts, setRowDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    setGlobalDraft(String(globalLookbackDays));
  }, [globalLookbackDays]);

  const filteredStocks = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    return stocks.filter((row) => {
      if (sectorUnderlyings && !sectorUnderlyings.has(row.underlying.toUpperCase())) {
        return false;
      }
      if (inspectedSymbol && row.underlying.toUpperCase() !== inspectedSymbol.toUpperCase()) {
        return false;
      }
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'PENDING') {
          if (row.status !== 'PENDING' && row.status !== 'QUEUED' && row.status !== 'SYNCING') {
            return false;
          }
        } else if (row.status !== statusFilter) {
          return false;
        }
      }
      if (q) {
        return (
          row.underlying.toUpperCase().includes(q) ||
          row.symbol.toUpperCase().includes(q) ||
          row.name.toUpperCase().includes(q)
        );
      }
      return true;
    });
  }, [stocks, sectorUnderlyings, inspectedSymbol, statusFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredStocks.length / rowsPerPage));
  const safePage = Math.min(page, totalPages);
  const pagedStocks = filteredStocks.slice(
    (safePage - 1) * rowsPerPage,
    safePage * rowsPerPage,
  );

  useEffect(() => {
    setPage(1);
  }, [searchQuery, statusFilter, rowsPerPage, sectorUnderlyings, inspectedSymbol]);

  const commitGlobal = async (applyToAll: boolean) => {
    const parsed = Number.parseInt(globalDraft, 10);
    if (!Number.isFinite(parsed) || parsed < 1) return;
    const clamped = Math.min(parsed, lookbackCapDays);
    setGlobalDraft(String(clamped));
    await onApplyGlobalLookback(clamped, applyToAll);
  };

  const commitStockDraft = async (row: StockRowView) => {
    const raw = rowDrafts[row.symbol];
    if (raw === undefined) return;
    const parsed = Number.parseInt(raw, 10);
    setRowDrafts((prev) => {
      const next = { ...prev };
      delete next[row.symbol];
      return next;
    });
    if (!Number.isFinite(parsed) || parsed < 1) return;
    const clamped = Math.min(parsed, lookbackCapDays);
    if (clamped !== row.configured_lookback_days) {
      await onUpdateStockLookback(row.symbol, clamped);
    }
  };

  return (
    <section id="universe" className="surface-card overflow-hidden">
      {/* Control Toolbar */}
      <div
        className="flex flex-col gap-6 border-b p-6"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
          {/* Left: Global Lookback Controls */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="md-field-outlined has-trailing w-48">
              <input
                id="global-lookback-input"
                type="number"
                min={1}
                max={lookbackCapDays}
                placeholder=" "
                value={globalDraft}
                onChange={(e) => setGlobalDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void commitGlobal(false);
                }}
              />
              <label htmlFor="global-lookback-input">Global Lookback</label>
              <span className="md-field-trailing font-mono">days</span>
            </div>

            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Lookback presets">
              {PRESET_DAYS.filter((d) => d <= lookbackCapDays).map((preset) => {
                const isSelected = Number(globalDraft) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setGlobalDraft(String(preset));
                      void onApplyGlobalLookback(preset, false);
                    }}
                    className={`md-chip ${isSelected ? 'is-selected' : ''}`}
                  >
                    {isSelected && <Check className="h-3.5 w-3.5" />}
                    <span>{preset}D</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => void commitGlobal(true)}
              className="md-btn md-btn-tonal md-btn-compact"
            >
              Apply to All
            </button>
          </div>

          {/* Right: Search & Filters */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="md-field-outlined w-56">
              <input
                id="search-ticker-input"
                type="text"
                placeholder=" "
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <label htmlFor="search-ticker-input">Search Ticker</label>
            </div>

            <div className="md-select-outlined w-44">
              <select
                id="status-filter-select"
                value={statusFilter}
                onChange={(e) => onStatusFilterChange(e.target.value)}
              >
                <option value="ALL">All ({stocks.length})</option>
                <option value="SYNCED">Synced</option>
                <option value="PENDING">Pending / Queued</option>
                <option value="SPLIT_WARN">Split Warnings</option>
                <option value="ERROR">Errors</option>
              </select>
              <label htmlFor="status-filter-select">Status Filter</label>
              <ChevronDown className="md-select-chevron h-4 w-4" />
            </div>

            <div className="md-select-outlined w-36">
              <select
                id="rows-per-page-select"
                value={rowsPerPage}
                onChange={(e) => setRowsPerPage(Number(e.target.value) === 50 ? 50 : 25)}
              >
                <option value={25}>25 rows</option>
                <option value={50}>50 rows</option>
              </select>
              <label htmlFor="rows-per-page-select">Rows Per Page</label>
              <ChevronDown className="md-select-chevron h-4 w-4" />
            </div>
          </div>
        </div>
      </div>

      {/* Data Table */}
      {stocks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-4 px-6 py-16 text-center">
          <div className="font-display text-lg font-semibold">
            No F&amp;O Stocks Loaded Yet
          </div>
          <p className="max-w-md text-sm" style={{ color: 'var(--text-secondary)' }}>
            Download the latest NSE Equity Futures and Cash symbol master CSVs from Fyers to
            populate all active F&amp;O stocks.
          </p>
          <button
            type="button"
            onClick={onRefreshUniverse}
            className="md-btn md-btn-filled"
          >
            Refresh F&amp;O Universe
          </button>
        </div>
      ) : filteredStocks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
          <div className="font-display text-base font-semibold">
            No matching stocks found
            {sectorFilterLabel ? ` in ${sectorFilterLabel}` : ''}
            {inspectedSymbol ? ` (${inspectedSymbol})` : ''}
          </div>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Adjust your ticker search, clear the Market Context filter, or reset the status filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              onStatusFilterChange('ALL');
            }}
            className="md-btn md-btn-outlined md-btn-compact"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr
                className="border-b text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--bg-surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <th className="py-3.5 px-5">Symbol</th>
                <th className="py-3.5 px-5 text-right">Lookback (Days)</th>
                <th className="py-3.5 px-5">Date Coverage</th>
                <th className="py-3.5 px-5 text-right">1m Candles &amp; Size</th>
                <th className="py-3.5 px-5">Status</th>
                <th className="py-3.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedStocks.map((row) => {
                const draftValue =
                  rowDrafts[row.symbol] ?? String(row.configured_lookback_days);

                return (
                  <tr
                    key={row.symbol}
                    className="border-b transition-colors hover:bg-[var(--bg-surface-elevated)]/50"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <td className="py-3.5 px-5">
                      <a
                        href={buildFyersChartUrl({ symbol: row.symbol, theme })}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={buildFyersChartTitle(row.symbol)}
                        className="group inline-flex flex-col text-left focus:outline-none"
                      >
                        <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold group-hover:underline underline-offset-4 transition-colors group-hover:text-[var(--accent-primary)]">
                          <span>{row.symbol}</span>
                          <ExternalLink className="h-3 w-3 opacity-50 transition-opacity group-hover:opacity-100" />
                        </span>
                        <span
                          className="mt-0.5 text-xs truncate max-w-[260px] transition-colors group-hover:text-[var(--accent-primary)]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {row.name} · Lot {row.lot_size}
                        </span>
                      </a>
                    </td>

                    <td className="py-3.5 px-5">
                      <div className="flex items-center justify-end gap-2">
                        <div className="md-field-outlined md-field-compact has-trailing w-32">
                          <input
                            aria-label={`Lookback days for ${row.underlying}`}
                            type="number"
                            min={1}
                            max={lookbackCapDays}
                            placeholder=" "
                            className="text-right font-mono tabular-nums"
                            value={draftValue}
                            onChange={(e) =>
                              setRowDrafts((prev) => ({
                                ...prev,
                                [row.symbol]: e.target.value,
                              }))
                            }
                            onBlur={() => void commitStockDraft(row)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                          />
                          <label>{row.is_custom_lookback ? 'Custom' : 'Default'}</label>
                          <span className="md-field-trailing font-mono">d</span>
                        </div>

                        {row.is_custom_lookback && (
                          <button
                            type="button"
                            onClick={() => void onUpdateStockLookback(row.symbol, null)}
                            aria-label={`Reset ${row.underlying} lookback to global default`}
                            title="Reset to global default"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-surface-elevated)]"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-5 font-mono text-xs whitespace-nowrap">
                      {row.earliest_epoch && row.latest_epoch ? (
                        <span>
                          {formatEpochIstDate(row.earliest_epoch)} →{' '}
                          {formatEpochIstDate(row.latest_epoch)}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-secondary)' }}>Not fetched</span>
                      )}
                    </td>

                    <td className="py-3.5 px-5 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      <span>{row.total_candles.toLocaleString()} bars</span>
                      <span className="mx-1.5" style={{ color: 'var(--text-secondary)' }}>
                        ·
                      </span>
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {formatBytes(row.disk_bytes)}
                      </span>
                    </td>

                    <td className="py-3.5 px-5">
                      <StatusBadge
                        status={row.status}
                        currentChunk={row.current_chunk}
                        totalChunks={row.total_chunks}
                      />
                    </td>

                    <td className="py-3.5 px-5">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void onSyncStock(row.symbol, 'delta')}
                          className="md-btn md-btn-tonal md-btn-compact"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>Sync Now</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onSyncStock(row.symbol, 'full_refetch')}
                          className="md-btn md-btn-outlined md-btn-compact"
                          title="Clear shards and re-download full history"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          <span>Force Re-Fetch</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination Footer */}
      {filteredStocks.length > 0 && (
        <div
          className="flex flex-wrap items-center justify-between gap-4 border-t px-6 py-4 text-sm"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <span className="font-mono text-xs tabular-nums">
            Showing {(safePage - 1) * rowsPerPage + 1}–
            {Math.min(safePage * rowsPerPage, filteredStocks.length)} of {filteredStocks.length}{' '}
            stocks
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="md-btn md-btn-outlined md-btn-compact"
              aria-label="Previous page"
            >
              <ChevronLeft className="h-4 w-4" />
              <span>Previous</span>
            </button>
            <span className="px-2 font-mono text-xs tabular-nums">
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="md-btn md-btn-outlined md-btn-compact"
              aria-label="Next page"
            >
              <span>Next</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
