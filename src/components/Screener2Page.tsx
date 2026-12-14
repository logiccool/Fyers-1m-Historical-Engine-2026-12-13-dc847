import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type { Screener2DailyChartPoint, Screener2DashboardPayload } from '../types';
import { formatInr, formatSignedPct, formatVolume } from '../lib/formatters';
import { buildFyersChartTitle, buildFyersChartUrl } from '../lib/fyersChartUrl';

interface Screener2PageProps {
  data: Screener2DashboardPayload | null;
  loading: boolean;
  updatingThreshold: boolean;
  recomputing: boolean;
  selectedDays: number;
  minTurnoverCr: number;
  recentFlashIds: string[];
  sectorFilterLabel?: string | null;
  sectorUnderlyings?: Set<string> | null;
  inspectedSymbol?: string | null;
  theme: 'light' | 'dark';
  onApplyThreshold: (valCr: number) => void;
  onChangeDays: (days: number) => void;
  onRecompute: () => void;
}

const LOOKBACK_PRESETS = [
  { days: 30, label: '1M (30D)' },
  { days: 90, label: '3M (90D)' },
  { days: 180, label: '6M (180D)' },
  { days: 365, label: '1Y (365D)' },
];

const TURNOVER_PRESETS = [
  { value: 10, label: '₹10 Cr' },
  { value: 20, label: '₹20 Cr (Default)' },
  { value: 35, label: '₹35 Cr' },
  { value: 50, label: '₹50 Cr' },
  { value: 100, label: '₹100 Cr' },
];

export const Screener2Page: React.FC<Screener2PageProps> = ({
  data,
  loading,
  updatingThreshold,
  recomputing,
  selectedDays,
  minTurnoverCr,
  recentFlashIds,
  sectorFilterLabel,
  sectorUnderlyings,
  inspectedSymbol,
  theme,
  onApplyThreshold,
  onChangeDays,
  onRecompute,
}) => {
  const [thresholdInput, setThresholdInput] = useState<string>(String(minTurnoverCr));
  const [thresholdError, setThresholdError] = useState<string | null>(null);
  const [sessionBiasFilter, setSessionBiasFilter] = useState<'ALL' | 'BULLISH' | 'BEARISH'>('ALL');
  const [showApproaching, setShowApproaching] = useState(false);
  const [showAllSession, setShowAllSession] = useState(false);

  // Backtest Zone B filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [hoveredBar, setHoveredBar] = useState<Screener2DailyChartPoint | null>(null);
  const [page, setPage] = useState(1);
  const rowsPerPage = 25;

  useEffect(() => {
    setThresholdInput(String(minTurnoverCr));
  }, [minTurnoverCr]);

  const activeThreshold = data?.min_turnover_cr ?? minTurnoverCr;
  const latestSession = data?.latest_session;
  const backtest = data?.backtest_history;

  const sessionMatches = useMemo(() => {
    const raw = latestSession?.matches ?? [];
    return raw.filter((m) => {
      const u = m.underlying.toUpperCase();
      if (sectorUnderlyings && !sectorUnderlyings.has(u)) return false;
      if (inspectedSymbol && u !== inspectedSymbol.toUpperCase()) return false;
      return true;
    });
  }, [latestSession?.matches, sectorUnderlyings, inspectedSymbol]);

  const filteredSessionMatches = useMemo(() => {
    if (sessionBiasFilter === 'ALL') return sessionMatches;
    return sessionMatches.filter((m) => m.bias === sessionBiasFilter);
  }, [sessionMatches, sessionBiasFilter]);

  const DEFAULT_SESSION_PREVIEW = 15;
  const visibleSessionMatches = useMemo(() => {
    if (showAllSession || filteredSessionMatches.length <= DEFAULT_SESSION_PREVIEW) {
      return filteredSessionMatches;
    }
    return filteredSessionMatches.slice(0, DEFAULT_SESSION_PREVIEW);
  }, [filteredSessionMatches, showAllSession]);

  const bullishSessionCount = useMemo(
    () => sessionMatches.filter((m) => m.bias === 'BULLISH').length,
    [sessionMatches],
  );
  const bearishSessionCount = sessionMatches.length - bullishSessionCount;

  const filteredHistoryEvents = useMemo(() => {
    const events = backtest?.events ?? [];
    const q = searchQuery.trim().toUpperCase();
    return events.filter((ev) => {
      const u = ev.underlying.toUpperCase();
      if (sectorUnderlyings && !sectorUnderlyings.has(u)) return false;
      if (inspectedSymbol && u !== inspectedSymbol.toUpperCase()) return false;
      if (selectedDateKey && ev.dateKey !== selectedDateKey) return false;
      if (q && !ev.symbol.includes(q) && !u.includes(q) && !ev.name.toUpperCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [backtest, sectorUnderlyings, inspectedSymbol, selectedDateKey, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredHistoryEvents.length / rowsPerPage));
  const safePage = Math.min(page, totalPages);
  const pagedHistoryEvents = useMemo(() => {
    const start = (safePage - 1) * rowsPerPage;
    return filteredHistoryEvents.slice(start, start + rowsPerPage);
  }, [filteredHistoryEvents, safePage]);

  const dailyChart = backtest?.daily_chart ?? [];
  const maxDayTriggers = useMemo(() => {
    let m = 1;
    for (const pt of dailyChart) {
      if (pt.totalTriggers > m) m = pt.totalTriggers;
    }
    return m;
  }, [dailyChart]);

  const selectedBarInfo = useMemo(() => {
    if (hoveredBar) return hoveredBar;
    if (selectedDateKey) {
      return dailyChart.find((d) => d.dateKey === selectedDateKey) ?? null;
    }
    return dailyChart.length > 0 ? dailyChart[dailyChart.length - 1] : null;
  }, [hoveredBar, selectedDateKey, dailyChart]);

  const sessionExportHref = `/api/screener2/export?scope=session&turnover_cr=${activeThreshold}&days=${selectedDays}`;
  const backtestExportHref = `/api/screener2/export?scope=backtest&turnover_cr=${activeThreshold}&days=${selectedDays}${
    selectedDateKey ? `&date=${encodeURIComponent(selectedDateKey)}` : ''
  }`;

  const handleSubmitThreshold = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const parsed = Number.parseFloat(thresholdInput);
    if (!Number.isFinite(parsed) || parsed < 0.1 || parsed > 10000) {
      setThresholdError('Enter a value between ₹0.1 and ₹10,000 Cr');
      return;
    }
    setThresholdError(null);
    setPage(1);
    onApplyThreshold(Number(parsed.toFixed(2)));
  };

  const handleSelectPreset = (val: number) => {
    setThresholdError(null);
    setThresholdInput(String(val));
    setPage(1);
    onApplyThreshold(val);
  };

  const handleSelectDateBar = (dateKey: string) => {
    setSelectedDateKey((prev) => (prev === dateKey ? null : dateKey));
    setPage(1);
  };

  const flashSet = useMemo(() => new Set(recentFlashIds), [recentFlashIds]);

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-8 px-4 py-7 sm:px-6 lg:px-8 lg:py-8">
      {/* Page Title, Rule Header & Interactive Threshold Toolbar */}
      <section aria-label="Screener 2 Rule and Threshold Controls" className="surface-card p-6">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex flex-col gap-3 min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
                <span className="font-semibold uppercase tracking-wider" style={{ color: 'var(--accent-primary)' }}>
                  Screener 2 · Opening 15m Turnover
                </span>
                <span aria-hidden="true" className="hidden sm:inline" style={{ color: 'var(--text-secondary)' }}>·</span>
                {latestSession?.mode === 'LIVE_OPEN' ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--status-success)' }}>
                    <span className="h-2 w-2 rounded-full animate-pulse" style={{ backgroundColor: 'var(--status-success)' }} />
                    LIVE 15M WINDOW: {latestSession.date_label} ({latestSession.live_tick_count.toLocaleString()} ticks)
                  </span>
                ) : latestSession?.mode === 'POST_OPEN_LOCKED' ? (
                  <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                    Today&apos;s Locked 09:15–09:29 Session: {latestSession.date_label}
                  </span>
                ) : (
                  <span style={{ color: 'var(--text-secondary)' }}>
                    Last Completed Session: <strong style={{ color: 'var(--text-primary)' }}>{latestSession?.date_label ?? 'Loading...'}</strong>
                  </span>
                )}
              </div>

              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                Opening 15-Minute High Turnover Breakout
              </h1>

              <div
                className="rounded-xl border px-4 py-3 font-mono text-xs sm:text-sm"
                style={{
                  backgroundColor: 'var(--bg-surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                [First 15m Trading Value (09:15 – 09:29 IST)] &gt;= [₹{activeThreshold.toFixed(2)} Crores]
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={onRecompute}
                disabled={recomputing || loading}
                className="md-btn md-btn-tonal md-btn-compact"
              >
                <RefreshCw className={`h-4 w-4 ${recomputing ? 'animate-spin' : ''}`} />
                <span>{recomputing ? 'Scanning...' : 'Re-Scan'}</span>
              </button>
              <a
                href={sessionExportHref}
                download
                className="md-btn md-btn-outlined md-btn-compact"
              >
                <Download className="h-4 w-4" />
                <span>Export CSV</span>
              </a>
            </div>
          </div>

          {/* Dynamic Threshold Controls */}
          <div
            className="flex flex-col gap-4 border-t pt-5 lg:flex-row lg:items-center lg:justify-between"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <form onSubmit={handleSubmitThreshold} className="flex flex-wrap items-center gap-3">
              <div className="md-field-outlined md-field-compact has-trailing w-52">
                <input
                  id="screener2-threshold-input"
                  type="number"
                  min={0.1}
                  max={10000}
                  step="any"
                  placeholder=" "
                  value={thresholdInput}
                  onChange={(e) => {
                    setThresholdInput(e.target.value);
                    if (thresholdError) setThresholdError(null);
                  }}
                />
                <label htmlFor="screener2-threshold-input">Min 15m Turnover (₹ Cr)</label>
                <span className="md-field-trailing">₹ Cr</span>
              </div>

              <button
                type="submit"
                disabled={updatingThreshold}
                className="md-btn md-btn-filled md-btn-compact"
              >
                {updatingThreshold ? 'Applying...' : 'Apply'}
              </button>

              {thresholdError && (
                <span className="text-xs font-medium" style={{ color: 'var(--status-error)' }}>
                  {thresholdError}
                </span>
              )}
            </form>

            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick Turnover Presets">
              {TURNOVER_PRESETS.map((preset) => {
                const isSelected = Math.abs(activeThreshold - preset.value) < 0.01;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    disabled={updatingThreshold}
                    onClick={() => handleSelectPreset(preset.value)}
                    className={`md-chip ${isSelected ? 'is-selected' : ''}`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ZONE A: Current / Latest Session Matches */}
      <section aria-label="Current or Latest Session Matches" className="surface-card overflow-hidden">
        <div
          className="flex flex-col gap-4 border-b p-6 lg:flex-row lg:items-center lg:justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                Current / Latest Session Matches ({latestSession?.date_label ?? '—'})
                {sectorFilterLabel ? ` · ${sectorFilterLabel}` : ''}
                {inspectedSymbol ? ` · ${inspectedSymbol}` : ''}
              </h2>
              <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>
                {sessionMatches.length} {sessionMatches.length === 1 ? 'Stock' : 'Stocks'} &gt;= ₹{activeThreshold} Cr
              </span>
            </div>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
              Ranked descending by Opening 15m Trading Value (sum of 09:15–09:29 1m typical price × volume).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSessionBiasFilter('ALL')}
              className={`md-chip ${sessionBiasFilter === 'ALL' ? 'is-selected' : ''}`}
            >
              All ({sessionMatches.length})
            </button>
            <button
              type="button"
              onClick={() => setSessionBiasFilter('BULLISH')}
              className={`md-chip ${sessionBiasFilter === 'BULLISH' ? 'is-selected' : ''}`}
            >
              Bullish 15m ({bullishSessionCount})
            </button>
            <button
              type="button"
              onClick={() => setSessionBiasFilter('BEARISH')}
              className={`md-chip ${sessionBiasFilter === 'BEARISH' ? 'is-selected' : ''}`}
            >
              Bearish 15m ({bearishSessionCount})
            </button>

            {(latestSession?.is_live_streaming || (latestSession?.approaching.length ?? 0) > 0) && (
              <button
                type="button"
                onClick={() => setShowApproaching((v) => !v)}
                className={`md-chip ${showApproaching ? 'is-selected' : ''}`}
              >
                Show Approaching (&gt;= 80% Target: {latestSession?.approaching.length ?? 0})
              </button>
            )}
          </div>
        </div>

        {loading && !data ? (
          <div className="p-6 flex flex-col gap-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                className="h-12 w-full rounded-lg animate-pulse"
                style={{ backgroundColor: 'var(--bg-surface-elevated)' }}
              />
            ))}
          </div>
        ) : filteredSessionMatches.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              No stocks exceeded ₹{activeThreshold} Cr in {latestSession?.date_label ?? 'this session'} under this filter.
            </p>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
              {latestSession?.is_live_streaming
                ? 'Live WebSocket monitor is tracking cumulative 09:15–09:29 turnover in real time.'
                : 'Try lowering the Crore threshold above or inspect historical occurrences below.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr
                  className="border-b text-xs font-semibold uppercase tracking-wider"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <th className="py-3.5 pl-6 pr-3">#</th>
                  <th className="py-3.5 px-3">Symbol</th>
                  <th className="py-3.5 px-3">Trigger Time</th>
                  <th className="py-3.5 px-3">09:15 Open → 09:29 Close &amp; %</th>
                  <th className="py-3.5 px-3">15m Bias</th>
                  <th className="py-3.5 px-3 text-right">15m Volume</th>
                  <th className="py-3.5 px-3">15m Turnover (₹ Cr)</th>
                  <th className="py-3.5 pl-3 pr-6 text-right">Day Follow-Through (09:30 → 15:29)</th>
                </tr>
              </thead>
              <tbody className="divide-y text-sm" style={{ borderColor: 'var(--border-subtle)' }}>
                {visibleSessionMatches.map((row, idx) => {
                  const barPct = Math.min(100, Math.round((row.thresholdRatio / 5) * 100));
                  const ftColor =
                    row.followThroughPct === null
                      ? 'var(--text-secondary)'
                      : row.followThroughPct >= 0
                        ? 'var(--status-success)'
                        : 'var(--status-error)';
                  const isFlashing = flashSet.has(row.id);

                  return (
                    <tr
                      key={row.id}
                      className="min-h-[56px] transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: isFlashing ? 'var(--status-success-bg)' : undefined,
                      }}
                    >
                      <td className="py-4 pl-6 pr-3 font-mono text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {idx + 1}
                      </td>
                      <td className="py-4 px-3">
                        <a
                          href={buildFyersChartUrl({ symbol: row.symbol, theme })}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={buildFyersChartTitle(row.symbol, row.dateKey)}
                          className="group inline-flex flex-col text-left focus:outline-none"
                        >
                          <span
                            className="inline-flex items-center gap-1.5 font-mono font-semibold whitespace-nowrap group-hover:underline underline-offset-4 transition-colors group-hover:text-[var(--accent-primary)]"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            <span>{row.symbol}</span>
                            <ExternalLink className="h-3.5 w-3.5 opacity-50 transition-opacity group-hover:opacity-100" />
                          </span>
                          <span
                            className="text-xs truncate max-w-[200px] transition-colors group-hover:text-[var(--accent-primary)]"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {row.name}
                          </span>
                        </a>
                      </td>
                      <td className="py-4 px-3 font-mono text-xs whitespace-nowrap tabular-nums" style={{ color: 'var(--text-primary)' }}>
                        {row.triggerTime}
                      </td>
                      <td className="py-4 px-3 font-mono text-xs whitespace-nowrap tabular-nums">
                        <div style={{ color: 'var(--text-primary)' }}>
                          {formatInr(row.open0915)} → {formatInr(row.close0929)}
                        </div>
                        <div
                          className="font-semibold"
                          style={{
                            color: row.candleChangePct >= 0 ? 'var(--status-success)' : 'var(--status-error)',
                          }}
                        >
                          {formatSignedPct(row.candleChangePct)}
                        </div>
                      </td>
                      <td className="py-4 px-3 whitespace-nowrap">
                        <span
                          className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold"
                          style={{
                            backgroundColor:
                              row.bias === 'BULLISH' ? 'var(--status-success-bg)' : 'var(--status-error-bg)',
                            color:
                              row.bias === 'BULLISH' ? 'var(--status-success)' : 'var(--status-error)',
                          }}
                        >
                          {row.bias === 'BULLISH' ? (
                            <TrendingUp className="h-3.5 w-3.5" />
                          ) : (
                            <TrendingDown className="h-3.5 w-3.5" />
                          )}
                          <span>{row.bias}</span>
                        </span>
                      </td>
                      <td className="py-4 px-3 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                        {formatVolume(row.volume15m)}
                      </td>
                      <td className="py-4 px-3 whitespace-nowrap">
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono font-bold tabular-nums text-sm" style={{ color: 'var(--accent-primary)' }}>
                              ₹{row.turnoverCr.toFixed(2)} Cr
                            </span>
                            <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                              {row.thresholdRatio.toFixed(2)}x
                            </span>
                          </div>
                          <div
                            className="h-1.5 w-28 overflow-hidden rounded-full"
                            style={{ backgroundColor: 'var(--bg-surface-elevated)' }}
                          >
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${barPct}%`,
                                backgroundColor: 'var(--accent-primary)',
                              }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-4 pl-3 pr-6 text-right font-mono font-semibold tabular-nums whitespace-nowrap" style={{ color: ftColor }}>
                        {row.followThroughPct !== null
                          ? formatSignedPct(row.followThroughPct)
                          : row.ltp
                            ? formatInr(row.ltp)
                            : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {filteredSessionMatches.length > DEFAULT_SESSION_PREVIEW && (
          <div
            className="flex flex-col gap-2 border-t px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
          >
            <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
              Showing {visibleSessionMatches.length} of {filteredSessionMatches.length} qualifying stocks
            </span>
            <button
              type="button"
              onClick={() => setShowAllSession((v) => !v)}
              className="md-btn md-btn-outlined md-btn-compact"
            >
              {showAllSession
                ? `Collapse to Top ${DEFAULT_SESSION_PREVIEW}`
                : `Show All ${filteredSessionMatches.length} Matches`}
            </button>
          </div>
        )}

        {/* Approaching Watchlist (>= 80% of Target) during Live 09:15-09:29 Window */}
        {showApproaching && (latestSession?.approaching.length ?? 0) > 0 && (
          <div className="border-t p-6" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
            <h3 className="font-display text-sm font-bold mb-3" style={{ color: 'var(--status-warning)' }}>
              Approaching Threshold (&gt;= 80% of ₹{activeThreshold} Cr Target)
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {latestSession!.approaching.map((item) => (
                <div key={item.symbol} className="surface-card p-3.5 text-xs">
                  <div className="flex items-center justify-between font-mono font-semibold">
                    <a
                      href={buildFyersChartUrl({ symbol: item.symbol, theme })}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={buildFyersChartTitle(item.symbol, latestSession?.date_key ?? undefined)}
                      className="group inline-flex items-center gap-1 hover:underline underline-offset-4 hover:text-[var(--accent-primary)]"
                    >
                      <span>{item.underlying}</span>
                      <ExternalLink className="h-3 w-3 opacity-50 group-hover:opacity-100" />
                    </a>
                    <span style={{ color: 'var(--status-warning)' }}>
                      {Math.round(item.progressRatio * 100)}%
                    </span>
                  </div>
                  <div className="mt-1 font-mono" style={{ color: 'var(--text-secondary)' }}>
                    ₹{item.currentTurnoverCr.toFixed(2)} Cr / ₹{item.thresholdCr} Cr
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ZONE B: Chartink-Style Backtest & Past 3 Months History */}
      <section aria-label="Backtest and Historical Occurrences" className="surface-card overflow-hidden">
        <div
          className="flex flex-col gap-5 border-b p-6"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="font-display text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                Backtest &amp; Historical Occurrences (Past {selectedDays} Days · &gt;= ₹{activeThreshold} Cr)
              </h2>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Click any daily bar below to filter the historical table to that exact trading session.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {LOOKBACK_PRESETS.map((preset) => (
                <button
                  key={preset.days}
                  type="button"
                  onClick={() => {
                    setSelectedDateKey(null);
                    setPage(1);
                    onChangeDays(preset.days);
                  }}
                  className={`md-chip ${selectedDays === preset.days ? 'is-selected' : ''}`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* 4-Card Summary Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
            >
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Total Triggers
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {backtest ? backtest.total_triggers.toLocaleString('en-IN') : '—'}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Across {backtest?.trading_days_evaluated ?? 0} trading sessions
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
            >
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Avg Stocks / Day
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {backtest ? backtest.avg_triggers_per_day : '—'}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Crossing ₹{activeThreshold} Cr in first 15m
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
            >
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Bullish vs Bearish
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {backtest ? `${backtest.bullish_pct}% / ${backtest.bearish_pct}%` : '—'}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                09:29 close relative to 09:15 open
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
            >
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Highest 15m Turnover
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums truncate" style={{ color: 'var(--accent-primary)' }}>
                {backtest?.highest_turnover ? backtest.highest_turnover.underlying : '—'}
              </div>
              <div className="mt-0.5 text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                {backtest?.highest_turnover
                  ? `₹${backtest.highest_turnover.turnoverCr.toLocaleString('en-IN', { maximumFractionDigits: 1 })} Cr · ${backtest.highest_turnover.dateKey}`
                  : 'No triggers'}
              </div>
            </div>
          </div>

          {/* Interactive Daily Bar Chart */}
          <div
            className="rounded-xl border p-4 sm:p-5"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                Daily Turnover Match Count ({dailyChart.length} Trading Days)
              </span>
              {selectedBarInfo && (
                <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>
                  {selectedBarInfo.dayLabel}: <strong style={{ color: 'var(--text-primary)' }}>{selectedBarInfo.totalTriggers}</strong> matches (
                  <span style={{ color: 'var(--status-success)' }}>{selectedBarInfo.bullishCount} Bull</span> /{' '}
                  <span style={{ color: 'var(--status-error)' }}>{selectedBarInfo.bearishCount} Bear</span>)
                  {selectedBarInfo.topSymbol && selectedBarInfo.topTurnoverCr !== null
                    ? ` · Top: ${selectedBarInfo.topSymbol} ₹${selectedBarInfo.topTurnoverCr.toFixed(1)} Cr`
                    : ''}
                </span>
              )}
            </div>

            {dailyChart.length === 0 ? (
              <div className="py-8 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                No backtest bars available for the selected range.
              </div>
            ) : (
              <div className="overflow-x-auto pb-1">
                <div
                  className="flex items-end gap-1 min-w-[640px] h-40 pt-4 px-1"
                  role="list"
                  aria-label="Daily 15m turnover trigger counts bar chart"
                >
                  {dailyChart.map((pt) => {
                    const heightPct =
                      pt.totalTriggers === 0
                        ? 3
                        : Math.max(8, Math.round((pt.totalTriggers / maxDayTriggers) * 100));
                    const bullShare =
                      pt.totalTriggers > 0 ? Math.round((pt.bullishCount / pt.totalTriggers) * 100) : 0;
                    const isSelected = selectedDateKey === pt.dateKey;
                    return (
                      <button
                        key={pt.dateKey}
                        type="button"
                        onClick={() => handleSelectDateBar(pt.dateKey)}
                        onMouseEnter={() => setHoveredBar(pt)}
                        onFocus={() => setHoveredBar(pt)}
                        onMouseLeave={() => setHoveredBar(null)}
                        aria-label={`Filter to ${pt.dayLabel}: ${pt.totalTriggers} triggers`}
                        aria-pressed={isSelected}
                        className="group relative flex flex-1 flex-col items-center justify-end h-full min-w-[6px] focus:outline-none"
                      >
                        <div
                          className="w-full max-w-[14px] rounded-t-sm overflow-hidden flex flex-col justify-end transition-opacity"
                          style={{
                            height: `${heightPct}%`,
                            opacity: selectedDateKey && !isSelected ? 0.35 : 1,
                            outline: isSelected ? '2px solid var(--accent-primary)' : 'none',
                            outlineOffset: '1px',
                          }}
                        >
                          {pt.totalTriggers === 0 ? (
                            <div className="w-full h-full" style={{ backgroundColor: 'var(--border-subtle)' }} />
                          ) : (
                            <>
                              <div
                                style={{
                                  height: `${100 - bullShare}%`,
                                  backgroundColor: 'var(--status-error)',
                                }}
                              />
                              <div
                                style={{
                                  height: `${bullShare}%`,
                                  backgroundColor: 'var(--status-success)',
                                }}
                              />
                            </>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] font-mono px-1" style={{ color: 'var(--text-secondary)' }}>
                  <span>{dailyChart[0]?.shortLabel}</span>
                  <span>Click any bar to filter table</span>
                  <span>{dailyChart[dailyChart.length - 1]?.shortLabel}</span>
                </div>
              </div>
            )}
          </div>

          {/* Search & Export Controls */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div className="md-field-outlined md-field-compact w-64">
                <input
                  id="screener2-search"
                  type="text"
                  placeholder=" "
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                />
                <label htmlFor="screener2-search">Search Symbol</label>
              </div>

              {selectedDateKey && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDateKey(null);
                    setPage(1);
                  }}
                  className="md-chip is-selected"
                >
                  <span>Date: {selectedDateKey}</span>
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <a
              href={backtestExportHref}
              download
              className="md-btn md-btn-outlined md-btn-compact"
            >
              <Download className="h-4 w-4" />
              <span>Export Backtest CSV</span>
            </a>
          </div>
        </div>

        {/* Paginated Historical Matches Table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr
                className="border-b text-xs font-semibold uppercase tracking-wider"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-surface-elevated)',
                  color: 'var(--text-secondary)',
                }}
              >
                <th className="py-3.5 pl-6 pr-3">Date</th>
                <th className="py-3.5 px-3">Symbol</th>
                <th className="py-3.5 px-3">15m Bias</th>
                <th className="py-3.5 px-3 text-right">09:15–09:29 % Move</th>
                <th className="py-3.5 px-3 text-right">15m Volume</th>
                <th className="py-3.5 px-3 text-right">15m Turnover (₹ Cr)</th>
                <th className="py-3.5 pl-3 pr-6 text-right">Rest-of-Day Follow-Through %</th>
              </tr>
            </thead>
            <tbody className="divide-y text-sm" style={{ borderColor: 'var(--border-subtle)' }}>
              {pagedHistoryEvents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-10 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                    No historical triggers match your current filters.
                  </td>
                </tr>
              ) : (
                pagedHistoryEvents.map((ev) => (
                  <tr
                    key={ev.id}
                    className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <td className="py-3.5 pl-6 pr-3 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                      {ev.dayLabel}
                    </td>
                    <td className="py-3.5 px-3 font-mono font-semibold whitespace-nowrap">
                      <a
                        href={buildFyersChartUrl({ symbol: ev.symbol, theme })}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={buildFyersChartTitle(ev.symbol, ev.dateKey)}
                        className="group inline-flex items-center gap-1.5 hover:underline underline-offset-4 transition-colors hover:text-[var(--accent-primary)]"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <span>{ev.symbol}</span>
                        <ExternalLink className="h-3 w-3 opacity-50 transition-opacity group-hover:opacity-100" />
                      </a>
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold"
                        style={{
                          backgroundColor:
                            ev.bias === 'BULLISH' ? 'var(--status-success-bg)' : 'var(--status-error-bg)',
                          color:
                            ev.bias === 'BULLISH' ? 'var(--status-success)' : 'var(--status-error)',
                        }}
                      >
                        {ev.bias === 'BULLISH' ? (
                          <TrendingUp className="h-3 w-3" />
                        ) : (
                          <TrendingDown className="h-3 w-3" />
                        )}
                        <span>{ev.bias}</span>
                      </span>
                    </td>
                    <td
                      className="py-3.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap"
                      style={{
                        color: ev.candleChangePct >= 0 ? 'var(--status-success)' : 'var(--status-error)',
                      }}
                    >
                      {formatSignedPct(ev.candleChangePct)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                      {formatVolume(ev.volume15m)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap" style={{ color: 'var(--accent-primary)' }}>
                      ₹{ev.turnoverCr.toFixed(2)} Cr
                    </td>
                    <td
                      className="py-3.5 pl-3 pr-6 text-right font-mono font-semibold tabular-nums whitespace-nowrap"
                      style={{
                        color:
                          ev.followThroughPct === null
                            ? 'var(--text-secondary)'
                            : ev.followThroughPct >= 0
                              ? 'var(--status-success)'
                              : 'var(--status-error)',
                      }}
                    >
                      {formatSignedPct(ev.followThroughPct)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div
          className="flex flex-col gap-3 border-t px-6 py-4 sm:flex-row sm:items-center sm:justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
            Showing {filteredHistoryEvents.length === 0 ? 0 : (safePage - 1) * rowsPerPage + 1}–
            {Math.min(safePage * rowsPerPage, filteredHistoryEvents.length)} of{' '}
            {filteredHistoryEvents.length.toLocaleString('en-IN')} historical matches
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="md-btn md-btn-outlined md-btn-compact"
            >
              <ChevronLeft className="h-4 w-4" />
              <span>Previous</span>
            </button>
            <span className="px-2 text-xs font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="md-btn md-btn-outlined md-btn-compact"
            >
              <span>Next</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
