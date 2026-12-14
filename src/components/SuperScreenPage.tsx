import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Flame,
  Newspaper,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type {
  InstitutionalTradePlan,
  SuperScreenConfig,
  SuperScreenDashboardPayload,
} from '../types';
import { formatInr, formatSignedPct } from '../lib/formatters';
import { buildFyersChartTitle, buildFyersChartUrl } from '../lib/fyersChartUrl';

interface SuperScreenPageProps {
  data: SuperScreenDashboardPayload | null;
  loading: boolean;
  runningEod: boolean;
  refreshingNews: boolean;
  updatingConfig: boolean;
  sectorFilterLabel: string | null;
  sectorUnderlyings: Set<string> | null;
  inspectedSymbol: string | null;
  theme: 'light' | 'dark';
  onUpdateConfig: (partial: Partial<SuperScreenConfig>) => void;
  onRecalculate: () => void;
  onRunEodScan: () => void;
  onUploadMto: (rawText: string) => void;
  onRefreshNews: () => void;
}

export const SuperScreenPage: React.FC<SuperScreenPageProps> = ({
  data,
  loading,
  runningEod,
  refreshingNews,
  updatingConfig,
  sectorFilterLabel,
  sectorUnderlyings,
  inspectedSymbol,
  theme,
  onUpdateConfig,
  onRecalculate,
  onRunEodScan,
  onUploadMto,
  onRefreshNews,
}) => {
  const [minScoreInput, setMinScoreInput] = useState<string>('75');
  const [maxRiskInput, setMaxRiskInput] = useState<string>('2000');
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [ticketEntry, setTicketEntry] = useState<string>('');
  const [ticketSl, setTicketSl] = useState<string>('');
  const [ticketT1, setTicketT1] = useState<string>('');
  const [ticketT2, setTicketT2] = useState<string>('');
  const [copiedPlan, setCopiedPlan] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (data?.config) {
      setMinScoreInput(String(data.config.min_score));
      setMaxRiskInput(String(data.config.max_risk_inr));
    }
  }, [data?.config]);

  const filteredTrades = useMemo(() => {
    const trades = data?.active_trades ?? [];
    return trades.filter((t) => {
      const und = t.underlying.toUpperCase();
      if (sectorUnderlyings && !sectorUnderlyings.has(und)) return false;
      if (inspectedSymbol && und !== inspectedSymbol.toUpperCase()) return false;
      return true;
    });
  }, [data?.active_trades, sectorUnderlyings, inspectedSymbol]);

  const filteredHotlist = useMemo(() => {
    const picks = data?.tomorrows_hotlist.picks ?? [];
    return picks.filter((p) => {
      const und = p.underlying.toUpperCase();
      if (sectorUnderlyings && !sectorUnderlyings.has(und)) return false;
      if (inspectedSymbol && und !== inspectedSymbol.toUpperCase()) return false;
      return true;
    });
  }, [data?.tomorrows_hotlist.picks, sectorUnderlyings, inspectedSymbol]);

  const hotPickSet = useMemo(
    () => new Set((data?.tomorrows_hotlist.picks ?? []).map((p) => p.underlying.toUpperCase())),
    [data?.tomorrows_hotlist.picks],
  );

  const newsEntries = useMemo(() => {
    const map = data?.morning_news.stocks_in_news ?? {};
    const list: Array<{
      underlying: string;
      isHotPick: boolean;
      article: (typeof map)[string][number];
    }> = [];
    for (const [und, articles] of Object.entries(map)) {
      const upper = und.toUpperCase();
      if (sectorUnderlyings && !sectorUnderlyings.has(upper)) continue;
      if (inspectedSymbol && upper !== inspectedSymbol.toUpperCase()) continue;
      for (const art of articles) {
        list.push({
          underlying: upper,
          isHotPick: hotPickSet.has(upper),
          article: art,
        });
      }
    }
    list.sort((a, b) => Number(b.isHotPick) - Number(a.isHotPick));
    return list;
  }, [data?.morning_news.stocks_in_news, hotPickSet, sectorUnderlyings, inspectedSymbol]);

  const activeTicketTrade: InstitutionalTradePlan | null = useMemo(() => {
    if (filteredTrades.length === 0) return null;
    if (selectedSymbol) {
      const found = filteredTrades.find((t) => t.symbol === selectedSymbol);
      if (found) return found;
    }
    return filteredTrades[0];
  }, [filteredTrades, selectedSymbol]);

  useEffect(() => {
    if (!activeTicketTrade) return;
    setTicketEntry(String(activeTicketTrade.entry_price));
    setTicketSl(String(activeTicketTrade.stop_loss));
    setTicketT1(String(activeTicketTrade.target_1));
    setTicketT2(String(activeTicketTrade.target_2));
  }, [activeTicketTrade]);

  const ticketSizing = useMemo(() => {
    const entry = Number(ticketEntry) || 0;
    const sl = Number(ticketSl) || 0;
    const maxRisk = Number(maxRiskInput) || data?.config.max_risk_inr || 2000;
    const riskPerShare = Math.max(0.05, Math.abs(entry - sl));
    const slPct = entry > 0 ? (riskPerShare / entry) * 100 : 0;
    const qty = entry > 0 ? Math.max(1, Math.floor(maxRisk / riskPerShare)) : 0;
    const lotSize = activeTicketTrade?.lot_size ?? 1;
    const lots = lotSize > 0 ? qty / lotSize : 0;
    return {
      riskPerShare: Number(riskPerShare.toFixed(2)),
      slPct: Number(slPct.toFixed(2)),
      qty,
      lots: Number(lots.toFixed(2)),
      lotSize,
      maxRisk,
    };
  }, [ticketEntry, ticketSl, maxRiskInput, data?.config.max_risk_inr, activeTicketTrade]);

  const handleApplyConfig = () => {
    onUpdateConfig({
      min_score: Number(minScoreInput) || 75,
      max_risk_inr: Number(maxRiskInput) || 2000,
    });
  };

  const handleCopyTradePlan = async () => {
    if (!activeTicketTrade) return;
    const planText = [
      `${activeTicketTrade.underlying} [${activeTicketTrade.hot_tier} • ${activeTicketTrade.score}/100]`,
      `Direction: ${activeTicketTrade.direction}`,
      `Entry: ₹${ticketEntry} | SL: ₹${ticketSl} (${ticketSizing.slPct}%)`,
      `Target 1 (1.5R): ₹${ticketT1} | Target 2 (2.5R): ₹${ticketT2}`,
      `Qty (1R ₹${ticketSizing.maxRisk}): ${ticketSizing.qty} shares (${ticketSizing.lots} lots)`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(planText);
      setCopiedPlan(true);
      window.setTimeout(() => setCopiedPlan(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUploadMto(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const oiBudget = data?.oi_budget_status;

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-6 lg:px-8">
      {/* Top Banner + Standard Plan OI Budget Pill */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--accent-primary)' }}>
            <Flame className="h-3.5 w-3.5" />
            <span>Two-Stage Institutional Super Screen</span>
            {sectorFilterLabel && (
              <span className="rounded-md px-2 py-0.5 text-[11px]" style={{ backgroundColor: 'var(--bg-surface-elevated)', color: 'var(--text-primary)' }}>
                Sector: {sectorFilterLabel}
              </span>
            )}
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight mt-0.5" style={{ color: 'var(--text-primary)' }}>
            Institutional Hot Picks &amp; Live Trade Generator
          </h1>
        </div>

        {oiBudget && (
          <div
            className="flex flex-wrap items-center gap-2.5 rounded-xl border px-3.5 py-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <ShieldCheck className="h-4 w-4 shrink-0" style={{ color: 'var(--status-success)' }} />
            <span>
              <strong style={{ color: 'var(--text-primary)' }}>Free-Plan OI Guard:</strong> Top {oiBudget.max_candidates} candidates / {Math.round(oiBudget.poll_interval_sec / 60)}m (09:30–15:15) · Cap{' '}
              <span className="font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
                {oiBudget.daily_requests_used}/{oiBudget.daily_hard_cap}
              </span>
              {oiBudget.tracked_futures_count > 0 ? ` · ${oiBudget.tracked_futures_count} FUT tracked` : ''}
            </span>
            {oiBudget.paused_reason && (
              <span className="font-medium" style={{ color: 'var(--status-warning)' }}>
                ({oiBudget.paused_reason})
              </span>
            )}
          </div>
        )}
      </div>

      {/* Upper Grid: Stage 2 Live Confirmation + 1R Trade Execution Ticket */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left: Stage 2 Institutional Trade Radar */}
        <section className="surface-card flex flex-col p-5 xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                STAGE 2 LIVE CONFIRMATION • 09:15–15:15 IST
              </div>
              <h2 className="font-display text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                Actionable Institutional Trade Radar ({filteredTrades.length})
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5 text-xs">
                <label htmlFor="ss-min-score" style={{ color: 'var(--text-secondary)' }}>Min Score</label>
                <input
                  id="ss-min-score"
                  type="number"
                  min={40}
                  max={95}
                  step={5}
                  value={minScoreInput}
                  onChange={(e) => setMinScoreInput(e.target.value)}
                  className="w-16 rounded-lg border px-2 py-1.5 font-mono text-xs tabular-nums"
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <label htmlFor="ss-max-risk" style={{ color: 'var(--text-secondary)' }}>1R Risk (₹)</label>
                <input
                  id="ss-max-risk"
                  type="number"
                  min={500}
                  step={500}
                  value={maxRiskInput}
                  onChange={(e) => setMaxRiskInput(e.target.value)}
                  className="w-24 rounded-lg border px-2 py-1.5 font-mono text-xs tabular-nums"
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
              <button
                type="button"
                onClick={handleApplyConfig}
                disabled={updatingConfig}
                className="md-btn md-btn-tonal md-btn-compact"
              >
                Apply
              </button>
              <button
                type="button"
                onClick={onRecalculate}
                disabled={loading}
                className="md-btn md-btn-outlined md-btn-compact"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Recalculate</span>
              </button>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b font-mono text-[11px] uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="py-2.5 pr-3">Symbol &amp; Tier</th>
                  <th className="py-2.5 px-2">Score</th>
                  <th className="py-2.5 px-2">Confluence</th>
                  <th className="py-2.5 px-2 text-right">LTP</th>
                  <th className="py-2.5 px-2 text-right">vs Open</th>
                  <th className="py-2.5 px-2 text-right">VWAP</th>
                  <th className="py-2.5 px-2 text-right">Fut OI</th>
                  <th className="py-2.5 pl-2">Trade Plan (Entry · SL · T1 · T2)</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {filteredTrades.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                      No setups meet score ≥ {data?.config.min_score ?? 75} yet. Check <strong>Tomorrow&apos;s Probable Hot Picks</strong> below for EOD Institutional candidates, or wait for live market confirmation (`09:15–15:15 IST`).
                    </td>
                  </tr>
                ) : (
                  filteredTrades.map((trade) => {
                    const isSelected = activeTicketTrade?.symbol === trade.symbol;
                    const tierStyle =
                      trade.hot_tier === 'SUPER_HOT'
                        ? { backgroundColor: '#15803D', color: '#ECFDF5' }
                        : trade.hot_tier === 'HOT_NEWS'
                          ? { backgroundColor: 'rgba(217, 119, 6, 0.2)', color: '#F59E0B' }
                          : { backgroundColor: 'var(--bg-surface-elevated)', color: 'var(--text-primary)' };

                    return (
                      <tr
                        key={trade.symbol}
                        onClick={() => setSelectedSymbol(trade.symbol)}
                        className="cursor-pointer transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                        style={
                          isSelected
                            ? { backgroundColor: 'color-mix(in srgb, var(--accent-primary) 8%, transparent)' }
                            : undefined
                        }
                      >
                        <td className="py-2.5 pr-3 align-top">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold" style={{ color: 'var(--text-primary)' }}>
                                {trade.underlying}
                              </span>
                              <span
                                className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold"
                                style={
                                  trade.direction === 'LONG'
                                    ? { backgroundColor: 'var(--status-success-bg)', color: 'var(--status-success)' }
                                    : { backgroundColor: 'var(--status-error-bg)', color: 'var(--status-error)' }
                                }
                              >
                                {trade.direction}
                              </span>
                            </div>
                            <span className="inline-block w-fit rounded px-1.5 py-0.5 font-mono text-[10px] font-bold" style={tierStyle}>
                              {trade.hot_tier.replace('_', ' ')}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 align-top font-mono font-bold tabular-nums" style={{ color: 'var(--accent-primary)' }}>
                          {trade.score}
                        </td>
                        <td className="py-2.5 px-2 align-top">
                          <div className="flex flex-wrap gap-1 max-w-[230px]">
                            {trade.confirmations.slice(0, 4).map((tag) => (
                              <span
                                key={tag}
                                className="rounded border px-1.5 py-0.5 text-[10px]"
                                style={{
                                  borderColor: 'var(--border-subtle)',
                                  backgroundColor: 'var(--bg-surface-elevated)',
                                  color: 'var(--text-secondary)',
                                }}
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 align-top text-right font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
                          {formatInr(trade.ltp)}
                        </td>
                        <td
                          className="py-2.5 px-2 align-top text-right font-mono font-semibold tabular-nums"
                          style={{ color: trade.chg_open_pct >= 0 ? 'var(--status-success)' : 'var(--status-error)' }}
                        >
                          {formatSignedPct(trade.chg_open_pct)}
                        </td>
                        <td className="py-2.5 px-2 align-top text-right font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          {formatInr(trade.vwap)}
                        </td>
                        <td className="py-2.5 px-2 align-top text-right font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          {trade.oi_available ? formatSignedPct(trade.oi_change_pct) : '—'}
                        </td>
                        <td className="py-2.5 pl-2 align-top font-mono text-[11px] tabular-nums">
                          <div style={{ color: 'var(--text-primary)' }}>
                            E: {trade.entry_price} · <span style={{ color: 'var(--status-error)' }}>SL: {trade.stop_loss}</span>
                          </div>
                          <div style={{ color: 'var(--status-success)' }}>
                            T1: {trade.target_1} · T2: {trade.target_2} ({trade.recommended_qty} sh)
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: Pro Trade Execution & 1R Position Sizer */}
        <aside className="surface-card flex flex-col justify-between p-5 xl:col-span-4">
          <div>
            <div className="flex items-start justify-between gap-2 pb-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
              <div>
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                  1R POSITION SIZER
                </div>
                <h2 className="font-display text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                  Pro Execution Ticket
                </h2>
              </div>
              {activeTicketTrade && (
                <span
                  className="rounded-md px-2 py-1 font-mono text-[11px] font-bold"
                  style={
                    activeTicketTrade.direction === 'LONG'
                      ? { backgroundColor: 'var(--status-success-bg)', color: 'var(--status-success)' }
                      : { backgroundColor: 'var(--status-error-bg)', color: 'var(--status-error)' }
                  }
                >
                  {activeTicketTrade.direction === 'LONG' ? 'BUY / LONG' : 'SELL / SHORT'}
                </span>
              )}
            </div>

            {!activeTicketTrade ? (
              <div className="py-10 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                Select a live setup row to populate Entry, Structural Stop-Loss, Targets (1.5R / 2.5R), and 1R position size.
              </div>
            ) : (
              <div className="mt-4 flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                    {activeTicketTrade.underlying}
                  </span>
                  <span
                    className="rounded-md px-2.5 py-1 font-mono text-xs font-bold"
                    style={{ backgroundColor: '#15803D', color: '#ECFDF5' }}
                  >
                    {activeTicketTrade.hot_tier.replace('_', ' ')} · {activeTicketTrade.score}/100
                  </span>
                </div>

                {activeTicketTrade.wide_sl_warning && (
                  <div
                    className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: 'var(--status-warning-bg)',
                      borderColor: 'var(--status-warning)',
                      color: 'var(--status-warning)',
                    }}
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>Wide stop-loss (&gt;{data?.config.max_sl_pct ?? 1.35}%). Position size auto-scaled down for 1R protection.</span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-secondary)' }}>Trigger Entry (₹)</span>
                    <input
                      type="number"
                      step="0.05"
                      value={ticketEntry}
                      onChange={(e) => setTicketEntry(e.target.value)}
                      className="rounded-lg border px-2.5 py-2 font-mono text-sm font-semibold tabular-nums"
                      style={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-secondary)' }}>Structural SL (1R)</span>
                    <input
                      type="number"
                      step="0.05"
                      value={ticketSl}
                      onChange={(e) => setTicketSl(e.target.value)}
                      className="rounded-lg border px-2.5 py-2 font-mono text-sm font-semibold tabular-nums"
                      style={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--status-error)',
                      }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-secondary)' }}>Target 1 (1.5R)</span>
                    <input
                      type="number"
                      step="0.05"
                      value={ticketT1}
                      onChange={(e) => setTicketT1(e.target.value)}
                      className="rounded-lg border px-2.5 py-2 font-mono text-sm font-semibold tabular-nums"
                      style={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--status-success)',
                      }}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span style={{ color: 'var(--text-secondary)' }}>Target 2 (2.5R)</span>
                    <input
                      type="number"
                      step="0.05"
                      value={ticketT2}
                      onChange={(e) => setTicketT2(e.target.value)}
                      className="rounded-lg border px-2.5 py-2 font-mono text-sm font-semibold tabular-nums"
                      style={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--status-success)',
                      }}
                    />
                  </label>
                </div>

                <div
                  className="flex flex-col gap-2 rounded-xl border p-3.5 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--text-secondary)' }}>Max Capital Risk (1R)</span>
                    <strong className="font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
                      {formatInr(ticketSizing.maxRisk)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--text-secondary)' }}>Stop-Loss Distance</span>
                    <strong className="font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
                      {ticketSizing.slPct}% (₹{ticketSizing.riskPerShare})
                    </strong>
                  </div>
                  <div className="my-0.5 border-t" style={{ borderColor: 'var(--border-subtle)' }} />
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>Recommended Equity Qty</span>
                    <strong className="font-mono tabular-nums" style={{ color: 'var(--accent-primary)' }}>
                      {ticketSizing.qty} Shares
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--text-secondary)' }}>F&amp;O Lot Equivalent</span>
                    <strong className="font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
                      {ticketSizing.lots} Lots (Lot: {ticketSizing.lotSize})
                    </strong>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <a
                    href={buildFyersChartUrl({ symbol: activeTicketTrade.symbol, theme })}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={buildFyersChartTitle(activeTicketTrade.symbol)}
                    className="md-btn md-btn-filled w-full justify-center"
                  >
                    <span>Open Fyers 5m Chart &amp; Levels</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyTradePlan()}
                    className="md-btn md-btn-outlined w-full justify-center"
                  >
                    {copiedPlan ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedPlan ? 'Copied Trade Plan' : 'Copy Trade Plan to Clipboard'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Lower Grid: Stage 1 Tonight's Hot Picks (EOD) + Stage 2 Morning News Feed */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Stage 1: Tomorrow's Probable Hot Picks */}
        <section className="surface-card flex flex-col p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                STAGE 1 HOMEWORK • READY FROM SAVED SESSION DATA ({data?.tomorrows_hotlist.session_date ?? '—'})
              </div>
              <h2 className="font-display text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                Tomorrow&apos;s Probable Hot Picks ({filteredHotlist.length})
              </h2>
              <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                MTO: {data?.tomorrows_hotlist.mto_status ?? '—'} · Deals: {data?.tomorrows_hotlist.deals_status ?? '—'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".dat,.csv,.txt"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={runningEod}
                title="Upload NSE MTO_DDMMYYYY.DAT or CSV delivery file"
                className="md-btn md-btn-outlined md-btn-compact"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Upload MTO</span>
              </button>
              <button
                type="button"
                onClick={onRunEodScan}
                disabled={runningEod}
                className="md-btn md-btn-tonal md-btn-compact"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${runningEod ? 'animate-spin' : ''}`} />
                <span>{runningEod ? 'Scanning...' : 'Run EOD Scan'}</span>
              </button>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b font-mono text-[11px] uppercase" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                  <th className="py-2 pr-2">Symbol</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2 text-right">Score</th>
                  <th className="py-2 px-2 text-right">Close</th>
                  <th className="py-2 px-2 text-right">45m Vol / Deliv</th>
                  <th className="py-2 pl-2">Institutional Footprint</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {filteredHotlist.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                      Click <strong>Run EOD Scan</strong> to scan your 218 F&amp;O 1m shards + NSE delivery/deals for tomorrow&apos;s Hot Picks (uses 0 Fyers API calls).
                    </td>
                  </tr>
                ) : (
                  filteredHotlist.map((pick) => (
                    <tr key={pick.symbol}>
                      <td className="py-2.5 pr-2 font-mono font-bold" style={{ color: 'var(--text-primary)' }}>
                        <a
                          href={buildFyersChartUrl({ symbol: pick.symbol, theme })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:underline"
                        >
                          {pick.underlying}
                        </a>
                      </td>
                      <td className="py-2.5 px-2">
                        <span
                          className="inline-flex items-center rounded px-2 py-0.5 font-mono text-[10px] font-bold"
                          style={{
                            backgroundColor: 'rgba(217, 119, 6, 0.18)',
                            color: '#D97706',
                            border: '1px solid rgba(217, 119, 6, 0.35)',
                          }}
                        >
                          HOT PICK · {pick.bias}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-bold tabular-nums" style={{ color: 'var(--accent-primary)' }}>
                        {pick.eod_score}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
                        <div>{formatInr(pick.close)}</div>
                        <div
                          className="text-[10px]"
                          style={{ color: pick.day_chg_pct >= 0 ? 'var(--status-success)' : 'var(--status-error)' }}
                        >
                          {formatSignedPct(pick.day_chg_pct)}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        <div>45m: {pick.final_45m_vol_pct}%</div>
                        <div className="text-[10px]">
                          Deliv: {pick.deliv_pct !== null ? `${pick.deliv_pct}%` : '—'}
                        </div>
                      </td>
                      <td className="py-2.5 pl-2">
                        <div className="flex flex-wrap gap-1">
                          {pick.reasons.map((r) => (
                            <span
                              key={r}
                              className="rounded border px-1.5 py-0.5 text-[10px]"
                              style={{
                                borderColor: 'var(--border-subtle)',
                                backgroundColor: 'var(--bg-surface-elevated)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Stage 2: Morning Catalyst & News Feed */}
        <section className="surface-card flex flex-col p-5 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                STAGE 2 MORNING CATALYST • 08:45–09:12 IST
              </div>
              <h2 className="font-display text-lg font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                <Newspaper className="h-4 w-4" />
                <span>Morning Catalyst Feed ({newsEntries.length})</span>
              </h2>
            </div>

            <button
              type="button"
              onClick={onRefreshNews}
              disabled={refreshingNews}
              className="md-btn md-btn-tonal md-btn-compact"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingNews ? 'animate-spin' : ''}`} />
              <span>{refreshingNews ? 'Fetching...' : 'Refresh News'}</span>
            </button>
          </div>

          <div className="mt-3 flex flex-col gap-2.5 max-h-[520px] overflow-y-auto pr-1">
            {newsEntries.length === 0 ? (
              <div className="py-8 text-center text-sm" style={{ color: 'var(--text-secondary)' }}>
                Click <strong>Refresh News</strong> (or wait for the scheduled `08:45 / 09:05 IST` scan) to match NDTV Profit &amp; Zee Business headlines against your 218 F&amp;O stocks.
              </div>
            ) : (
              newsEntries.map((item, idx) => (
                <a
                  key={`${item.underlying}-${idx}`}
                  href={item.article.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex flex-col gap-1.5 rounded-xl border p-3 transition-colors hover:border-[var(--accent-primary)]"
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                        {item.underlying}
                      </span>
                      {item.isHotPick && (
                        <span
                          className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold"
                          style={{ backgroundColor: '#15803D', color: '#ECFDF5' }}
                        >
                          HOT PICK IN NEWS
                        </span>
                      )}
                    </div>
                    <span
                      className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                      style={
                        item.article.sentiment === 'BULLISH'
                          ? { backgroundColor: 'var(--status-success-bg)', color: 'var(--status-success)' }
                          : item.article.sentiment === 'BEARISH'
                            ? { backgroundColor: 'var(--status-error-bg)', color: 'var(--status-error)' }
                            : { backgroundColor: 'var(--bg-surface)', color: 'var(--text-secondary)' }
                      }
                    >
                      {item.article.source} · {item.article.sentiment}
                    </span>
                  </div>
                  <div className="text-xs leading-snug" style={{ color: 'var(--text-primary)' }}>
                    {item.article.title}
                  </div>
                </a>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
