import React from 'react';
import {
  Check,
  Copy,
  KeyRound,
  LogOut,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Sun,
} from 'lucide-react';
import type { SystemStatusPayload } from '../types';
import { formatExpiryCountdown } from '../lib/formatters';

interface TopBarProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  status: SystemStatusPayload | null;
  connectingOAuth: boolean;
  runningTotp: boolean;
  refreshingUniverse: boolean;
  copiedCallback: boolean;
  onCopyCallback: () => void;
  onConnectOAuth: () => void;
  onTotpRefresh: () => void;
  onDisconnect: () => void;
  onRefreshUniverse: () => void;
  onSyncAll: () => void;
  onControlSync: (action: 'pause' | 'resume' | 'stop') => void;
}

export const TopHeader: React.FC<{
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  status: SystemStatusPayload | null;
  onSyncAll: () => void;
  onControlSync: (action: 'pause' | 'resume' | 'stop') => void;
}> = ({ theme, onToggleTheme, status, onSyncAll, onControlSync }) => {
  const jobState = status?.sync.job_state ?? 'IDLE';

  return (
    <header
      className="w-full border-b transition-colors"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 sm:gap-8 px-4 py-3.5 sm:px-6 sm:py-4 lg:px-8">
        <a
          href="#overview"
          className="font-display text-base sm:text-lg font-bold tracking-tight truncate min-w-0"
          style={{ color: 'var(--text-primary)' }}
        >
          Fyers 1m Historical Engine
        </a>

        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
          style={{ color: 'var(--text-secondary)' }}
        >
          <a href="#overview" className="hover:underline whitespace-nowrap shrink-0">
            Overview
          </a>
          <a href="#universe" className="hover:underline whitespace-nowrap shrink-0">
            F&amp;O Universe
          </a>
          <a href="#diagnostics" className="hover:underline whitespace-nowrap shrink-0">
            Activity Console
          </a>
        </nav>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="md-btn md-btn-outlined md-btn-compact px-2.5"
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {jobState === 'RUNNING' ? (
            <button
              type="button"
              onClick={() => onControlSync('pause')}
              className="md-btn md-btn-tonal md-btn-compact"
            >
              <Pause className="h-4 w-4" />
              <span>Pause</span>
            </button>
          ) : jobState === 'PAUSED' ? (
            <button
              type="button"
              onClick={() => onControlSync('resume')}
              className="md-btn md-btn-filled md-btn-compact"
            >
              <Play className="h-4 w-4" />
              <span>Resume</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSyncAll}
              disabled={!status || status.counts.total === 0}
              className="md-btn md-btn-filled md-btn-compact"
            >
              <Play className="h-4 w-4" />
              <span className="hidden sm:inline">Sync All F&amp;O Stocks</span>
              <span className="sm:hidden">Sync All</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

export const ConnectionStrip: React.FC<
  Omit<TopBarProps, 'theme' | 'onToggleTheme' | 'onSyncAll' | 'onControlSync'>
> = ({
  status,
  connectingOAuth,
  runningTotp,
  refreshingUniverse,
  copiedCallback,
  onCopyCallback,
  onConnectOAuth,
  onTotpRefresh,
  onDisconnect,
  onRefreshUniverse,
}) => {
  const authStatus = status?.auth_status ?? 'DISCONNECTED';
  const isConnected = authStatus === 'CONNECTED' || authStatus === 'EXPIRING_SOON';
  const callbackUrl =
    status?.redirect_uri ||
    (typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '');

  const authBadgeStyle =
    authStatus === 'CONNECTED'
      ? { color: 'var(--status-success)', backgroundColor: 'var(--status-success-bg)' }
      : authStatus === 'EXPIRING_SOON'
        ? { color: 'var(--status-warning)', backgroundColor: 'var(--status-warning-bg)' }
        : { color: 'var(--status-error)', backgroundColor: 'var(--status-error-bg)' };

  const authLabel =
    authStatus === 'CONNECTED'
      ? 'Connected'
      : authStatus === 'EXPIRING_SOON'
        ? 'Expiring Soon'
        : authStatus === 'EXPIRED'
          ? 'Expired'
          : 'Disconnected';

  return (

      <section
        aria-label="Fyers Connection and Engine Controls"
        className="surface-card p-5 lg:p-6"
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <span
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold tracking-wide"
                style={authBadgeStyle}
              >
                {authLabel}
              </span>
              <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                {isConnected
                  ? formatExpiryCountdown(status?.auth_expires_at ?? null)
                  : 'Authenticate with Fyers to start 1m backfill'}
              </span>
              {status?.auth_method && isConnected && (
                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  via {status.auth_method.toUpperCase()}
                </span>
              )}
            </div>

            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span className="font-mono">
                Client: {status?.app_id_masked ?? 'Not configured'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                {status?.plan_tier ?? 'STANDARD'} · {status?.rate_limiter.max_per_min ?? 45} req/min
                · {status?.lookback_cap_days ?? 365}d cap
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5 font-mono">
                <span>Callback: {callbackUrl}</span>
                <button
                  type="button"
                  onClick={onCopyCallback}
                  aria-label="Copy OAuth callback URL"
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:opacity-80"
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {copiedCallback ? (
                    <Check className="h-3 w-3" style={{ color: 'var(--status-success)' }} />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedCallback ? 'Copied' : 'Copy'}</span>
                </button>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onRefreshUniverse}
              disabled={refreshingUniverse}
              className="md-btn md-btn-tonal md-btn-compact"
            >
              <RefreshCw className={`h-4 w-4 ${refreshingUniverse ? 'animate-spin' : ''}`} />
              <span>{refreshingUniverse ? 'Refreshing...' : 'Refresh F&O Universe'}</span>
            </button>

            <button
              type="button"
              onClick={onConnectOAuth}
              disabled={connectingOAuth}
              className={`md-btn md-btn-compact ${isConnected ? 'md-btn-outlined' : 'md-btn-filled'}`}
            >
              <KeyRound className="h-4 w-4" />
              <span>
                {connectingOAuth
                  ? 'Waiting for Fyers...'
                  : isConnected
                    ? 'Reconnect OAuth'
                    : 'Connect Fyers Account'}
              </span>
            </button>

            {status?.has_totp_credentials && (
              <button
                type="button"
                onClick={onTotpRefresh}
                disabled={runningTotp}
                className="md-btn md-btn-outlined md-btn-compact"
                title="Trigger automatic headless TOTP + PIN login using server secrets"
              >
                <RefreshCw className={`h-4 w-4 ${runningTotp ? 'animate-spin' : ''}`} />
                <span>{runningTotp ? 'Auto-Logging...' : 'Auto-Login (TOTP)'}</span>
              </button>
            )}

            {isConnected && (
              <button
                type="button"
                onClick={onDisconnect}
                className="md-btn md-btn-outlined md-btn-compact"
                aria-label="Clear stored Fyers token"
                title="Clear local token"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </section>
  );
};
