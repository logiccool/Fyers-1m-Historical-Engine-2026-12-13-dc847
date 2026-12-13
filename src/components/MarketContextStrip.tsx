import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Filter,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  BreadthCounts,
  ContextBaselineMode,
  MarketContextPayload,
  SectorMoverStock,
  SectorTilePayload,
} from '../types';
import { formatInr, formatSignedPct } from '../lib/formatters';
import { buildFyersChartTitle, buildFyersChartUrl } from '../lib/fyersChartUrl';
import {
  sortSectorHeatmapItems,
  type HeatmapSortOrder,
} from '../lib/marketContextSort';

const HEATMAP_SORT_STORAGE_KEY = 'fyers_market_context_heatmap_sort';

const FALLBACK_SECTORS: Array<{ key: string; label: string }> = [
  { key: 'NIFTYBANK', label: 'NIFTY BANK' },
  { key: 'NIFTYIT', label: 'IT' },
  { key: 'NIFTYAUTO', label: 'AUTO' },
  { key: 'NIFTYPHARMA', label: 'PHARMA' },
  { key: 'NIFTYFMCG', label: 'FMCG' },
  { key: 'NIFTYMETAL', label: 'METAL' },
  { key: 'NIFTYENERGY', label: 'ENERGY' },
  { key: 'NIFTYREALTY', label: 'REALTY' },
  { key: 'NIFTYMEDIA', label: 'MEDIA' },
  { key: 'NIFTYPSUBANK', label: 'PSU BANK' },
  { key: 'FINNIFTY', label: 'FIN SERVICE' },
  { key: 'NIFTYINFRA', label: 'INFRA' },
  { key: 'NIFTYPSE', label: 'PSE' },
];

export function getHeatmapTileStyle(
  pct: number | null,
  theme: 'light' | 'dark',
): { backgroundColor: string; color: string; borderColor: string } {
  if (pct === null || !Number.isFinite(pct)) {
    return theme === 'dark'
      ? { backgroundColor: '#1E293B', color: '#94A3B8', borderColor: '#334155' }
      : { backgroundColor: '#F1F5F9', color: '#475569', borderColor: '#CBD5E1' };
  }
  if (pct <= -2.0) {
    return { backgroundColor: '#7F1D1D', color: '#FECACA', borderColor: '#991B1B' };
  }
  if (pct <= -0.75) {
    return { backgroundColor: '#B91C1C', color: '#FFFFFF', borderColor: '#DC2626' };
  }
  if (pct <= -0.15) {
    return { backgroundColor: '#EF4444', color: '#FFFFFF', borderColor: '#F87171' };
  }
  if (pct < 0.15) {
    return theme === 'dark'
      ? { backgroundColor: '#334155', color: '#F8FAFC', borderColor: '#475569' }
      : { backgroundColor: '#E2E8F0', color: '#1E293B', borderColor: '#CBD5E1' };
  }
  if (pct < 0.75) {
    return { backgroundColor: '#10B981', color: '#FFFFFF', borderColor: '#059669' };
  }
  if (pct < 2.0) {
    return { backgroundColor: '#15803D', color: '#FFFFFF', borderColor: '#16A34A' };
  }
  return { backgroundColor: '#14532D', color: '#BBF7D0', borderColor: '#15803D' };
}

function formatIstTimestamp(isoStr: string | undefined): string {
  if (!isoStr) return '—';
  const ms = Date.parse(isoStr);
  if (!Number.isFinite(ms)) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(ms)) + ' IST';
}

interface BreadthBarProps {
  title: string;
  subtitle: string;
  counts: BreadthCounts;
  emptyText?: string;
}

const BreadthMeterRow: React.FC<BreadthBarProps> = ({
  title,
  subtitle,
  counts,
  emptyText,
}) => {
  const total = counts.advances + counts.declines + counts.unchanged;
  const advPct = total > 0 ? (counts.advances / total) * 100 : 0;
  const decPct = total > 0 ? (counts.declines / total) * 100 : 0;
  const unchPct = total > 0 ? Math.max(0, 100 - advPct - decPct) : 0;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
          {title}
        </span>
        <span className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
          {subtitle}
        </span>
      </div>

      {total === 0 ? (
        <div
          className="flex h-6 items-center rounded-md border px-2.5 font-mono text-[11px]"
          style={{
            backgroundColor: 'var(--bg-surface-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          {emptyText ?? 'No breadth snapshot yet'}
        </div>
      ) : (
        <>
          <div
            className="flex h-2.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--bg-surface-elevated)' }}
            role="img"
            aria-label={`${title}: ${counts.advances} advances, ${counts.unchanged} unchanged, ${counts.declines} declines`}
          >
            <div
              className="h-full transition-all duration-200"
              style={{ width: `${advPct}%`, backgroundColor: '#15803D' }}
            />
            <div
              className="h-full transition-all duration-200"
              style={{ width: `${unchPct}%`, backgroundColor: '#64748B' }}
            />
            <div
              className="h-full transition-all duration-200"
              style={{ width: `${decPct}%`, backgroundColor: '#B91C1C' }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
            <span className="font-semibold" style={{ color: 'var(--status-success)' }}>
              {counts.advances} Adv ({advPct.toFixed(0)}%)
            </span>
            <span style={{ color: 'var(--text-secondary)' }}>
              {counts.unchanged} Unch
            </span>
            <span className="font-semibold" style={{ color: 'var(--status-error)' }}>
              {counts.declines} Dec ({decPct.toFixed(0)}%)
            </span>
          </div>
        </>
      )}
    </div>
  );
};

interface MarketContextStripProps {
  context: MarketContextPayload | null;
  baselineMode: ContextBaselineMode;
  onChangeBaseline: (mode: ContextBaselineMode) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  selectedSector: string | null;
  onSelectSector: (sectorKey: string | null) => void;
  inspectedSymbol: string | null;
  onFilterSymbol: (underlying: string | null) => void;
  isFyersConnected: boolean;
  refreshing: boolean;
  onRefreshQuotes: () => void;
  theme: 'light' | 'dark';
}

export const MarketContextStrip: React.FC<MarketContextStripProps> = ({
  context,
  baselineMode,
  onChangeBaseline,
  collapsed,
  onToggleCollapse,
  selectedSector,
  onSelectSector,
  inspectedSymbol,
  onFilterSymbol,
  isFyersConnected,
  refreshing,
  onRefreshQuotes,
  theme,
}) => {
  const [quickInspect, setQuickInspect] = useState<{
    stock: SectorMoverStock;
    sectorLabel: string;
    sectorKey: string;
  } | null>(null);
  const [heatmapSortOrder, setHeatmapSortOrder] = useState<HeatmapSortOrder>(() => {
    if (typeof window === 'undefined') return 'DESC';
    return window.localStorage.getItem(HEATMAP_SORT_STORAGE_KEY) === 'ASC'
      ? 'ASC'
      : 'DESC';
  });

  useEffect(() => {
    window.localStorage.setItem(HEATMAP_SORT_STORAGE_KEY, heatmapSortOrder);
  }, [heatmapSortOrder]);

  useEffect(() => {
    if (!quickInspect) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickInspect(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickInspect]);

  const metricKey = baselineMode === 'OPEN' ? 'chg_open_pct' : 'chg_prev_pct';

  const sectorByKey = useMemo(() => {
    const map = new Map<string, SectorTilePayload>();
    for (const s of context?.sectors ?? []) {
      map.set(s.key, s);
    }
    return map;
  }, [context]);

  const sortedSectors = useMemo(
    () =>
      sortSectorHeatmapItems(
        FALLBACK_SECTORS,
        sectorByKey,
        metricKey,
        heatmapSortOrder,
      ),
    [sectorByKey, metricKey, heatmapSortOrder],
  );

  const selectedSectorLabel = useMemo(() => {
    if (!selectedSector) return null;
    return (
      sectorByKey.get(selectedSector)?.label ??
      FALLBACK_SECTORS.find((f) => f.key === selectedSector)?.label ??
      selectedSector
    );
  }, [selectedSector, sectorByKey]);

  const activeMovers =
    baselineMode === 'OPEN' ? context?.by_open : context?.by_prev_close;

  const topGainers = activeMovers?.top_gainers ?? [];
  const topLosers = activeMovers?.top_losers ?? [];

  const liveBreadth =
    baselineMode === 'OPEN'
      ? context?.breadth.live_vs_open ?? { advances: 0, declines: 0, unchanged: 0 }
      : context?.breadth.live_vs_prev ?? { advances: 0, declines: 0, unchanged: 0 };

  const altBreadth =
    baselineMode === 'OPEN'
      ? context?.breadth.live_vs_prev ?? { advances: 0, declines: 0, unchanged: 0 }
      : context?.breadth.live_vs_open ?? { advances: 0, declines: 0, unchanged: 0 };

  const preOpen = context?.breadth.pre_open ?? {
    date: '',
    advances: 0,
    declines: 0,
    unchanged: 0,
    captured_at: null,
  };

  const hasQuotes = (context?.sectors.length ?? 0) > 0;
  const sourceLabel =
    context?.data_source === 'LIVE_WS'
      ? 'Live WebSocket'
      : context?.data_source === 'FYERS_REST'
        ? 'Fyers Quotes'
        : context?.data_source === 'CACHED_REST'
          ? 'Latest Session Snapshot'
          : isFyersConnected
            ? 'Syncing quotes...'
            : 'Connect Fyers for live sector & breadth quotes';

  const topSectorSummary =
    topGainers.length > 0 && topLosers.length > 0
      ? `Top: ${topGainers[0].sector} ${formatSignedPct(topGainers[0][metricKey])} · Weak: ${topLosers[0].sector} ${formatSignedPct(topLosers[0][metricKey])}`
      : null;

  return (
    <section
      id="market-context-strip"
      aria-label="Market Context Strip"
      className="w-full border-b transition-colors"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="mx-auto flex max-w-[1440px] flex-col gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
        {/* Compact Strip Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
            <span
              className="font-display text-xs font-bold uppercase tracking-wider whitespace-nowrap"
              style={{ color: 'var(--text-primary)' }}
            >
              Market Context
            </span>
            <span aria-hidden="true" style={{ color: 'var(--text-secondary)' }}>
              ·
            </span>
            <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
              {sourceLabel}
              {hasQuotes ? ` (${formatIstTimestamp(context?.timestamp)})` : ''}
            </span>

            {collapsed && hasQuotes && (
              <>
                <span aria-hidden="true" className="hidden md:inline" style={{ color: 'var(--text-secondary)' }}>
                  ·
                </span>
                <span className="hidden md:inline font-mono text-xs tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  F&amp;O Breadth: <strong style={{ color: 'var(--status-success)' }}>{liveBreadth.advances}A</strong> /{' '}
                  <strong style={{ color: 'var(--status-error)' }}>{liveBreadth.declines}D</strong>
                  {topSectorSummary ? ` · ${topSectorSummary}` : ''}
                </span>
              </>
            )}

            {selectedSector && (
              <button
                type="button"
                onClick={() => onSelectSector(null)}
                className="md-chip is-selected !h-7 !px-2.5 !text-xs"
                title="Clear sector cross-filter"
              >
                <Filter className="h-3 w-3" />
                <span>Sector: {selectedSectorLabel}</span>
                <X className="h-3 w-3" />
              </button>
            )}

            {inspectedSymbol && (
              <button
                type="button"
                onClick={() => onFilterSymbol(null)}
                className="md-chip is-selected !h-7 !px-2.5 !text-xs"
                title="Clear quick-inspect stock filter"
              >
                <span>Stock: {inspectedSymbol}</span>
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Instant Client-Side Baseline Segmented Toggle */}
            <div
              role="group"
              aria-label="Sector and breadth baseline comparison"
              className="inline-flex items-center rounded-lg border p-0.5"
              style={{
                backgroundColor: 'var(--bg-surface-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => onChangeBaseline('OPEN')}
                aria-pressed={baselineMode === 'OPEN'}
                className="rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors"
                style={
                  baselineMode === 'OPEN'
                    ? {
                        backgroundColor: 'var(--accent-primary)',
                        color: '#FFFFFF',
                      }
                    : {
                        color: 'var(--text-secondary)',
                      }
                }
              >
                vs Today&apos;s Open
              </button>
              <button
                type="button"
                onClick={() => onChangeBaseline('PREV_CLOSE')}
                aria-pressed={baselineMode === 'PREV_CLOSE'}
                className="rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors"
                style={
                  baselineMode === 'PREV_CLOSE'
                    ? {
                        backgroundColor: 'var(--accent-primary)',
                        color: '#FFFFFF',
                      }
                    : {
                        color: 'var(--text-secondary)',
                      }
                }
              >
                vs Prev Close
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                setHeatmapSortOrder((prev) => (prev === 'DESC' ? 'ASC' : 'DESC'))
              }
              title={
                heatmapSortOrder === 'DESC'
                  ? 'Sorted descending (top gainers to losers) — click to switch to ascending'
                  : 'Sorted ascending (biggest losers to gainers) — click to switch to descending'
              }
              aria-label={
                heatmapSortOrder === 'DESC'
                  ? 'Heatmap order: High to Low. Switch to Low to High.'
                  : 'Heatmap order: Low to High. Switch to High to Low.'
              }
              className="inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs font-medium whitespace-nowrap transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              {heatmapSortOrder === 'DESC' ? (
                <ArrowDownWideNarrow className="h-3.5 w-3.5" />
              ) : (
                <ArrowUpNarrowWide className="h-3.5 w-3.5" />
              )}
              <span>{heatmapSortOrder === 'DESC' ? 'High → Low' : 'Low → High'}</span>
            </button>

            {isFyersConnected && (
              <button
                type="button"
                onClick={onRefreshQuotes}
                disabled={refreshing}
                title="Refresh NSE sector & F&O quotes from Fyers"
                aria-label="Refresh market context quotes"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06] disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Expand Market Context Strip' : 'Collapse Market Context Strip'}
              className="inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs font-medium whitespace-nowrap transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <span>{collapsed ? 'Expand' : 'Hide'}</span>
              {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Expanded Strip Body */}
        {!collapsed && (
          <div className="flex flex-col gap-3 pb-1">
            {/* Widget 1: 13 Core NSE Sector Heatmap Tiles (dynamically ranked by % gain/loss) */}
            <div
              id="sector-heatmap-grid"
              className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 md:grid-cols-7 xl:grid-cols-[repeat(13,minmax(0,1fr))]"
            >
              {sortedSectors.map((sec) => {
                const { tile, pct } = sec;
                const colors = getHeatmapTileStyle(pct, theme);
                const isSelected = selectedSector === sec.key;

                return (
                  <button
                    key={sec.key}
                    type="button"
                    onClick={() => onSelectSector(isSelected ? null : sec.key)}
                    aria-pressed={isSelected}
                    title={
                      tile
                        ? `${tile.label}: LTP ${formatInr(tile.ltp)} | Open ${formatInr(tile.open)} (${formatSignedPct(tile.chg_open_pct)}) | Prev ${formatInr(tile.prev_close)} (${formatSignedPct(tile.chg_prev_pct)}) — Click to filter tables`
                        : `${sec.label}: Click to filter F&O tables by ${sec.label}`
                    }
                    className={`flex flex-col items-start justify-between rounded-lg border px-2.5 py-1.5 text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                      isSelected ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1' : 'hover:brightness-95'
                    }`}
                    style={{
                      backgroundColor: colors.backgroundColor,
                      color: colors.color,
                      borderColor: colors.borderColor,
                    }}
                  >
                    <span className="w-full truncate text-[10px] font-bold tracking-wide opacity-95">
                      {sec.label}
                    </span>
                    <span className="mt-0.5 font-mono text-xs font-bold tabular-nums">
                      {pct !== null ? formatSignedPct(pct) : '—'}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Widget 2 & 3: Top 3 Gainer/Loser Sector Movers + F&O Market Breadth */}
            <div
              className="grid grid-cols-1 gap-4 border-t pt-3 lg:grid-cols-12"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {/* Top 3 Gainer & Top 3 Loser Sector Movers */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:col-span-8">
                {/* Gainers Column */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--status-success)' }}>
                    <TrendingUp className="h-3.5 w-3.5" />
                    <span>Top 3 Gainer Sectors ({baselineMode === 'OPEN' ? 'vs Open' : 'vs Prev'})</span>
                  </div>
                  {topGainers.length === 0 ? (
                    <div className="text-xs py-1" style={{ color: 'var(--text-secondary)' }}>
                      {isFyersConnected ? 'Waiting for sector quotes...' : 'Connect Fyers to populate top sector gainers.'}
                    </div>
                  ) : (
                    <div className="flex flex-col divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                      {topGainers.map((group) => (
                        <div
                          key={group.key}
                          className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onSelectSector(selectedSector === group.key ? null : group.key)
                            }
                            className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            <span>{group.sector}</span>
                            <span className="font-mono tabular-nums" style={{ color: 'var(--status-success)' }}>
                              {formatSignedPct(group[metricKey])}
                            </span>
                          </button>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {group.stocks.map((st) => (
                              <button
                                key={st.symbol}
                                type="button"
                                onClick={() =>
                                  setQuickInspect({
                                    stock: st,
                                    sectorLabel: group.sector,
                                    sectorKey: group.key,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors hover:border-[var(--accent-primary)]"
                                style={{
                                  backgroundColor: 'var(--bg-surface-elevated)',
                                  borderColor:
                                    inspectedSymbol === st.symbol
                                      ? 'var(--accent-primary)'
                                      : 'var(--border-subtle)',
                                  color: 'var(--text-primary)',
                                }}
                              >
                                <span>{st.symbol}</span>
                                <span style={{ color: st[metricKey] >= 0 ? 'var(--status-success)' : 'var(--status-error)' }}>
                                  {formatSignedPct(st[metricKey])}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Losers Column */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--status-error)' }}>
                    <TrendingDown className="h-3.5 w-3.5" />
                    <span>Top 3 Loser Sectors ({baselineMode === 'OPEN' ? 'vs Open' : 'vs Prev'})</span>
                  </div>
                  {topLosers.length === 0 ? (
                    <div className="text-xs py-1" style={{ color: 'var(--text-secondary)' }}>
                      {isFyersConnected ? 'Waiting for sector quotes...' : 'Connect Fyers to populate top sector losers.'}
                    </div>
                  ) : (
                    <div className="flex flex-col divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                      {topLosers.map((group) => (
                        <div
                          key={group.key}
                          className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onSelectSector(selectedSector === group.key ? null : group.key)
                            }
                            className="inline-flex items-center gap-1.5 text-xs font-semibold hover:underline"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            <span>{group.sector}</span>
                            <span className="font-mono tabular-nums" style={{ color: 'var(--status-error)' }}>
                              {formatSignedPct(group[metricKey])}
                            </span>
                          </button>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {group.stocks.map((st) => (
                              <button
                                key={st.symbol}
                                type="button"
                                onClick={() =>
                                  setQuickInspect({
                                    stock: st,
                                    sectorLabel: group.sector,
                                    sectorKey: group.key,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors hover:border-[var(--accent-primary)]"
                                style={{
                                  backgroundColor: 'var(--bg-surface-elevated)',
                                  borderColor:
                                    inspectedSymbol === st.symbol
                                      ? 'var(--accent-primary)'
                                      : 'var(--border-subtle)',
                                  color: 'var(--text-primary)',
                                }}
                              >
                                <span>{st.symbol}</span>
                                <span style={{ color: st[metricKey] >= 0 ? 'var(--status-success)' : 'var(--status-error)' }}>
                                  {formatSignedPct(st[metricKey])}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Widget 3: F&O Market Breadth Bar (Pre-Open vs Live) */}
              <div
                className="flex flex-col justify-between gap-3 border-t pt-3 lg:col-span-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <BreadthMeterRow
                  title="Pre-Open F&O Breadth (09:08–09:14)"
                  subtitle={
                    preOpen.captured_at
                      ? `Frozen @ ${preOpen.captured_at}`
                      : `0 / ${context?.breadth.total_fno ?? 0}`
                  }
                  counts={preOpen}
                  emptyText="Captures & freezes during 09:08–09:14 IST pre-open"
                />

                <BreadthMeterRow
                  title={
                    baselineMode === 'OPEN'
                      ? "Live F&O Breadth (vs Today's Open)"
                      : 'Live F&O Breadth (vs Prev Close)'
                  }
                  subtitle={`${liveBreadth.advances + liveBreadth.declines + liveBreadth.unchanged} / ${context?.breadth.total_fno ?? 0} tracked`}
                  counts={liveBreadth}
                  emptyText={
                    isFyersConnected
                      ? 'Waiting for F&O breadth quotes...'
                      : 'Login with Fyers to track live F&O breadth'
                  }
                />

                {altBreadth.advances + altBreadth.declines + altBreadth.unchanged > 0 && (
                  <div className="font-mono text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {baselineMode === 'OPEN' ? 'vs Prev Close:' : "vs Today's Open:"}{' '}
                    {altBreadth.advances} Adv / {altBreadth.declines} Dec / {altBreadth.unchanged} Unch
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Stock Quick-Inspect Drawer / Modal */}
      {quickInspect && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center bg-black/35 p-4 backdrop-blur-[1px]"
          onClick={() => setQuickInspect(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Quick inspect ${quickInspect.stock.symbol}`}
            className="surface-card w-full max-w-md p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-start justify-between gap-3 border-b pb-3"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--accent-primary)' }}>
                  {quickInspect.sectorLabel} · F&amp;O Mover
                </div>
                <h3 className="mt-0.5 font-display text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                  {quickInspect.stock.symbol}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQuickInspect(null)}
                aria-label="Close quick inspect"
                className="rounded-lg p-1.5 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs tabular-nums">
              <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
                <div style={{ color: 'var(--text-secondary)' }}>LTP</div>
                <div className="mt-1 text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  {formatInr(quickInspect.stock.ltp)}
                </div>
              </div>
              <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
                <div style={{ color: 'var(--text-secondary)' }}>Today&apos;s Open / Prev</div>
                <div className="mt-1 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {formatInr(quickInspect.stock.open)} / {formatInr(quickInspect.stock.prev_close)}
                </div>
              </div>
              <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
                <div style={{ color: 'var(--text-secondary)' }}>Intraday (vs Open)</div>
                <div
                  className="mt-1 text-sm font-bold"
                  style={{
                    color: quickInspect.stock.chg_open_pct >= 0 ? 'var(--status-success)' : 'var(--status-error)',
                  }}
                >
                  {formatSignedPct(quickInspect.stock.chg_open_pct)}
                </div>
              </div>
              <div className="rounded-lg border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
                <div style={{ color: 'var(--text-secondary)' }}>Daily (vs Prev Close)</div>
                <div
                  className="mt-1 text-sm font-bold"
                  style={{
                    color: quickInspect.stock.chg_prev_pct >= 0 ? 'var(--status-success)' : 'var(--status-error)',
                  }}
                >
                  {formatSignedPct(quickInspect.stock.chg_prev_pct)}
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const nextSym =
                    inspectedSymbol === quickInspect.stock.symbol
                      ? null
                      : quickInspect.stock.symbol;
                  onFilterSymbol(nextSym);
                  setQuickInspect(null);
                }}
                className="md-btn md-btn-tonal md-btn-compact flex-1"
              >
                <Filter className="h-3.5 w-3.5" />
                <span>
                  {inspectedSymbol === quickInspect.stock.symbol
                    ? 'Clear Stock Filter'
                    : 'Filter Tables by Stock'}
                </span>
              </button>

              <a
                href={buildFyersChartUrl({ symbol: quickInspect.stock.fyers_symbol, theme })}
                target="_blank"
                rel="noopener noreferrer"
                title={buildFyersChartTitle(quickInspect.stock.fyers_symbol)}
                className="md-btn md-btn-filled md-btn-compact flex-1"
              >
                <span>Open 5m Chart</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
