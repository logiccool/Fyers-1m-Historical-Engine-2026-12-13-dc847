import React, { useMemo, useState } from 'react';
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
import type { Screener1DailyChartPoint, Screener1DashboardPayload } from '../types';
import {
  formatInr,
  formatSignedPct,
  formatVolume,
} from '../lib/formatters';
import { buildFyersChartTitle, buildFyersChartUrl } from '../lib/fyersChartUrl';

interface Screener1PageProps {
  data: Screener1DashboardPayload | null;
  loading: boolean;
  recomputing: boolean;
  selectedDays: number;
  sectorFilterLabel?: string | null;
  sectorUnderlyings?: Set<string> | null;
  inspectedSymbol?: string | null;
  theme: 'light' | 'dark';
  onChangeDays: (days: number) => void;
  onRecompute: () => void;
}

const LOOKBACK_PRESETS = [
  { days: 30, label: '1M (30D)' },
  { days: 90, label: '3M (90D)' },
  { days: 180, label: '6M (180D)' },
  { days: 365, label: '1Y (365D)' },
];

export const Screener1Page: React.FC<Screener1PageProps> = ({
  data,
  loading,
  recomputing,
  selectedDays,
  sectorFilterLabel,
  sectorUnderlyings,
  inspectedSymbol,
  theme,
  onChangeDays,
  onRecompute,
}) => {
  const [sessionBiasFilter, setSessionBiasFilter] = useState<'ALL' | 'BULLISH' | 'BEARISH'>('ALL');
  const [showApproaching, setShowApproaching] = useState(false);

  // Backtest Zone B filters
  const [minRatioStr, setMinRatioStr] = useState('1.0');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [hoveredBar, setHoveredBar] = useState<Screener1DailyChartPoint | null>(null);
  const [page, setPage] = useState(1);
  const rowsPerPage = 25;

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

  const bullishSessionCount = useMemo(
    () => sessionMatches.filter((m) => m.bias === 'BULLISH').length,
    [sessionMatches],
  );
  const bearishSessionCount = sessionMatches.length - bullishSessionCount;

  const minRatio = useMemo(() => {
    const parsed = Number.parseFloat(minRatioStr);
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
  }, [minRatioStr]);

  const filteredHistoryEvents = useMemo(() => {
    const events = backtest?.events ?? [];
    const q = searchQuery.trim().toUpperCase();
    return events.filter((ev) => {
      const u = ev.underlying.toUpperCase();
      if (sectorUnderlyings && !sectorUnderlyings.has(u)) return false;
      if (inspectedSymbol && u !== inspectedSymbol.toUpperCase()) return false;
      if (selectedDateKey && ev.dateKey !== selectedDateKey) return false;
      if (ev.breakoutRatio < minRatio) return false;
      if (q && !ev.symbol.includes(q) && !u.includes(q) && !ev.name.toUpperCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [backtest, sectorUnderlyings, inspectedSymbol, selectedDateKey, minRatio, searchQuery]);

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

  const sessionExportHref = `/api/screener1/export?scope=session&days=${selectedDays}`;
  const backtestExportHref = `/api/screener1/export?scope=backtest&days=${selectedDays}${
    selectedDateKey ? `&date=${encodeURIComponent(selectedDateKey)}` : ''
  }`;

  const baselineDatesText =
    latestSession && latestSession.baseline_dates.length > 0
      ? latestSession.baseline_dates.join(', ')
      : 'previous 3 completed trading days';

  const handleSelectDateBar = (dateKey: string) => {
    setSelectedDateKey((prev) => (prev === dateKey ? null : dateKey));
    setPage(1);
  };

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-8 px-4 py-7 sm:px-6 lg:px-8 lg:py-8">
      {/* Page Title & Rule Header */}
      <section aria-label="Screener 1 Rule Definition" className="surface-card p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex flex-col gap-3 min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
              <span className="font-semibold uppercase tracking-wider" style={{ color: 'var(--accent-primary)' }}>
                Screener 1 · Volume Breakout
              </span>
              <span aria-hidden="true" className="hidden sm:inline" style={{ color: 'var(--text-secondary)' }}>·</span>
              {latestSession?.mode === 'LIVE_OPEN' ? (
                <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--status-success)' }}>
                  <span className="h-2 w-2 rounded-full animate-pulse" style={{ backgroundColor: 'var(--status-success)' }} />
                  LIVE SCANNING: {latestSession.date_label} ({latestSession.live_tick_count.toLocaleString()} ticks)
                </span>
              ) : latestSession?.mode === 'POST_OPEN_LOCKED' ? (
                <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  Today&apos;s Locked 09:15 Session: {latestSession.date_label}
                </span>
              ) : (
                <span style={{ color: 'var(--text-secondary)' }}>
                  Last Completed Session: <strong style={{ color: 'var(--text-primary)' }}>{latestSession?.date_label ?? 'Loading...'}</strong>
                </span>
              )}
            </div>

            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Opening 5-Minute High Volume Breakout
            </h1>

            <div
              className="rounded-xl border px-4 py-3 font-mono text-xs sm:text-sm"
              style={{
                backgroundColor: 'var(--bg-surface-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              [09:15–09:19 IST 5m Volume] &gt; [Max 5m Volume across Prior 3 Trading Days ({baselineDatesText})]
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
              <span>{recomputing ? 'Scanning...' : 'Re-Scan Now'}</span>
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
                {sessionMatches.length} {sessionMatches.length === 1 ? 'Stock' : 'Stocks'} Qualified
              </span>
            </div>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
              Ranked by Opening 5m Breakout Ratio against the prior 225 five-minute bars.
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
              Bullish Open ({bullishSessionCount})
            </button>
            <button
              type="button"
              onClick={() => setSessionBiasFilter('BEARISH')}
              className={`md-chip ${sessionBiasFilter === 'BEARISH' ? 'is-selected' : ''}`}
            >
              Bearish Open ({bearishSessionCount})
            </button>

            {(latestSession?.is_live_streaming || (latestSession?.approaching.length ?? 0) > 0) && (
              <button
                type="button"
                onClick={() => setShowApproaching((v) => !v)}
                className={`md-chip ${showApproaching ? 'is-selected' : ''}`}
              >
                Show Approaching (&gt;80% Vol: {latestSession?.approaching.length ?? 0})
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
              No stocks matched this filter for {latestSession?.date_label ?? 'the session'}.
            </p>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
              {latestSession?.is_live_streaming
                ? 'Live WebSocket monitor is listening for 09:15–09:19 IST volume breakouts.'
                : 'Try switching filter chips or check the 3-month historical backtest below.'}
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
                  <th className="py-3.5 px-3">09:15 Open → Close &amp; %</th>
                  <th className="py-3.5 px-3">Candle Bias</th>
                  <th className="py-3.5 px-3 text-right">09:15 Volume</th>
                  <th className="py-3.5 px-3 text-right">3-Day Max 5m Vol</th>
                  <th className="py-3.5 px-3">Breakout Ratio</th>
                  <th className="py-3.5 pl-3 pr-6 text-right">Day Follow-Through</th>
                </tr>
              </thead>
              <tbody className="divide-y text-sm" style={{ borderColor: 'var(--border-subtle)' }}>
                {filteredSessionMatches.map((row, idx) => {
                  const ratioBarPct = Math.min(100, Math.round((row.breakoutRatio / 3) * 100));
                  const ftColor =
                    row.followThroughPct === null
                      ? 'var(--text-secondary)'
                      : row.followThroughPct >= 0
                        ? 'var(--status-success)'
                        : 'var(--status-error)';
                  return (
                    <tr
                      key={row.id}
                      className="min-h-[56px] transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                      style={{ borderColor: 'var(--border-subtle)' }}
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
                          {formatInr(row.open0915)} → {formatInr(row.close0915)}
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
                      <td className="py-4 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                        {formatVolume(row.volume0915)}
                      </td>
                      <td
                        className="py-4 px-3 text-right font-mono tabular-nums whitespace-nowrap"
                        title={`Peak on ${row.maxVol3dDate} at ${row.maxVol3dTime}`}
                      >
                        <div style={{ color: 'var(--text-primary)' }}>{formatVolume(row.maxVol3d)}</div>
                        <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          {row.maxVol3dDate} · {row.maxVol3dTime.replace(' IST', '')}
                        </div>
                      </td>
                      <td className="py-4 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <div
                            className="h-2 w-20 overflow-hidden rounded-full"
                            style={{ backgroundColor: 'var(--bg-surface-elevated)' }}
                          >
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${ratioBarPct}%`,
                                backgroundColor: 'var(--accent-primary)',
                              }}
                            />
                          </div>
                          <span className="font-mono font-bold tabular-nums text-xs" style={{ color: 'var(--accent-primary)' }}>
                            {row.breakoutRatio.toFixed(2)}x
                          </span>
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

        {/* Approaching Watchlist (>80% of 3-day peak) during Live Window */}
        {showApproaching && (latestSession?.approaching.length ?? 0) > 0 && (
          <div className="border-t p-6" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
            <h3 className="font-display text-sm font-bold mb-3" style={{ color: 'var(--status-warning)' }}>
              Approaching Threshold (&gt;80% of 3-Day 5m Peak)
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
                    {formatVolume(item.currentVol0915)} / {formatVolume(item.maxVol3d)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ZONE B: Chartink-Style Backtest & Historical Occurrences */}
      <section aria-label="Backtest and Historical Occurrences" className="surface-card overflow-hidden">
        <div
          className="flex flex-col gap-5 border-b p-6"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="font-display text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                Backtest &amp; Historical Occurrences (Past {selectedDays} Days)
              </h2>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Click any daily bar below to filter the historical trigger log to that exact trading date.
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
                Total Historical Triggers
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
                Avg Triggers / Day
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {backtest ? backtest.avg_triggers_per_day : '—'}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Stocks qualifying per 09:15 open
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
            >
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Bullish vs Bearish Open
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {backtest ? `${backtest.bullish_pct}% / ${backtest.bearish_pct}%` : '—'}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                09:19 close relative to 09:15 open
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
            >
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Top Breakout
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums" style={{ color: 'var(--accent-primary)' }}>
                {backtest?.top_breakout
                  ? `${backtest.top_breakout.underlying} (${backtest.top_breakout.ratio.toFixed(1)}x)`
                  : '—'}
              </div>
              <div className="mt-0.5 text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                {backtest?.top_breakout ? backtest.top_breakout.dateKey : 'No triggers'}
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
                Daily Breakout Frequency ({dailyChart.length} Trading Days)
              </span>
              {selectedBarInfo && (
                <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>
                  {selectedBarInfo.dayLabel}: <strong style={{ color: 'var(--text-primary)' }}>{selectedBarInfo.totalTriggers}</strong> triggers (
                  <span style={{ color: 'var(--status-success)' }}>{selectedBarInfo.bullishCount} Bull</span> /{' '}
                  <span style={{ color: 'var(--status-error)' }}>{selectedBarInfo.bearishCount} Bear</span>)
                  {selectedBarInfo.topSymbol ? ` · Peak: ${selectedBarInfo.topSymbol} ${selectedBarInfo.topRatio?.toFixed(2)}x` : ''}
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
                  aria-label="Daily breakout counts bar chart"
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

          {/* Filter & Export Controls */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div className="md-field-outlined md-field-compact w-56">
                <input
                  id="screener1-search"
                  type="text"
                  placeholder=" "
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                />
                <label htmlFor="screener1-search">Search Symbol</label>
              </div>

              <div className="md-field-outlined md-field-compact has-trailing w-36">
                <input
                  id="screener1-min-ratio"
                  type="number"
                  min={1}
                  step={0.1}
                  placeholder=" "
                  value={minRatioStr}
                  onChange={(e) => {
                    setMinRatioStr(e.target.value);
                    setPage(1);
                  }}
                />
                <label htmlFor="screener1-min-ratio">Min Ratio</label>
                <span className="md-field-trailing">x</span>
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
                <th className="py-3.5 px-3">Candle Bias</th>
                <th className="py-3.5 px-3 text-right">09:15 % Move</th>
                <th className="py-3.5 px-3 text-right">09:15 Volume</th>
                <th className="py-3.5 px-3 text-right">3-Day Max 5m Vol</th>
                <th className="py-3.5 px-3 text-right">Breakout Ratio</th>
                <th className="py-3.5 pl-3 pr-6 text-right">Day Follow-Through %</th>
              </tr>
            </thead>
            <tbody className="divide-y text-sm" style={{ borderColor: 'var(--border-subtle)' }}>
              {pagedHistoryEvents.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-10 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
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
                      {formatVolume(ev.volume0915)}
                    </td>
                    <td
                      className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap"
                      title={`Peak on ${ev.maxVol3dDate} at ${ev.maxVol3dTime}`}
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {formatVolume(ev.maxVol3d)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap" style={{ color: 'var(--accent-primary)' }}>
                      {ev.breakoutRatio.toFixed(2)}x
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
