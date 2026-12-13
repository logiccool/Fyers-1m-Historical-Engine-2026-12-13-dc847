import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Database,
  ExternalLink,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  AppRoute,
  Screener1DashboardPayload,
  Screener2DashboardPayload,
  Screener3DashboardPayload,
  SystemStatusPayload,
} from '../types';
import {
  formatExpiryCountdown,
  formatSignedPct,
  formatVolume,
} from '../lib/formatters';
import { buildFyersChartTitle, buildFyersChartUrl } from '../lib/fyersChartUrl';

interface HomePageProps {
  status: SystemStatusPayload | null;
  screener1: Screener1DashboardPayload | null;
  screener2: Screener2DashboardPayload | null;
  screener3: Screener3DashboardPayload | null;
  screenerLoading: boolean;
  sectorFilterLabel?: string | null;
  sectorUnderlyings?: Set<string> | null;
  inspectedSymbol?: string | null;
  connectingOAuth: boolean;
  runningTotp: boolean;
  bannerNotice: { type: 'info' | 'error' | 'success'; text: string } | null;
  onDismissBanner: () => void;
  theme: 'light' | 'dark';
  onNavigate: (route: AppRoute) => void;
  onConnectOAuth: () => void;
  onTotpRefresh: () => void;
  onDisconnect: () => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  status,
  screener1,
  screener2,
  screener3,
  screenerLoading,
  sectorFilterLabel,
  sectorUnderlyings,
  inspectedSymbol,
  connectingOAuth,
  runningTotp,
  bannerNotice,
  onDismissBanner,
  theme,
  onNavigate,
  onConnectOAuth,
  onTotpRefresh,
  onDisconnect,
}) => {
  const matchesFilter = (underlying: string) => {
    const u = underlying.toUpperCase();
    if (sectorUnderlyings && !sectorUnderlyings.has(u)) return false;
    if (inspectedSymbol && u !== inspectedSymbol.toUpperCase()) return false;
    return true;
  };

  const s1Matches = (screener1?.latest_session.matches ?? []).filter((m) =>
    matchesFilter(m.underlying),
  );
  const s1Preview = s1Matches.slice(0, 3);
  const s1Backtest = screener1?.backtest_history;

  const s2Matches = (screener2?.latest_session.matches ?? []).filter((m) =>
    matchesFilter(m.underlying),
  );
  const s2Preview = s2Matches.slice(0, 3);
  const s2Backtest = screener2?.backtest_history;
  const s2Threshold = screener2?.min_turnover_cr ?? 20;

  const s3Matches = (screener3?.latest_session.matches ?? []).filter((m) =>
    matchesFilter(m.underlying),
  );
  const s3Preview = s3Matches.slice(0, 3);
  const s3Backtest = screener3?.backtest_history;
  const s3Rules = screener3?.rules;

  const authStatus = status?.auth_status ?? 'DISCONNECTED';
  const isConnected = authStatus === 'CONNECTED' || authStatus === 'EXPIRING_SOON';

  const authLabel =
    authStatus === 'CONNECTED'
      ? 'Connected'
      : authStatus === 'EXPIRING_SOON'
        ? 'Expiring Soon'
        : authStatus === 'EXPIRED'
          ? 'Session Expired'
          : 'Not Connected';

  const authBadgeStyle =
    authStatus === 'CONNECTED'
      ? { color: 'var(--status-success)', backgroundColor: 'var(--status-success-bg)' }
      : authStatus === 'EXPIRING_SOON'
        ? { color: 'var(--status-warning)', backgroundColor: 'var(--status-warning-bg)' }
        : { color: 'var(--status-error)', backgroundColor: 'var(--status-error-bg)' };

  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col gap-10 px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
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
            onClick={onDismissBanner}
            className="text-xs font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Clean Hero + Direct Fyers Account Login */}
      <section className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between gap-8 py-2">
          <div className="flex flex-col gap-4">
            <div
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>
                {status ? `${status.counts.synced} / ${status.counts.total} NSE F&O Stocks` : 'NSE F&O Universe'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {screener2?.latest_session.date_label ??
                  screener1?.latest_session.date_label ??
                  'Loading latest session...'}
              </span>
            </div>

            <h1
              className="font-display font-bold tracking-tight"
              style={{
                fontSize: 'clamp(2.1rem, 3.6vw, 3.1rem)',
                lineHeight: 1.12,
                textWrap: 'balance',
                color: 'var(--text-primary)',
              }}
            >
              NSE F&amp;O Opening Breakouts
            </h1>

            <p
              className="max-w-xl text-base leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              Scan opening 5m volume, 15m turnover, and first 15-minute 20-day momentum breakouts
              across active NSE F&amp;O stocks, review multi-month historical follow-through, and
              open Fyers 5-minute charts from any match.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('screener1')}
              className="md-btn md-btn-tonal max-w-full !h-auto min-h-[44px] !whitespace-normal !px-4 sm:!px-5 py-2.5 text-left leading-snug"
            >
              <span>Opening 5-Minute High Volume Breakout</span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('screener2')}
              className="md-btn md-btn-filled max-w-full !h-auto min-h-[44px] !whitespace-normal !px-4 sm:!px-5 py-2.5 text-left leading-snug"
            >
              <span>Opening 15-Minute High Turnover Breakout</span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('screener3')}
              className="md-btn md-btn-tonal max-w-full !h-auto min-h-[44px] !whitespace-normal !px-4 sm:!px-5 py-2.5 text-left leading-snug"
            >
              <span>Daily 20-Day High Momentum Breakout</span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </button>
          </div>
        </div>

        {/* Dedicated Fyers Account Login Panel */}
        <div className="lg:col-span-5 surface-card flex flex-col justify-between gap-6 p-6 sm:p-7">
          <div className="flex flex-col gap-4">
            <div
              className="flex items-start justify-between gap-3 border-b pb-4"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <h2 className="font-display text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                  Fyers Account Login
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Live 09:15–09:30 ticks &amp; market sync
                </p>
              </div>
              <span
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold shrink-0"
                style={authBadgeStyle}
              >
                {isConnected ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" />
                )}
                <span>{authLabel}</span>
              </span>
            </div>

            <div className="flex flex-col gap-2.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="shrink-0" style={{ color: 'var(--text-secondary)' }}>Session Status</span>
                <span className="font-medium text-right" style={{ color: 'var(--text-primary)' }}>
                  {isConnected
                    ? formatExpiryCountdown(status?.auth_expires_at ?? null)
                    : 'Sign in with Fyers'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-secondary)' }}>App Client ID</span>
                <span className="font-mono text-xs" style={{ color: 'var(--text-primary)' }}>
                  {status?.app_id_masked ?? 'Not configured'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span style={{ color: 'var(--text-secondary)' }}>Plan &amp; Auth Mode</span>
                <span className="font-mono text-xs" style={{ color: 'var(--text-primary)' }}>
                  {status?.plan_tier ?? 'STANDARD'}
                  {status?.auth_method && isConnected ? ` · ${status.auth_method.toUpperCase()}` : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t pt-5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={onConnectOAuth}
                disabled={connectingOAuth}
                className={`md-btn flex-1 ${isConnected ? 'md-btn-outlined' : 'md-btn-filled'}`}
              >
                <KeyRound className="h-4 w-4" />
                <span>
                  {connectingOAuth
                    ? 'Waiting for Fyers...'
                    : isConnected
                      ? 'Reconnect Fyers Account'
                      : 'Login with Fyers'}
                </span>
              </button>

              {status?.has_totp_credentials && (
                <button
                  type="button"
                  onClick={onTotpRefresh}
                  disabled={runningTotp}
                  className="md-btn md-btn-tonal"
                  title="Auto-login using stored Fyers TOTP & PIN"
                >
                  <RefreshCw className={`h-4 w-4 ${runningTotp ? 'animate-spin' : ''}`} />
                  <span>{runningTotp ? 'Logging in...' : 'Auto-Login'}</span>
                </button>
              )}

              {isConnected && (
                <button
                  type="button"
                  onClick={onDisconnect}
                  className="md-btn md-btn-outlined px-3.5"
                  aria-label="Logout Fyers session"
                  title="Logout Fyers session"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="inline-flex items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium transition-colors hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span className="inline-flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5" />
                <span>Data Engine &amp; Universe Sync ({status ? `${status.counts.synced}/${status.counts.total}` : '—'})</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Clean 3-Card Screeners Grid */}
      <section aria-label="Available Screeners" className="flex flex-col gap-5">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Screeners
            {sectorFilterLabel ? ` · ${sectorFilterLabel}` : ''}
            {inspectedSymbol ? ` · ${inspectedSymbol}` : ''}
          </h2>
          <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
            3 Active Strategies
          </span>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 items-stretch">
          {/* Screener 1 Card */}
          <div className="surface-card flex flex-col justify-between gap-6 p-6 sm:p-7">
            <div className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    09:15 – 09:19 IST · Volume Breakout
                  </div>
                  <h3 className="mt-1 font-display text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                    Opening 5-Minute High Volume Breakout
                  </h3>
                </div>
                <span className="font-mono text-xs font-semibold shrink-0" style={{ color: 'var(--accent-primary)' }}>
                  {screenerLoading ? '...' : `${s1Matches.length} matches`}
                </span>
              </div>

              <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Flags stocks whose opening 09:15–09:19 cumulative volume exceeds the highest single
                5-minute candle across the previous 3 trading days.
              </p>

              {/* Top 3 Latest Matches Preview */}
              <div className="divide-y border-t border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                {s1Preview.length === 0 ? (
                  <div className="py-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {screenerLoading ? 'Loading latest session matches...' : 'No matches in the latest indexed session.'}
                  </div>
                ) : (
                  s1Preview.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-sm"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <a
                          href={buildFyersChartUrl({ symbol: item.symbol, theme })}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={buildFyersChartTitle(item.symbol, item.dateKey)}
                          className="group inline-flex items-center gap-1 font-mono font-semibold hover:underline underline-offset-4 hover:text-[var(--accent-primary)]"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <span>{item.underlying}</span>
                          <ExternalLink className="h-3 w-3 opacity-50 group-hover:opacity-100" />
                        </a>
                        <span
                          className="inline-flex items-center gap-1 text-xs font-mono"
                          style={{
                            color: item.bias === 'BULLISH' ? 'var(--status-success)' : 'var(--status-error)',
                          }}
                        >
                          {item.bias === 'BULLISH' ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                          {formatSignedPct(item.candleChangePct)}
                        </span>
                      </div>
                      <div className="font-mono text-xs tabular-nums shrink-0" style={{ color: 'var(--text-secondary)' }}>
                        Vol {formatVolume(item.volume0915)} · <strong style={{ color: 'var(--accent-primary)' }}>{item.breakoutRatio.toFixed(2)}x</strong>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                <span>90D Triggers: {s1Backtest ? s1Backtest.total_triggers.toLocaleString('en-IN') : '—'}</span>
                <span>Avg: {s1Backtest ? `${s1Backtest.avg_triggers_per_day}/day` : '—'}</span>
                <span>Bullish: {s1Backtest ? `${s1Backtest.bullish_pct}%` : '—'}</span>
              </div>

              <button
                type="button"
                onClick={() => onNavigate('screener1')}
                className="md-btn md-btn-tonal w-full justify-between !h-auto min-h-[44px] !whitespace-normal !px-4 sm:!px-5 py-2.5 text-left leading-snug"
              >
                <span>Opening 5-Minute High Volume Breakout</span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </button>
            </div>
          </div>

          {/* Screener 2 Card */}
          <div className="surface-card flex flex-col justify-between gap-6 p-6 sm:p-7">
            <div className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    09:15 – 09:29 IST · Threshold &gt;= ₹{s2Threshold} Cr
                  </div>
                  <h3 className="mt-1 font-display text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                    Opening 15-Minute High Turnover Breakout
                  </h3>
                </div>
                <span className="font-mono text-xs font-semibold shrink-0" style={{ color: 'var(--accent-primary)' }}>
                  {screener2 ? `${s2Matches.length} matches` : '...'}
                </span>
              </div>

              <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Tracks cumulative 09:15–09:29 trading value across NSE F&amp;O equities and alerts
                immediately when turnover crosses your configured ₹ Crore limit.
              </p>

              {/* Top 3 Latest Matches Preview */}
              <div className="divide-y border-t border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                {s2Preview.length === 0 ? (
                  <div className="py-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {screener2 ? `No stocks >= ₹${s2Threshold} Cr in latest session.` : 'Loading 15m turnover matrix...'}
                  </div>
                ) : (
                  s2Preview.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-sm"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <a
                          href={buildFyersChartUrl({ symbol: item.symbol, theme })}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={buildFyersChartTitle(item.symbol, item.dateKey)}
                          className="group inline-flex items-center gap-1 font-mono font-semibold hover:underline underline-offset-4 hover:text-[var(--accent-primary)]"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <span>{item.underlying}</span>
                          <ExternalLink className="h-3 w-3 opacity-50 group-hover:opacity-100" />
                        </a>
                        <span
                          className="inline-flex items-center gap-1 text-xs font-mono"
                          style={{
                            color: item.bias === 'BULLISH' ? 'var(--status-success)' : 'var(--status-error)',
                          }}
                        >
                          {item.bias === 'BULLISH' ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                          {formatSignedPct(item.candleChangePct)}
                        </span>
                      </div>
                      <div className="font-mono text-xs tabular-nums shrink-0" style={{ color: 'var(--text-secondary)' }}>
                        Vol {formatVolume(item.volume15m)} · <strong style={{ color: 'var(--accent-primary)' }}>₹{item.turnoverCr.toFixed(2)} Cr</strong>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                <span>90D Triggers: {s2Backtest ? s2Backtest.total_triggers.toLocaleString('en-IN') : '—'}</span>
                <span>Avg: {s2Backtest ? `${s2Backtest.avg_triggers_per_day}/day` : '—'}</span>
                <span>Bullish: {s2Backtest ? `${s2Backtest.bullish_pct}%` : '—'}</span>
              </div>

              <button
                type="button"
                onClick={() => onNavigate('screener2')}
                className="md-btn md-btn-filled w-full justify-between !h-auto min-h-[44px] !whitespace-normal !px-4 sm:!px-5 py-2.5 text-left leading-snug"
              >
                <span>Opening 15-Minute High Turnover Breakout</span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </button>
            </div>
          </div>

          {/* Screener 3 Card */}
          <div className="surface-card flex flex-col justify-between gap-6 p-6 sm:p-7">
            <div className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                    09:15 – 09:29 IST · 15m &gt; ₹{s3Rules?.min_turnover_cr ?? 20} Cr
                  </div>
                  <h3 className="mt-1 font-display text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                    Daily 20-Day High Momentum Breakout
                  </h3>
                </div>
                <span className="font-mono text-xs font-semibold shrink-0" style={{ color: 'var(--accent-primary)' }}>
                  {screener3 ? `${s3Matches.length} matches` : '...'}
                </span>
              </div>

              <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Flags stocks whose first 15-minute candle closes above their{' '}
                {s3Rules?.high_lookback_days ?? 20}-day high with +2% gain and strong opening 15m
                turnover, plus optional RSI &amp; volume filters.
              </p>

              {/* Top 3 Latest Matches Preview */}
              <div className="divide-y border-t border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                {s3Preview.length === 0 ? (
                  <div className="py-4 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {screener3
                      ? 'No stocks qualified in latest session under active rules.'
                      : 'Loading Daily 1D breakout matrix...'}
                  </div>
                ) : (
                  s3Preview.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-sm"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <a
                          href={buildFyersChartUrl({ symbol: item.symbol, theme })}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={buildFyersChartTitle(item.symbol, item.dateKey)}
                          className="group inline-flex items-center gap-1 font-mono font-semibold hover:underline underline-offset-4 hover:text-[var(--accent-primary)]"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <span>{item.underlying}</span>
                          <ExternalLink className="h-3 w-3 opacity-50 group-hover:opacity-100" />
                        </a>
                        <span
                          className="inline-flex items-center gap-1 text-xs font-mono"
                          style={{
                            color: item.change1dPct >= 0 ? 'var(--status-success)' : 'var(--status-error)',
                          }}
                        >
                          {formatSignedPct(item.change1dPct)}
                        </span>
                      </div>
                      <div className="font-mono text-xs tabular-nums shrink-0" style={{ color: 'var(--text-secondary)' }}>
                        ₹{(item.first15mTurnoverCr ?? item.turnoverCr).toFixed(1)} Cr · <strong style={{ color: 'var(--accent-primary)' }}>+{item.pctAboveHighLookback.toFixed(1)}%</strong>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                <span>90D Triggers: {s3Backtest ? s3Backtest.total_triggers.toLocaleString('en-IN') : '—'}</span>
                <span>Avg: {s3Backtest ? `${s3Backtest.avg_triggers_per_day}/day` : '—'}</span>
                <span>
                  T+1:{' '}
                  {s3Backtest?.avg_t1_return_pct !== null && s3Backtest?.avg_t1_return_pct !== undefined
                    ? formatSignedPct(s3Backtest.avg_t1_return_pct)
                    : '—'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => onNavigate('screener3')}
                className="md-btn md-btn-tonal w-full justify-between !h-auto min-h-[44px] !whitespace-normal !px-4 sm:!px-5 py-2.5 text-left leading-snug"
              >
                <span>Daily 20-Day High Momentum Breakout</span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
