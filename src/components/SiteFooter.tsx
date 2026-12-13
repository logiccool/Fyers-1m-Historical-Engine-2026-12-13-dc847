import React from 'react';
import type { AppRoute, SystemStatusPayload } from '../types';

interface SiteFooterProps {
  onNavigate: (route: AppRoute) => void;
  status: SystemStatusPayload | null;
}

export const SiteFooter: React.FC<SiteFooterProps> = ({ onNavigate, status }) => {
  const handleNav = (e: React.MouseEvent<HTMLAnchorElement>, route: AppRoute) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate(route);
  };

  return (
    <footer
      className="mt-10 w-full border-t"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="mx-auto flex max-w-[1440px] flex-col gap-4 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
          <span className="font-display font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>
            Fyers QuantScanner
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {status ? `${status.counts.synced} / ${status.counts.total} NSE F&O Stocks Indexed` : 'NSE F&O Intraday Scanner'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{status?.plan_tier ?? 'STANDARD'} API Tier</span>
        </div>

        <nav className="flex flex-wrap items-center gap-6 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
          <a href="/" onClick={(e) => handleNav(e, 'home')} className="hover:underline whitespace-nowrap">
            Home
          </a>
          <a
            href="/screeners/opening-5m-volume"
            onClick={(e) => handleNav(e, 'screener1')}
            className="hover:underline whitespace-nowrap"
          >
            Screener 1: Opening 5m Vol
          </a>
          <a
            href="/screeners/opening-15m-turnover"
            onClick={(e) => handleNav(e, 'screener2')}
            className="hover:underline whitespace-nowrap"
          >
            Screener 2: Opening 15m Turnover
          </a>
          <a
            href="/screeners/daily-20d-breakout"
            onClick={(e) => handleNav(e, 'screener3')}
            className="hover:underline whitespace-nowrap"
          >
            Screener 3: 20D Breakout
          </a>
          <a
            href="/admin/data-engine"
            onClick={(e) => handleNav(e, 'admin')}
            className="hover:underline whitespace-nowrap"
          >
            Data Engine Admin
          </a>
        </nav>
      </div>
    </footer>
  );
};
