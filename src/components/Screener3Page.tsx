import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import type {
  Screener3DailyChartPoint,
  Screener3DashboardPayload,
  Screener3RulesConfig,
} from '../types';
import { formatInr, formatSignedPct, formatVolume } from '../lib/formatters';
import { buildFyersChartTitle, buildFyersChartUrl } from '../lib/fyersChartUrl';

interface Screener3PageProps {
  data: Screener3DashboardPayload | null;
  loading: boolean;
  updatingRules: boolean;
  recomputing: boolean;
  selectedDays: number;
  recentFlashIds: string[];
  sectorFilterLabel?: string | null;
  sectorUnderlyings?: Set<string> | null;
  inspectedSymbol?: string | null;
  theme: 'light' | 'dark';
  onUpdateRules: (partial: Partial<Screener3RulesConfig>) => void;
  onResetRules: () => void;
  onChangeDays: (days: number) => void;
  onRecompute: () => void;
}

const LOOKBACK_PRESETS = [
  { days: 30, label: '1M (30D)' },
  { days: 90, label: '3M (90D)' },
  { days: 180, label: '6M (180D)' },
  { days: 365, label: '1Y (365D)' },
];

const DEFAULT_RULES_PREVIEW: Screener3RulesConfig = {
  high_lookback_days: 20,
  enable_20d_high: true,
  enable_rsi: false,
  rsi_period: 9,
  rsi_min: 60,
  enable_vol_contraction: false,
  enable_min_gain: true,
  min_gain_multiplier: 1.02,
  enable_prev_high: true,
  enable_min_turnover: true,
  min_turnover_cr: 20,
};

const M3Switch: React.FC<{
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}> = ({ checked, disabled, label, onToggle }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={onToggle}
    className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] disabled:opacity-50"
    style={{
      backgroundColor: checked
        ? 'var(--accent-primary)'
        : 'color-mix(in srgb, var(--text-secondary) 28%, transparent)',
      borderColor: checked
        ? 'var(--accent-primary)'
        : 'color-mix(in srgb, var(--text-secondary) 48%, transparent)',
    }}
  >
    <span
      className="inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform"
      style={{
        transform: checked ? 'translateX(22px)' : 'translateX(3px)',
      }}
    />
  </button>
);

export const Screener3Page: React.FC<Screener3PageProps> = ({
  data,
  loading,
  updatingRules,
  recomputing,
  selectedDays,
  recentFlashIds,
  sectorFilterLabel,
  sectorUnderlyings,
  inspectedSymbol,
  theme,
  onUpdateRules,
  onResetRules,
  onChangeDays,
  onRecompute,
}) => {
  const activeRules = data?.rules ?? DEFAULT_RULES_PREVIEW;
  const [draftRules, setDraftRules] = useState<Screener3RulesConfig>(activeRules);
  const [showAllSession, setShowAllSession] = useState(false);
  const [sessionSort, setSessionSort] = useState<'change' | 'trigger_desc' | 'trigger_asc'>('change');

  // Backtest filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'held' | 'reversed'>('all');
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [hoveredBar, setHoveredBar] = useState<Screener3DailyChartPoint | null>(null);
  const [page, setPage] = useState(1);
  const rowsPerPage = 25;

  useEffect(() => {
    if (data?.rules) {
      setDraftRules(data.rules);
    }
  }, [data?.rules]);

  const latestSession = data?.latest_session;
  const backtest = data?.backtest_history;
  const rawSessionMatches = latestSession?.matches ?? [];
  const sessionMatches = useMemo(() => {
    const arr = rawSessionMatches.filter((m) => {
      const u = m.underlying.toUpperCase();
      if (sectorUnderlyings && !sectorUnderlyings.has(u)) return false;
      if (inspectedSymbol && u !== inspectedSymbol.toUpperCase()) return false;
      return true;
    });
    if (sessionSort === 'trigger_desc') {
      arr.sort((a, b) => b.triggerTime.localeCompare(a.triggerTime) || b.change1dPct - a.change1dPct);
    } else if (sessionSort === 'trigger_asc') {
      arr.sort((a, b) => a.triggerTime.localeCompare(b.triggerTime) || b.change1dPct - a.change1dPct);
    } else {
      arr.sort((a, b) => {
        if (a.liveStatus !== b.liveStatus) {
          return a.liveStatus === 'ACTIVE' ? -1 : 1;
        }
        return b.change1dPct - a.change1dPct;
      });
    }
    return arr;
  }, [rawSessionMatches, sessionSort, sectorUnderlyings, inspectedSymbol]);

  const DEFAULT_SESSION_PREVIEW = 15;
  const visibleSessionMatches = useMemo(() => {
    if (showAllSession || sessionMatches.length <= DEFAULT_SESSION_PREVIEW) {
      return sessionMatches;
    }
    return sessionMatches.slice(0, DEFAULT_SESSION_PREVIEW);
  }, [sessionMatches, showAllSession]);

  const filteredHistoryEvents = useMemo(() => {
    const events = backtest?.events ?? [];
    const q = searchQuery.trim().toUpperCase();
    return events.filter((ev) => {
      const u = ev.underlying.toUpperCase();
      if (sectorUnderlyings && !sectorUnderlyings.has(u)) return false;
      if (inspectedSymbol && u !== inspectedSymbol.toUpperCase()) return false;
      if (selectedDateKey && ev.dateKey !== selectedDateKey) return false;
      if (statusFilter === 'held' && ev.liveStatus === 'SLIPPED_BELOW') return false;
      if (statusFilter === 'reversed' && ev.liveStatus !== 'SLIPPED_BELOW') return false;
      if (
        q &&
        !ev.symbol.includes(q) &&
        !u.includes(q) &&
        !ev.name.toUpperCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [backtest, sectorUnderlyings, inspectedSymbol, selectedDateKey, statusFilter, searchQuery]);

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

  const sessionExportHref = `/api/screener3/export?scope=session&days=${selectedDays}`;
  const backtestExportHref = `/api/screener3/export?scope=backtest&days=${selectedDays}${
    selectedDateKey ? `&date=${encodeURIComponent(selectedDateKey)}` : ''
  }`;

  const flashSet = useMemo(() => new Set(recentFlashIds), [recentFlashIds]);

  const handleToggleRule = (key: keyof Pick<
    Screener3RulesConfig,
    | 'enable_20d_high'
    | 'enable_rsi'
    | 'enable_vol_contraction'
    | 'enable_min_gain'
    | 'enable_prev_high'
    | 'enable_min_turnover'
  >) => {
    const nextVal = !draftRules[key];
    setDraftRules((prev) => ({ ...prev, [key]: nextVal }));
    setPage(1);
    onUpdateRules({ ...draftRules, [key]: nextVal });
  };

  const handleApplyRules = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setPage(1);
    onUpdateRules(draftRules);
  };

  const handleSelectDateBar = (dateKey: string) => {
    setSelectedDateKey((prev) => (prev === dateKey ? null : dateKey));
    setPage(1);
  };

  const inlineInputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface)',
    borderColor: 'var(--border-subtle)',
    color: 'var(--text-primary)',
  };

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-8 px-4 py-7 sm:px-6 lg:px-8 lg:py-8">
      {/* Interactive Chartink-Style Rule Builder Card */}
      <section aria-label="Screener 3 Rule Builder" className="surface-card p-6">
        <form onSubmit={handleApplyRules} className="flex flex-col gap-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex flex-col gap-2 min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
                <span
                  className="font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  Screener 3 · Opening 15m Breakout
                </span>
                <span aria-hidden="true" className="hidden sm:inline" style={{ color: 'var(--text-secondary)' }}>
                  ·
                </span>
                {latestSession?.mode === 'LIVE_OPEN' ? (
                  <span
                    className="inline-flex items-center gap-1.5 font-semibold"
                    style={{ color: 'var(--status-success)' }}
                  >
                    <span
                      className="h-2 w-2 rounded-full animate-pulse"
                      style={{ backgroundColor: 'var(--status-success)' }}
                    />
                    LIVE 15M WINDOW ({latestSession.date_label} · {latestSession.live_tick_count.toLocaleString()} ticks)
                  </span>
                ) : latestSession?.mode === 'POST_OPEN_LOCKED' ? (
                  <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                    Today&apos;s Locked 09:15–09:29 Session: {latestSession.date_label}
                  </span>
                ) : (
                  <span style={{ color: 'var(--text-secondary)' }}>
                    Last Session:{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {latestSession?.date_label ?? 'Loading...'}
                    </strong>
                  </span>
                )}
              </div>

              <h1
                className="font-display text-2xl sm:text-3xl font-bold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                Daily 20-Day High Momentum Breakout
              </h1>
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                Evaluates all conditions strictly on the first 15-minute candle (09:15–09:29 IST). Stocks qualifying at the 09:30 lock stay listed even if they reverse later.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="submit"
                disabled={updatingRules || loading}
                className="md-btn md-btn-filled md-btn-compact"
              >
                <RefreshCw className={`h-4 w-4 ${updatingRules ? 'animate-spin' : ''}`} />
                <span>{updatingRules ? 'Scanning...' : 'Apply & Re-Scan'}</span>
              </button>
              <button
                type="button"
                onClick={onResetRules}
                disabled={updatingRules}
                className="md-btn md-btn-tonal md-btn-compact"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Reset Defaults</span>
              </button>
              <button
                type="button"
                onClick={onRecompute}
                disabled={recomputing || loading}
                className="md-btn md-btn-outlined md-btn-compact"
                title="Rebuild Daily 1D matrix from 1m shards"
              >
                <span>{recomputing ? 'Rebuilding...' : 'Rebuild Cache'}</span>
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

          {/* 6-Rule Interactive Chartink Filter List */}
          <div
            className="divide-y rounded-xl border"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-surface-elevated)',
            }}
          >
            {/* Rule 1: N-Day High Breakout */}
            <div
              className="flex items-start sm:items-center justify-between gap-3 px-4 py-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                <div className="pt-0.5 sm:pt-0 shrink-0">
                  <M3Switch
                    checked={draftRules.enable_20d_high}
                    disabled={updatingRules}
                    label="Toggle 20-Day High Breakout filter"
                    onToggle={() => handleToggleRule('enable_20d_high')}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-w-0">
                  <span
                    className={`font-mono text-xs sm:text-sm ${draftRules.enable_20d_high ? '' : 'opacity-55'}`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    First 15m Close &gt; 1 day ago Max(
                  </span>
                  <input
                    type="number"
                    min={2}
                    max={250}
                    aria-label="High lookback days"
                    value={draftRules.high_lookback_days}
                    onChange={(e) =>
                      setDraftRules((prev) => ({
                        ...prev,
                        high_lookback_days: Math.max(2, Number.parseInt(e.target.value, 10) || 20),
                      }))
                    }
                    className="h-7 w-16 rounded-md border px-2 text-center font-mono text-xs font-semibold tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    style={inlineInputStyle}
                  />
                  <span
                    className={`font-mono text-xs sm:text-sm ${draftRules.enable_20d_high ? '' : 'opacity-55'}`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    , Daily High)
                  </span>
                </div>
              </div>
              <span
                className="shrink-0 pt-1 sm:pt-0 text-[11px] sm:text-xs font-mono"
                style={{ color: 'var(--text-secondary)' }}
              >
                {draftRules.enable_20d_high ? 'ACTIVE' : 'DISABLED'}
              </span>
            </div>

            {/* Rule 2: Daily RSI(9) > 60 (OFF by default) */}
            <div
              className="flex items-start sm:items-center justify-between gap-3 px-4 py-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                <div className="pt-0.5 sm:pt-0 shrink-0">
                  <M3Switch
                    checked={draftRules.enable_rsi}
                    disabled={updatingRules}
                    label="Toggle Daily RSI filter"
                    onToggle={() => handleToggleRule('enable_rsi')}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-w-0">
                  <span
                    className={`font-mono text-xs sm:text-sm ${draftRules.enable_rsi ? '' : 'opacity-55'}`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    Daily RSI(
                  </span>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    aria-label="RSI period"
                    value={draftRules.rsi_period}
                    onChange={(e) =>
                      setDraftRules((prev) => ({
                        ...prev,
                        rsi_period: Math.max(2, Number.parseInt(e.target.value, 10) || 9),
                      }))
                    }
                    className="h-7 w-14 rounded-md border px-2 text-center font-mono text-xs font-semibold tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    style={inlineInputStyle}
                  />
                  <span
                    className={`font-mono text-xs sm:text-sm ${draftRules.enable_rsi ? '' : 'opacity-55'}`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    ) &gt;
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    step={1}
                    aria-label="Minimum RSI value"
                    value={draftRules.rsi_min}
                    onChange={(e) =>
                      setDraftRules((prev) => ({
                        ...prev,
                        rsi_min: Math.max(1, Number.parseFloat(e.target.value) || 60),
                      }))
                    }
                    className="h-7 w-16 rounded-md border px-2 text-center font-mono text-xs font-semibold tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    style={inlineInputStyle}
                  />
                </div>
              </div>
              <span
                className="shrink-0 pt-1 sm:pt-0 text-[11px] sm:text-xs font-mono"
                style={{ color: 'var(--text-secondary)' }}
              >
                {draftRules.enable_rsi ? 'ACTIVE' : 'OFF'}
              </span>
            </div>

            {/* Rule 3: Prior-Day Volume Contraction (OFF by default) */}
            <div
              className="flex items-start sm:items-center justify-between gap-3 px-4 py-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                <div className="pt-0.5 sm:pt-0 shrink-0">
                  <M3Switch
                    checked={draftRules.enable_vol_contraction}
                    disabled={updatingRules}
                    label="Toggle Prior-Day Volume Contraction filter"
                    onToggle={() => handleToggleRule('enable_vol_contraction')}
                  />
                </div>
                <span
                  className={`font-mono text-xs sm:text-sm leading-relaxed ${draftRules.enable_vol_contraction ? '' : 'opacity-55'}`}
                  style={{ color: 'var(--text-primary)' }}
                >
                  1 day ago Volume &lt; 2 days ago Volume
                </span>
              </div>
              <span
                className="shrink-0 pt-1 sm:pt-0 text-[11px] sm:text-xs font-mono"
                style={{ color: 'var(--text-secondary)' }}
              >
                {draftRules.enable_vol_contraction ? 'ACTIVE' : 'OFF'}
              </span>
            </div>

            {/* Rule 4: Minimum +2% Daily Gain */}
            <div
              className="flex items-start sm:items-center justify-between gap-3 px-4 py-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                <div className="pt-0.5 sm:pt-0 shrink-0">
                  <M3Switch
                    checked={draftRules.enable_min_gain}
                    disabled={updatingRules}
                    label="Toggle Minimum Daily Price Gain filter"
                    onToggle={() => handleToggleRule('enable_min_gain')}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-w-0">
                  <span
                    className={`font-mono text-xs sm:text-sm ${draftRules.enable_min_gain ? '' : 'opacity-55'}`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    First 15m Close &gt; 1 day ago Close ×
                  </span>
                  <input
                    type="number"
                    min={0.5}
                    max={2.0}
                    step={0.01}
                    aria-label="Minimum gain multiplier"
                    value={draftRules.min_gain_multiplier}
                    onChange={(e) =>
                      setDraftRules((prev) => ({
                        ...prev,
                        min_gain_multiplier: Number.parseFloat(e.target.value) || 1.02,
                      }))
                    }
                    className="h-7 w-20 rounded-md border px-2 text-center font-mono text-xs font-semibold tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    style={inlineInputStyle}
                  />
                  <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                    (+{((draftRules.min_gain_multiplier - 1) * 100).toFixed(1)}%)
                  </span>
                </div>
              </div>
              <span
                className="shrink-0 pt-1 sm:pt-0 text-[11px] sm:text-xs font-mono"
                style={{ color: 'var(--text-secondary)' }}
              >
                {draftRules.enable_min_gain ? 'ACTIVE' : 'DISABLED'}
              </span>
            </div>

            {/* Rule 5: Close > Yesterday's High */}
            <div
              className="flex items-start sm:items-center justify-between gap-3 px-4 py-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                <div className="pt-0.5 sm:pt-0 shrink-0">
                  <M3Switch
                    checked={draftRules.enable_prev_high}
                    disabled={updatingRules}
                    label="Toggle Close Above Yesterday High filter"
                    onToggle={() => handleToggleRule('enable_prev_high')}
                  />
                </div>
                <span
                  className={`font-mono text-xs sm:text-sm leading-relaxed ${draftRules.enable_prev_high ? '' : 'opacity-55'}`}
                  style={{ color: 'var(--text-primary)' }}
                >
                  First 15m Close &gt; 1 day ago High
                </span>
              </div>
              <span
                className="shrink-0 pt-1 sm:pt-0 text-[11px] sm:text-xs font-mono"
                style={{ color: 'var(--text-secondary)' }}
              >
                {draftRules.enable_prev_high ? 'ACTIVE' : 'DISABLED'}
              </span>
            </div>

            {/* Rule 6: First 15m Turnover > ₹20 Crores */}
            <div
              className="flex items-start sm:items-center justify-between gap-3 px-4 py-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                <div className="pt-0.5 sm:pt-0 shrink-0">
                  <M3Switch
                    checked={draftRules.enable_min_turnover}
                    disabled={updatingRules}
                    label="Toggle Minimum First 15m Turnover filter"
                    onToggle={() => handleToggleRule('enable_min_turnover')}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-w-0">
                  <span
                    className={`font-mono text-xs sm:text-sm ${draftRules.enable_min_turnover ? '' : 'opacity-55'}`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    First 15m Turnover (Close × Vol) &gt; ₹
                  </span>
                  <input
                    type="number"
                    min={0.1}
                    max={10000}
                    step="any"
                    aria-label="Minimum first 15m turnover in crores"
                    value={draftRules.min_turnover_cr}
                    onChange={(e) =>
                      setDraftRules((prev) => ({
                        ...prev,
                        min_turnover_cr: Math.max(0.1, Number.parseFloat(e.target.value) || 20),
                      }))
                    }
                    className="h-7 w-20 rounded-md border px-2 text-center font-mono text-xs font-semibold tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                    style={inlineInputStyle}
                  />
                  <span
                    className={`font-mono text-xs sm:text-sm ${draftRules.enable_min_turnover ? '' : 'opacity-55'}`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    Crores
                  </span>
                </div>
              </div>
              <span
                className="shrink-0 pt-1 sm:pt-0 text-[11px] sm:text-xs font-mono"
                style={{ color: 'var(--text-secondary)' }}
              >
                {draftRules.enable_min_turnover ? 'ACTIVE' : 'DISABLED'}
              </span>
            </div>
          </div>
        </form>
      </section>

      {/* ZONE A: Current / Latest Session Breakouts */}
      <section aria-label="Current or Latest Session Breakouts" className="surface-card overflow-hidden">
        <div
          className="flex flex-col gap-3 border-b p-6 sm:flex-row sm:items-center sm:justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                Current / Latest Session Breakouts ({latestSession?.date_label ?? '—'})
                {sectorFilterLabel ? ` · ${sectorFilterLabel}` : ''}
                {inspectedSymbol ? ` · ${inspectedSymbol}` : ''}
              </h2>
              <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>
                {sessionMatches.length} {sessionMatches.length === 1 ? 'Match' : 'Matches'}
                {sessionMatches.some((m) => m.liveStatus === 'SLIPPED_BELOW') && (
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {' '}
                    ({sessionMatches.filter((m) => m.liveStatus !== 'SLIPPED_BELOW').length} Held ·{' '}
                    {sessionMatches.filter((m) => m.liveStatus === 'SLIPPED_BELOW').length} Reversed)
                  </span>
                )}
              </span>
            </div>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
              Evaluated strictly on the opening 15-minute candle (09:15–09:29 IST) and locked at 09:30 · Click any ticker for its 5m Fyers chart.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSessionSort('change')}
              className={`md-chip ${sessionSort === 'change' ? 'is-selected' : ''}`}
            >
              15m % Move
            </button>
            <button
              type="button"
              onClick={() => setSessionSort('trigger_asc')}
              className={`md-chip ${sessionSort === 'trigger_asc' ? 'is-selected' : ''}`}
            >
              Earliest Trigger
            </button>
            <button
              type="button"
              onClick={() => setSessionSort('trigger_desc')}
              className={`md-chip ${sessionSort === 'trigger_desc' ? 'is-selected' : ''}`}
            >
              Latest Alert
            </button>
          </div>
        </div>

        {loading && !data ? (
          <div className="p-6 flex flex-col gap-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-12 w-full rounded-lg animate-pulse"
                style={{ backgroundColor: 'var(--bg-surface-elevated)' }}
              />
            ))}
          </div>
        ) : sessionMatches.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              No F&amp;O stocks qualified in the opening 15-minute candle of {latestSession?.date_label ?? 'this session'} under the active rules.
            </p>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
              {latestSession?.is_live_streaming
                ? 'Live WebSocket monitor is scanning the opening 09:15–09:29 IST candle in real time.'
                : 'Adjust the filter toggles above or inspect historical breakouts in the 3-month backtest below.'}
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
                  <th className="py-3.5 px-3 text-right">15m Close / EOD</th>
                  <th className="py-3.5 px-3 text-right">15m % (1D)</th>
                  <th className="py-3.5 px-3 text-right">{activeRules.high_lookback_days}D High &amp; % Above</th>
                  <th className="py-3.5 px-3 text-right">RSI({activeRules.rsi_period})</th>
                  <th className="py-3.5 px-3 text-right">Daily Vol &amp; vs T-1</th>
                  <th className="py-3.5 px-3 text-right">15m Turnover (₹ Cr)</th>
                  <th className="py-3.5 pl-3 pr-6 text-right">Trigger Time</th>
                </tr>
              </thead>
              <tbody className="divide-y text-sm" style={{ borderColor: 'var(--border-subtle)' }}>
                {visibleSessionMatches.map((row, idx) => {
                  const isFlashing = flashSet.has(row.id);
                  const isSlipped = row.liveStatus === 'SLIPPED_BELOW';
                  const entry15mClose = row.first15mClose ?? row.triggerPrice ?? row.close;
                  return (
                    <tr
                      key={row.id}
                      className="min-h-[56px] transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: isFlashing ? 'var(--status-success-bg)' : undefined,
                        opacity: isSlipped ? 0.72 : 1,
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
                      <td className="py-4 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {formatInr(entry15mClose)}
                        </div>
                        {Math.abs(row.close - entry15mClose) >= 0.05 && (
                          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                            {row.isLive ? 'LTP' : 'EOD'} {formatInr(row.close)}
                          </div>
                        )}
                      </td>
                      <td
                        className="py-4 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap"
                        style={{
                          color: row.change1dPct >= 0 ? 'var(--status-success)' : 'var(--status-error)',
                        }}
                      >
                        {formatSignedPct(row.change1dPct)}
                      </td>
                      <td className="py-4 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <div style={{ color: 'var(--text-primary)' }}>{formatInr(row.highLookbackLevel)}</div>
                        <div style={{ color: 'var(--status-success)' }}>
                          ({formatSignedPct(row.pctAboveHighLookback)})
                        </div>
                      </td>
                      <td className="py-4 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                        {row.rsiValue !== null ? row.rsiValue.toFixed(1) : '—'}
                      </td>
                      <td className="py-4 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <div style={{ color: 'var(--text-primary)' }}>{formatVolume(row.volume)}</div>
                        <div style={{ color: 'var(--text-secondary)' }}>
                          {row.volumeRatio !== null ? `${row.volumeRatio.toFixed(2)}x T-1` : '—'}
                        </div>
                      </td>
                      <td className="py-4 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                          ₹{(row.first15mTurnoverCr ?? row.turnoverCr).toFixed(2)} Cr
                        </div>
                        {row.first15mTurnoverCr !== undefined && (
                          <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                            Day ₹{row.turnoverCr.toFixed(1)} Cr
                          </div>
                        )}
                      </td>
                      <td className="py-4 pl-3 pr-6 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <div style={{ color: 'var(--text-primary)' }}>{row.triggerTime}</div>
                        {row.liveStatus && (
                          <div
                            className="text-[11px] font-semibold"
                            style={{
                              color: isSlipped ? 'var(--status-warning)' : 'var(--status-success)',
                            }}
                          >
                            {isSlipped ? 'SLIPPED BELOW' : 'ACTIVE'}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {sessionMatches.length > DEFAULT_SESSION_PREVIEW && (
          <div
            className="flex flex-col gap-2 border-t px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
          >
            <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
              Showing {visibleSessionMatches.length} of {sessionMatches.length} qualifying stocks
            </span>
            <button
              type="button"
              onClick={() => setShowAllSession((v) => !v)}
              className="md-btn md-btn-outlined md-btn-compact"
            >
              {showAllSession
                ? `Collapse to Top ${DEFAULT_SESSION_PREVIEW}`
                : `Show All ${sessionMatches.length} Matches`}
            </button>
          </div>
        )}
      </section>

      {/* ZONE B: Chartink-Style 3-Month Backtest History */}
      <section aria-label="Backtest and Historical Breakouts" className="surface-card overflow-hidden">
        <div className="flex flex-col gap-5 border-b p-6" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="font-display text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                Backtest History (Past {selectedDays} Days · {activeRules.high_lookback_days}D Breakout)
              </h2>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Click any daily bar below to filter historical breakouts to that trading session.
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

          {/* 4-Card Summary KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
            >
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Total {activeRules.high_lookback_days}D Breakouts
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
                Avg / Day
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {backtest ? backtest.avg_triggers_per_day : '—'}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Qualifying F&amp;O stocks per session
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
            >
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Avg Next-Day (T+1) Gain %
              </div>
              <div
                className="mt-1.5 font-mono text-2xl font-bold tabular-nums"
                style={{
                  color:
                    backtest?.avg_t1_return_pct === null || backtest?.avg_t1_return_pct === undefined
                      ? 'var(--text-primary)'
                      : backtest.avg_t1_return_pct >= 0
                        ? 'var(--status-success)'
                        : 'var(--status-error)',
                }}
              >
                {backtest?.avg_t1_return_pct !== null && backtest?.avg_t1_return_pct !== undefined
                  ? formatSignedPct(backtest.avg_t1_return_pct)
                  : '—'}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Trigger entry to next-day close
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}
            >
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Avg 5-Day (T+5) Gain %
              </div>
              <div
                className="mt-1.5 font-mono text-2xl font-bold tabular-nums"
                style={{
                  color:
                    backtest?.avg_t5_return_pct === null || backtest?.avg_t5_return_pct === undefined
                      ? 'var(--text-primary)'
                      : backtest.avg_t5_return_pct >= 0
                        ? 'var(--status-success)'
                        : 'var(--status-error)',
                }}
              >
                {backtest?.avg_t5_return_pct !== null && backtest?.avg_t5_return_pct !== undefined
                  ? formatSignedPct(backtest.avg_t5_return_pct)
                  : '—'}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                Trigger entry to 5-day close
              </div>
            </div>
          </div>

          {/* Daily Breakout Frequency Bar Chart */}
          <div
            className="rounded-xl border p-4 sm:p-5"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                Daily Breakout Count ({dailyChart.length} Trading Days)
              </span>
              {selectedBarInfo && (
                <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>
                  {selectedBarInfo.dayLabel}:{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>{selectedBarInfo.totalTriggers}</strong> matches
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
                  aria-label="Daily 20-day breakout counts bar chart"
                >
                  {dailyChart.map((pt) => {
                    const heightPct =
                      pt.totalTriggers === 0
                        ? 3
                        : Math.max(8, Math.round((pt.totalTriggers / maxDayTriggers) * 100));
                    const isSelected = selectedDateKey === pt.dateKey;
                    return (
                      <button
                        key={pt.dateKey}
                        type="button"
                        onClick={() => handleSelectDateBar(pt.dateKey)}
                        onMouseEnter={() => setHoveredBar(pt)}
                        onFocus={() => setHoveredBar(pt)}
                        onMouseLeave={() => setHoveredBar(null)}
                        aria-label={`Filter to ${pt.dayLabel}: ${pt.totalTriggers} breakouts`}
                        aria-pressed={isSelected}
                        className="group relative flex flex-1 flex-col items-center justify-end h-full min-w-[6px] focus:outline-none"
                      >
                        <div
                          className="w-full max-w-[14px] rounded-t-sm transition-opacity"
                          style={{
                            height: `${heightPct}%`,
                            backgroundColor:
                              pt.totalTriggers === 0 ? 'var(--border-subtle)' : 'var(--accent-primary)',
                            opacity: selectedDateKey && !isSelected ? 0.35 : 1,
                            outline: isSelected ? '2px solid var(--text-primary)' : 'none',
                            outlineOffset: '1px',
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
                <div
                  className="mt-2 flex items-center justify-between text-[11px] font-mono px-1"
                  style={{ color: 'var(--text-secondary)' }}
                >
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
                  id="screener3-search"
                  type="text"
                  placeholder=" "
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                />
                <label htmlFor="screener3-search">Search Symbol</label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setPage(1);
                  }}
                  className={`md-chip ${statusFilter === 'all' ? 'is-selected' : ''}`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('held');
                    setPage(1);
                  }}
                  className={`md-chip ${statusFilter === 'held' ? 'is-selected' : ''}`}
                >
                  Held Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('reversed');
                    setPage(1);
                  }}
                  className={`md-chip ${statusFilter === 'reversed' ? 'is-selected' : ''}`}
                >
                  Reversed Intraday
                </button>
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
                <th className="py-3.5 px-3 text-right">15m Close / EOD</th>
                <th className="py-3.5 px-3 text-right">15m % Gain</th>
                <th className="py-3.5 px-3 text-right">{activeRules.high_lookback_days}D High</th>
                <th className="py-3.5 px-3 text-right">RSI({activeRules.rsi_period})</th>
                <th className="py-3.5 px-3 text-right">15m Turnover (₹ Cr)</th>
                <th className="py-3.5 px-3 text-right">T+1 Return %</th>
                <th className="py-3.5 pl-3 pr-6 text-right">T+5 Return %</th>
              </tr>
            </thead>
            <tbody className="divide-y text-sm" style={{ borderColor: 'var(--border-subtle)' }}>
              {pagedHistoryEvents.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-10 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                    No historical breakouts match your current filters.
                  </td>
                </tr>
              ) : (
                pagedHistoryEvents.map((ev) => {
                  const entry15mClose = ev.first15mClose ?? ev.triggerPrice ?? ev.close;
                  return (
                  <tr
                    key={ev.id}
                    className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <td className="py-3.5 pl-6 pr-3 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                      <div>{ev.dayLabel}</div>
                      <div className="flex items-center gap-2 text-[11px]">
                        <span style={{ color: 'var(--text-secondary)' }}>{ev.triggerTime}</span>
                        {ev.liveStatus === 'SLIPPED_BELOW' ? (
                          <span className="font-semibold" style={{ color: 'var(--status-warning)' }}>
                            REVERSED
                          </span>
                        ) : (
                          <span className="font-semibold" style={{ color: 'var(--status-success)' }}>
                            HELD
                          </span>
                        )}
                      </div>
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
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {formatInr(entry15mClose)}
                      </div>
                      {Math.abs(ev.close - entry15mClose) >= 0.05 && (
                        <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          EOD {formatInr(ev.close)}
                        </div>
                      )}
                    </td>
                    <td
                      className="py-3.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap"
                      style={{
                        color: ev.change1dPct >= 0 ? 'var(--status-success)' : 'var(--status-error)',
                      }}
                    >
                      {formatSignedPct(ev.change1dPct)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                      {formatInr(ev.highLookbackLevel)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                      {ev.rsiValue !== null ? ev.rsiValue.toFixed(1) : '—'}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-bold" style={{ color: 'var(--accent-primary)' }}>
                        ₹{(ev.first15mTurnoverCr ?? ev.turnoverCr).toFixed(2)} Cr
                      </div>
                      {ev.first15mTurnoverCr !== undefined && (
                        <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          Day ₹{ev.turnoverCr.toFixed(1)} Cr
                        </div>
                      )}
                    </td>
                    <td
                      className="py-3.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap"
                      style={{
                        color:
                          ev.t1ReturnPct === null
                            ? 'var(--text-secondary)'
                            : ev.t1ReturnPct >= 0
                              ? 'var(--status-success)'
                              : 'var(--status-error)',
                      }}
                    >
                      {ev.t1ReturnPct !== null ? formatSignedPct(ev.t1ReturnPct) : '—'}
                    </td>
                    <td
                      className="py-3.5 pl-3 pr-6 text-right font-mono font-semibold tabular-nums whitespace-nowrap"
                      style={{
                        color:
                          ev.t5ReturnPct === null
                            ? 'var(--text-secondary)'
                            : ev.t5ReturnPct >= 0
                              ? 'var(--status-success)'
                              : 'var(--status-error)',
                      }}
                    >
                      {ev.t5ReturnPct !== null ? formatSignedPct(ev.t5ReturnPct) : '—'}
                    </td>
                  </tr>
                  );
                })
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
            {filteredHistoryEvents.length.toLocaleString('en-IN')} historical breakouts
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
