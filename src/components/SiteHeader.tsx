import React from 'react';
import { CheckCircle2, KeyRound, Moon, Sun } from 'lucide-react';
import type { AppRoute, SystemStatusPayload } from '../types';

interface SiteHeaderProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  status: SystemStatusPayload | null;
  screener1Count: number | null;
  screener1LiveStreaming: boolean;
  screener2Count: number | null;
  screener2LiveStreaming: boolean;
  screener3Count: number | null;
  screener3LiveStreaming: boolean;
  superScreenCount: number | null;
  onConnectOAuth: () => void;
}

export const SiteHeader: React.FC<SiteHeaderProps> = ({
  activeRoute,
  onNavigate,
  theme,
  onToggleTheme,
  status,
  screener1Count,
  screener1LiveStreaming,
  screener2Count,
  screener2LiveStreaming,
  screener3Count,
  screener3LiveStreaming,
  superScreenCount,
  onConnectOAuth,
}) => {
  const isConnected =
    status?.auth_status === 'CONNECTED' || status?.auth_status === 'EXPIRING_SOON';

  const navItems: Array<{
    route: AppRoute;
    href: string;
    label: string;
    badge?: number | null;
    isLive?: boolean;
  }> = [
    { route: 'home', href: '/', label: 'Home' },
    {
      route: 'superscreen',
      href: '/screeners/super-screen',
      label: 'Super Screen',
      badge: superScreenCount,
    },
    {
      route: 'screener1',
      href: '/screeners/opening-5m-volume',
      label: '5m Vol',
      badge: screener1Count,
      isLive: screener1LiveStreaming,
    },
    {
      route: 'screener2',
      href: '/screeners/opening-15m-turnover',
      label: '15m Turnover',
      badge: screener2Count,
      isLive: screener2LiveStreaming,
    },
    {
      route: 'screener3',
      href: '/screeners/daily-20d-breakout',
      label: '20D Breakout',
      badge: screener3Count,
      isLive: screener3LiveStreaming,
    },
    { route: 'admin', href: '/admin/data-engine', label: 'Data Admin' },
  ];

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, route: AppRoute) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(route);
  };

  return (
    <header
      className="sticky top-0 z-40 w-full border-b backdrop-blur-md transition-colors"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 lg:gap-8 px-4 py-2.5 lg:py-3 sm:px-6 lg:px-8">
        {/* Zone 1: Single text element Brand Wordmark */}
        <a
          href="/"
          onClick={(e) => handleLinkClick(e, 'home')}
          className="font-display text-base sm:text-lg font-bold tracking-tight whitespace-nowrap shrink-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
          style={{ color: 'var(--text-primary)' }}
        >
          Fyers QuantScanner
        </a>

        {/* Zone 2: Segmented main navigation bar with unmistakable active tab highlight */}
        <nav
          aria-label="Primary"
          className="hidden lg:flex items-center gap-1 rounded-xl border p-1"
          style={{
            backgroundColor: 'var(--bg-surface-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {navItems.map((item) => {
            const isActive = activeRoute === item.route;
            return (
              <a
                key={item.route}
                href={item.href}
                onClick={(e) => handleLinkClick(e, item.route)}
                aria-current={isActive ? 'page' : undefined}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm whitespace-nowrap shrink-0 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  isActive
                    ? 'font-semibold shadow-xs'
                    : 'font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                }`}
                style={
                  isActive
                    ? {
                        backgroundColor: 'var(--accent-primary)',
                        color: '#FFFFFF',
                      }
                    : {
                        color: 'var(--text-secondary)',
                      }
                }
              >
                {item.isLive && (
                  <span
                    className="h-2 w-2 rounded-full animate-pulse"
                    style={{
                      backgroundColor: isActive ? '#FFFFFF' : 'var(--status-success)',
                    }}
                    aria-label="Live streaming active"
                  />
                )}
                <span>{item.label}</span>
                {item.badge !== undefined && item.badge !== null && (
                  <span
                    className="rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums"
                    style={
                      isActive
                        ? {
                            backgroundColor: 'rgba(255, 255, 255, 0.22)',
                            color: '#FFFFFF',
                          }
                        : {
                            backgroundColor: 'var(--bg-surface)',
                            color: 'var(--text-primary)',
                          }
                    }
                  >
                    {item.badge}
                  </span>
                )}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: Theme toggle + single account status/login action (never steals active nav highlight) */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="md-btn md-btn-outlined md-btn-compact px-2.5"
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {!isConnected ? (
            <button
              type="button"
              onClick={onConnectOAuth}
              className="md-btn md-btn-tonal md-btn-compact"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>Login with Fyers</span>
            </button>
          ) : (
            <a
              href="/admin/data-engine"
              onClick={(e) => handleLinkClick(e, 'admin')}
              className="md-btn md-btn-outlined md-btn-compact"
            >
              <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--status-success)' }} />
              <span>Fyers Connected</span>
            </a>
          )}
        </div>
      </div>

      {/* Compact mobile / tablet navigation row with matching active highlight */}
      <nav
        aria-label="Mobile Navigation"
        className="flex lg:hidden items-center gap-1.5 overflow-x-auto border-t px-4 py-1.5 text-xs"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-surface-elevated)',
        }}
      >
        {navItems.map((item) => {
          const isActive = activeRoute === item.route;
          return (
            <a
              key={item.route}
              href={item.href}
              onClick={(e) => handleLinkClick(e, item.route)}
              aria-current={isActive ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                isActive ? 'font-semibold' : 'font-medium'
              }`}
              style={
                isActive
                  ? {
                      backgroundColor: 'var(--accent-primary)',
                      color: '#FFFFFF',
                    }
                  : {
                      color: 'var(--text-secondary)',
                    }
              }
            >
              {item.isLive && (
                <span
                  className="h-1.5 w-1.5 rounded-full animate-pulse"
                  style={{
                    backgroundColor: isActive ? '#FFFFFF' : 'var(--status-success)',
                  }}
                />
              )}
              <span>{item.label}</span>
              {item.badge !== undefined && item.badge !== null && (
                <span
                  className="font-mono text-[10px] tabular-nums"
                  style={{ opacity: isActive ? 0.92 : 0.8 }}
                >
                  ({item.badge})
                </span>
              )}
            </a>
          );
        })}
      </nav>
    </header>
  );
};
