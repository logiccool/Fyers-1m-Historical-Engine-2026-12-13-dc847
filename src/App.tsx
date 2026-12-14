import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppRoute,
  ConsoleLogEvent,
  ContextBaselineMode,
  DiagnosticErrorEntry,
  MarketContextPayload,
  Screener1BreakoutEvent,
  Screener1DashboardPayload,
  Screener2BreakoutEvent,
  Screener2DashboardPayload,
  Screener3BreakoutEvent,
  Screener3DashboardPayload,
  Screener3RulesConfig,
  StockRowView,
  SuperScreenConfig,
  SuperScreenDashboardPayload,
  SystemStatusPayload,
} from './types';
import { SiteHeader } from './components/SiteHeader';
import { MarketContextStrip } from './components/MarketContextStrip';
import { SiteFooter } from './components/SiteFooter';
import { HomePage } from './components/HomePage';
import { SuperScreenPage } from './components/SuperScreenPage';
import { Screener1Page } from './components/Screener1Page';
import { Screener2Page } from './components/Screener2Page';
import { Screener3Page } from './components/Screener3Page';
import { DataAdminPage } from './components/DataAdminPage';

const THEME_STORAGE_KEY = 'fyers_ui_theme';
const CONTEXT_BASELINE_STORAGE_KEY = 'fyers_market_context_baseline';
const CONTEXT_COLLAPSED_STORAGE_KEY = 'fyers_market_context_collapsed';

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === 'dark' || stored === 'light') return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getRouteFromPath(pathname: string): AppRoute {
  if (pathname.startsWith('/screeners/super-screen')) return 'superscreen';
  if (pathname.startsWith('/screeners/opening-5m-volume')) return 'screener1';
  if (pathname.startsWith('/screeners/opening-15m-turnover')) return 'screener2';
  if (pathname.startsWith('/screeners/daily-20d-breakout')) return 'screener3';
  if (pathname.startsWith('/admin')) return 'admin';
  return 'home';
}

function getPathForRoute(route: AppRoute): string {
  if (route === 'superscreen') return '/screeners/super-screen';
  if (route === 'screener1') return '/screeners/opening-5m-volume';
  if (route === 'screener2') return '/screeners/opening-15m-turnover';
  if (route === 'screener3') return '/screeners/daily-20d-breakout';
  if (route === 'admin') return '/admin/data-engine';
  return '/';
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window !== 'undefined' ? getRouteFromPath(window.location.pathname) : 'home',
  );
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [status, setStatus] = useState<SystemStatusPayload | null>(null);
  const [stocks, setStocks] = useState<StockRowView[]>([]);
  const [globalLookbackDays, setGlobalLookbackDays] = useState<number>(365);
  const [logs, setLogs] = useState<ConsoleLogEvent[]>([]);
  const [errors, setErrors] = useState<DiagnosticErrorEntry[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [bannerNotice, setBannerNotice] = useState<{
    type: 'info' | 'error' | 'success';
    text: string;
  } | null>(null);

  const [screener1Data, setScreener1Data] = useState<Screener1DashboardPayload | null>(null);
  const [screener1Loading, setScreener1Loading] = useState<boolean>(true);
  const [screener1Recomputing, setScreener1Recomputing] = useState<boolean>(false);
  const [screener1Days, setScreener1Days] = useState<number>(90);

  const [screener2Data, setScreener2Data] = useState<Screener2DashboardPayload | null>(null);
  const [screener2Loading, setScreener2Loading] = useState<boolean>(true);
  const [screener2UpdatingThreshold, setScreener2UpdatingThreshold] = useState<boolean>(false);
  const [screener2Recomputing, setScreener2Recomputing] = useState<boolean>(false);
  const [screener2Days, setScreener2Days] = useState<number>(90);
  const [screener2ThresholdCr, setScreener2ThresholdCr] = useState<number>(20);
  const [screener2FlashIds, setScreener2FlashIds] = useState<string[]>([]);

  const [screener3Data, setScreener3Data] = useState<Screener3DashboardPayload | null>(null);
  const [screener3Loading, setScreener3Loading] = useState<boolean>(true);
  const [screener3UpdatingRules, setScreener3UpdatingRules] = useState<boolean>(false);
  const [screener3Recomputing, setScreener3Recomputing] = useState<boolean>(false);
  const [screener3Days, setScreener3Days] = useState<number>(90);
  const [screener3FlashIds, setScreener3FlashIds] = useState<string[]>([]);

  const [superScreenData, setSuperScreenData] = useState<SuperScreenDashboardPayload | null>(null);
  const [superScreenLoading, setSuperScreenLoading] = useState<boolean>(true);
  const [runningEodScan, setRunningEodScan] = useState<boolean>(false);
  const [refreshingNews, setRefreshingNews] = useState<boolean>(false);
  const [updatingSuperConfig, setUpdatingSuperConfig] = useState<boolean>(false);

  const [marketContext, setMarketContext] = useState<MarketContextPayload | null>(null);
  const [contextRefreshing, setContextRefreshing] = useState<boolean>(false);
  const [contextBaseline, setContextBaseline] = useState<ContextBaselineMode>(() => {
    if (typeof window === 'undefined') return 'OPEN';
    return window.localStorage.getItem(CONTEXT_BASELINE_STORAGE_KEY) === 'PREV_CLOSE'
      ? 'PREV_CLOSE'
      : 'OPEN';
  });
  const [contextCollapsed, setContextCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(CONTEXT_COLLAPSED_STORAGE_KEY) === 'true';
  });
  const [selectedSector, setSelectedSector] = useState<string | null>(null);
  const [inspectedSymbol, setInspectedSymbol] = useState<string | null>(null);

  const [connectingOAuth, setConnectingOAuth] = useState(false);
  const [runningTotp, setRunningTotp] = useState(false);
  const [refreshingUniverse, setRefreshingUniverse] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const screener2ThresholdRef = useRef<number>(20);

  useEffect(() => {
    screener2ThresholdRef.current = screener2ThresholdCr;
  }, [screener2ThresholdCr]);

  // Sync theme to documentElement & localStorage
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.setAttribute('data-theme', theme);
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    window.localStorage.setItem(CONTEXT_BASELINE_STORAGE_KEY, contextBaseline);
  }, [contextBaseline]);

  useEffect(() => {
    window.localStorage.setItem(CONTEXT_COLLAPSED_STORAGE_KEY, String(contextCollapsed));
  }, [contextCollapsed]);

  const sectorUnderlyings = useMemo(() => {
    if (!selectedSector || !marketContext?.sector_map) return null;
    const list = marketContext.sector_map[selectedSector];
    if (!Array.isArray(list)) return null;
    return new Set(list.map((s) => s.toUpperCase()));
  }, [selectedSector, marketContext]);

  const selectedSectorLabel = useMemo(() => {
    if (!selectedSector) return null;
    return (
      marketContext?.sectors.find((s) => s.key === selectedSector)?.label ?? selectedSector
    );
  }, [selectedSector, marketContext]);

  // Browser history popstate listener
  useEffect(() => {
    const handlePop = () => {
      setRoute(getRouteFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  const handleNavigate = useCallback((nextRoute: AppRoute) => {
    const nextPath = getPathForRoute(nextRoute);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const fetchAllData = useCallback(async () => {
    try {
      const [statusResp, stocksResp] = await Promise.all([
        fetch('/api/status', { credentials: 'include' }),
        fetch('/api/stocks', { credentials: 'include' }),
      ]);
      if (statusResp.ok) {
        const s = (await statusResp.json()) as SystemStatusPayload;
        setStatus(s);
        setErrors(s.errors);
      }
      if (stocksResp.ok) {
        const data = (await stocksResp.json()) as {
          config: { global_default_lookback_days: number };
          stocks: StockRowView[];
        };
        setStocks(data.stocks);
        setGlobalLookbackDays(data.config.global_default_lookback_days);
      }
    } catch {
      // Transient fetch errors handled on next refresh
    }
  }, []);

  const fetchScreener1 = useCallback(async (days: number) => {
    setScreener1Loading(true);
    try {
      const resp = await fetch(`/api/screener1/dashboard?days=${days}`, {
        credentials: 'include',
      });
      if (resp.ok) {
        const payload = (await resp.json()) as Screener1DashboardPayload;
        setScreener1Data(payload);
      }
    } catch {
      // Handled gracefully
    } finally {
      setScreener1Loading(false);
    }
  }, []);

  const fetchScreener2 = useCallback(async (days: number, explicitTurnoverCr?: number) => {
    setScreener2Loading(true);
    try {
      const query =
        explicitTurnoverCr !== undefined
          ? `/api/screener2/dashboard?turnover_cr=${explicitTurnoverCr}&days=${days}`
          : `/api/screener2/dashboard?days=${days}`;
      const resp = await fetch(query, { credentials: 'include' });
      if (resp.ok) {
        const payload = (await resp.json()) as Screener2DashboardPayload;
        setScreener2Data(payload);
        setScreener2ThresholdCr(payload.min_turnover_cr);
      }
    } catch {
      // Handled gracefully
    } finally {
      setScreener2Loading(false);
    }
  }, []);

  const fetchScreener3 = useCallback(async (days: number) => {
    setScreener3Loading(true);
    try {
      const resp = await fetch(`/api/screener3/dashboard?days=${days}`, {
        credentials: 'include',
      });
      if (resp.ok) {
        const payload = (await resp.json()) as Screener3DashboardPayload;
        setScreener3Data(payload);
      }
    } catch {
      // Handled gracefully
    } finally {
      setScreener3Loading(false);
    }
  }, []);

  const fetchMarketContext = useCallback(async () => {
    try {
      const resp = await fetch('/api/market-context', { credentials: 'include' });
      if (resp.ok) {
        const payload = (await resp.json()) as MarketContextPayload;
        setMarketContext(payload);
      }
    } catch {
      // Handled gracefully
    }
  }, []);

  const fetchSuperScreen = useCallback(async () => {
    setSuperScreenLoading(true);
    try {
      const resp = await fetch('/api/superscreen', { credentials: 'include' });
      if (resp.ok) {
        const payload = (await resp.json()) as SuperScreenDashboardPayload;
        setSuperScreenData(payload);
      }
    } catch {
      // Handled gracefully
    } finally {
      setSuperScreenLoading(false);
    }
  }, []);

  const handleRefreshMarketContext = useCallback(async () => {
    setContextRefreshing(true);
    try {
      const resp = await fetch('/api/market-context/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      if (resp.ok) {
        const data = (await resp.json()) as { context?: MarketContextPayload };
        if (data.context) setMarketContext(data.context);
      }
    } catch {
      // Handled gracefully
    } finally {
      setContextRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchAllData();
    void fetchScreener2(90);
    void fetchMarketContext();
    void fetchSuperScreen();
  }, [fetchAllData, fetchScreener2, fetchMarketContext, fetchSuperScreen]);

  useEffect(() => {
    void fetchScreener1(screener1Days);
  }, [fetchScreener1, screener1Days]);

  useEffect(() => {
    void fetchScreener3(screener3Days);
  }, [fetchScreener3, screener3Days]);

  const handleRecomputeScreener1 = async () => {
    setScreener1Recomputing(true);
    try {
      const resp = await fetch('/api/screener1/recompute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ days: screener1Days }),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as Screener1DashboardPayload;
        setScreener1Data(payload);
      }
    } finally {
      setScreener1Recomputing(false);
    }
  };

  const handleApplyScreener2Threshold = async (minTurnoverCr: number) => {
    setScreener2UpdatingThreshold(true);
    try {
      const resp = await fetch('/api/screener2/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ min_turnover_cr: minTurnoverCr, days: screener2Days }),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as Screener2DashboardPayload;
        setScreener2Data(payload);
        setScreener2ThresholdCr(payload.min_turnover_cr);
      }
    } finally {
      setScreener2UpdatingThreshold(false);
    }
  };

  const handleChangeScreener2Days = (nextDays: number) => {
    setScreener2Days(nextDays);
    void fetchScreener2(nextDays, screener2ThresholdRef.current);
  };

  const handleRecomputeScreener2 = async () => {
    setScreener2Recomputing(true);
    try {
      const resp = await fetch('/api/screener2/recompute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ turnover_cr: screener2ThresholdCr, days: screener2Days }),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as Screener2DashboardPayload;
        setScreener2Data(payload);
      }
    } finally {
      setScreener2Recomputing(false);
    }
  };

  const handleUpdateScreener3Rules = async (partial: Partial<Screener3RulesConfig>) => {
    setScreener3UpdatingRules(true);
    try {
      const resp = await fetch('/api/screener3/rules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ rules: partial, days: screener3Days }),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as Screener3DashboardPayload;
        setScreener3Data(payload);
      }
    } finally {
      setScreener3UpdatingRules(false);
    }
  };

  const handleResetScreener3Rules = async () => {
    setScreener3UpdatingRules(true);
    try {
      const resp = await fetch('/api/screener3/rules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ reset: true, days: screener3Days }),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as Screener3DashboardPayload;
        setScreener3Data(payload);
      }
    } finally {
      setScreener3UpdatingRules(false);
    }
  };

  const handleRecomputeScreener3 = async () => {
    setScreener3Recomputing(true);
    try {
      const resp = await fetch('/api/screener3/recompute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ days: screener3Days }),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as Screener3DashboardPayload;
        setScreener3Data(payload);
      }
    } finally {
      setScreener3Recomputing(false);
    }
  };

  const handleUpdateSuperConfig = async (partial: Partial<SuperScreenConfig>) => {
    setUpdatingSuperConfig(true);
    try {
      const resp = await fetch('/api/superscreen/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(partial),
      });
      if (resp.ok) {
        const payload = (await resp.json()) as SuperScreenDashboardPayload;
        setSuperScreenData(payload);
      }
    } finally {
      setUpdatingSuperConfig(false);
    }
  };

  const handleRecalculateSuperScreen = async () => {
    setSuperScreenLoading(true);
    try {
      const resp = await fetch('/api/superscreen/recalculate', {
        method: 'POST',
        credentials: 'include',
      });
      if (resp.ok) {
        const payload = (await resp.json()) as SuperScreenDashboardPayload;
        setSuperScreenData(payload);
      }
    } finally {
      setSuperScreenLoading(false);
    }
  };

  const handleRunEodScan = async () => {
    setRunningEodScan(true);
    try {
      const resp = await fetch('/api/eod/run', {
        method: 'POST',
        credentials: 'include',
      });
      if (resp.ok) {
        const payload = (await resp.json()) as SuperScreenDashboardPayload;
        setSuperScreenData(payload);
      }
    } finally {
      setRunningEodScan(false);
    }
  };

  const handleUploadMto = async (rawText: string) => {
    setRunningEodScan(true);
    try {
      const resp = await fetch('/api/eod/upload-mto', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        credentials: 'include',
        body: rawText,
      });
      if (resp.ok) {
        const payload = (await resp.json()) as SuperScreenDashboardPayload;
        setSuperScreenData(payload);
      }
    } finally {
      setRunningEodScan(false);
    }
  };

  const handleRefreshNews = async () => {
    setRefreshingNews(true);
    try {
      const resp = await fetch('/api/news/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      if (resp.ok) {
        const payload = (await resp.json()) as SuperScreenDashboardPayload;
        setSuperScreenData(payload);
      }
    } finally {
      setRefreshingNews(false);
    }
  };

  // SSE Telemetry & Live Screener 1 / Screener 2 Breakout Stream
  useEffect(() => {
    const es = new EventSource('/api/events');

    es.addEventListener('init', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          logs: ConsoleLogEvent[];
          errors: DiagnosticErrorEntry[];
        };
        setLogs(payload.logs);
        setErrors(payload.errors);
      } catch {
        // Ignore malformed init
      }
    });

    es.addEventListener('log', (ev) => {
      try {
        const entry = JSON.parse((ev as MessageEvent).data) as ConsoleLogEvent;
        setLogs((prev) => [...prev.slice(-249), entry]);
      } catch {
        // Ignore
      }
    });

    es.addEventListener('diagnostic', (ev) => {
      try {
        const entry = JSON.parse((ev as MessageEvent).data) as DiagnosticErrorEntry;
        setErrors((prev) => [
          entry,
          ...prev.filter((e) => e.symbol !== entry.symbol || e.severity !== entry.severity),
        ]);
      } catch {
        // Ignore
      }
    });

    es.addEventListener('status', (ev) => {
      try {
        const s = JSON.parse((ev as MessageEvent).data) as SystemStatusPayload;
        setStatus(s);
        setErrors(s.errors);
        void fetch('/api/stocks', { credentials: 'include' })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.stocks) setStocks(d.stocks as StockRowView[]);
          })
          .catch(() => {});
      } catch {
        // Ignore
      }
    });

    es.addEventListener('SCREENER1_BREAKOUT', (ev) => {
      try {
        const breakout = JSON.parse((ev as MessageEvent).data) as Screener1BreakoutEvent;
        setScreener1Data((prev) => {
          if (!prev) return prev;
          const existing = prev.latest_session.matches.filter((m) => m.symbol !== breakout.symbol);
          const updated = [breakout, ...existing].sort(
            (a, b) => b.breakoutRatio - a.breakoutRatio,
          );
          return {
            ...prev,
            latest_session: {
              ...prev.latest_session,
              mode: 'LIVE_OPEN',
              matches: updated,
            },
          };
        });
      } catch {
        // Ignore
      }
    });

    es.addEventListener('SCREENER1_LIVE_TICK', (ev) => {
      try {
        const liveSnap = JSON.parse((ev as MessageEvent).data) as {
          mode: Screener1DashboardPayload['latest_session']['mode'] | null;
          isLiveStreaming: boolean;
          socketConnected: boolean;
          liveTickCount: number;
          matches: Screener1BreakoutEvent[];
          approaching: Screener1DashboardPayload['latest_session']['approaching'];
        };
        if (!liveSnap.mode) return;
        setScreener1Data((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            latest_session: {
              ...prev.latest_session,
              mode: liveSnap.mode!,
              is_live_streaming: liveSnap.isLiveStreaming,
              socket_connected: liveSnap.socketConnected,
              live_tick_count: liveSnap.liveTickCount,
              matches: liveSnap.matches,
              approaching: liveSnap.approaching,
            },
          };
        });
      } catch {
        // Ignore
      }
    });

    es.addEventListener('SCREENER2_BREAKOUT', (ev) => {
      try {
        const breakout = JSON.parse((ev as MessageEvent).data) as Screener2BreakoutEvent;
        setScreener2FlashIds((prev) => Array.from(new Set([breakout.id, ...prev])));
        window.setTimeout(() => {
          setScreener2FlashIds((prev) => prev.filter((id) => id !== breakout.id));
        }, 2400);

        setScreener2Data((prev) => {
          if (!prev) return prev;
          const existing = prev.latest_session.matches.filter((m) => m.symbol !== breakout.symbol);
          const updated = [breakout, ...existing].sort((a, b) => b.turnoverCr - a.turnoverCr);
          return {
            ...prev,
            latest_session: {
              ...prev.latest_session,
              mode: 'LIVE_OPEN',
              is_live_streaming: true,
              matches: updated,
            },
          };
        });
      } catch {
        // Ignore
      }
    });

    es.addEventListener('SCREENER2_LIVE_TICK', (ev) => {
      try {
        const liveSnap = JSON.parse((ev as MessageEvent).data) as {
          mode: Screener2DashboardPayload['latest_session']['mode'] | null;
          isLiveStreaming: boolean;
          socketConnected: boolean;
          liveTickCount: number;
          activeThresholdCr: number;
          matches: Screener2BreakoutEvent[];
          approaching: Screener2DashboardPayload['latest_session']['approaching'];
        };
        if (!liveSnap.mode) return;
        setScreener2Data((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            min_turnover_cr: liveSnap.activeThresholdCr ?? prev.min_turnover_cr,
            latest_session: {
              ...prev.latest_session,
              mode: liveSnap.mode!,
              is_live_streaming: liveSnap.isLiveStreaming,
              socket_connected: liveSnap.socketConnected,
              live_tick_count: liveSnap.liveTickCount,
              matches: liveSnap.matches,
              approaching: liveSnap.approaching,
            },
          };
        });
      } catch {
        // Ignore
      }
    });

    es.addEventListener('SCREENER3_BREAKOUT', (ev) => {
      try {
        const breakout = JSON.parse((ev as MessageEvent).data) as Screener3BreakoutEvent;
        setScreener3FlashIds((prev) => Array.from(new Set([breakout.id, ...prev])));
        window.setTimeout(() => {
          setScreener3FlashIds((prev) => prev.filter((id) => id !== breakout.id));
        }, 2400);

        setScreener3Data((prev) => {
          if (!prev) return prev;
          const existing = prev.latest_session.matches.filter((m) => m.symbol !== breakout.symbol);
          const updated = [breakout, ...existing].sort((a, b) => b.change1dPct - a.change1dPct);
          return {
            ...prev,
            latest_session: {
              ...prev.latest_session,
              mode: 'LIVE_OPEN',
              is_live_streaming: true,
              matches: updated,
            },
          };
        });
      } catch {
        // Ignore
      }
    });

    es.addEventListener('SCREENER3_LIVE_TICK', (ev) => {
      try {
        const liveSnap = JSON.parse((ev as MessageEvent).data) as {
          mode: Screener3DashboardPayload['latest_session']['mode'] | null;
          isLiveStreaming: boolean;
          socketConnected: boolean;
          liveTickCount: number;
          rules: Screener3RulesConfig;
          matches: Screener3BreakoutEvent[];
        };
        if (!liveSnap.mode) return;
        setScreener3Data((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            rules: liveSnap.rules ?? prev.rules,
            latest_session: {
              ...prev.latest_session,
              mode: liveSnap.mode!,
              is_live_streaming: liveSnap.isLiveStreaming,
              socket_connected: liveSnap.socketConnected,
              live_tick_count: liveSnap.liveTickCount,
              matches: liveSnap.matches,
            },
          };
        });
      } catch {
        // Ignore
      }
    });

    es.addEventListener('market_context_update', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as MarketContextPayload;
        setMarketContext(payload);
      } catch {
        // Ignore
      }
    });

    es.addEventListener('superscreen_signal', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as SuperScreenDashboardPayload;
        setSuperScreenData(payload);
      } catch {
        // Ignore
      }
    });

    return () => {
      es.close();
    };
  }, []);

  // OAuth popup postMessage listener
  const stopPopupPoll = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPopupPoll();
        popupRef.current = null;
        setConnectingOAuth(false);
        setBannerNotice({ type: 'success', text: 'Fyers account connected successfully.' });
        void fetchAllData();
        void handleRefreshMarketContext();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPoll();
        popupRef.current = null;
        setConnectingOAuth(false);
        setBannerNotice({
          type: 'error',
          text: event.data.error || 'Fyers OAuth authentication failed.',
        });
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPopupPoll();
    };
  }, [fetchAllData, stopPopupPoll]);

  const handleConnectOAuth = async () => {
    setBannerNotice(null);
    setConnectingOAuth(true);
    try {
      const resp = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        throw new Error(data.error || 'Unable to generate Fyers OAuth URL');
      }

      const popup = window.open(data.url, 'fyers_oauth_popup', 'width=640,height=740');
      if (!popup) {
        setConnectingOAuth(false);
        setBannerNotice({
          type: 'error',
          text: 'Popups are blocked by your browser. Please allow popups for this site and retry.',
        });
        return;
      }

      popupRef.current = popup;
      stopPopupPoll();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPoll();
        popupRef.current = null;
        setConnectingOAuth(false);
        await fetchAllData();
      }, 500);
    } catch (err) {
      setConnectingOAuth(false);
      setBannerNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'OAuth error',
      });
    }
  };

  const handleTotpRefresh = async () => {
    setBannerNotice(null);
    setRunningTotp(true);
    try {
      const resp = await fetch('/api/auth/totp-refresh', {
        method: 'POST',
        credentials: 'include',
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Headless TOTP login failed');
      }
      setBannerNotice({
        type: 'success',
        text: 'Fyers token refreshed automatically via TOTP.',
      });
      await fetchAllData();
      void handleRefreshMarketContext();
    } catch (err) {
      setBannerNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'TOTP login failed',
      });
      await fetchAllData();
    } finally {
      setRunningTotp(false);
    }
  };

  const handleDisconnect = async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    await fetchAllData();
  };

  const handleCopyCallback = async () => {
    const uri = `${window.location.origin}/auth/callback`;
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedCallback(true);
      window.setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      setBannerNotice({ type: 'info', text: `Callback URL: ${uri}` });
    }
  };

  const handleRefreshUniverse = async () => {
    setBannerNotice(null);
    setRefreshingUniverse(true);
    try {
      const resp = await fetch('/api/universe/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      const data = (await resp.json()) as {
        count?: number;
        archived_count?: number;
        error?: string;
        stocks?: StockRowView[];
      };
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to refresh F&O universe');
      }
      if (data.stocks) setStocks(data.stocks);
      setBannerNotice({
        type: 'success',
        text: `Loaded ${data.count ?? 0} active NSE F&O stocks (${data.archived_count ?? 0} archived).`,
      });
      await fetchAllData();
      await fetchMarketContext();
    } catch (err) {
      setBannerNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to refresh universe',
      });
    } finally {
      setRefreshingUniverse(false);
    }
  };

  const handleApplyGlobalLookback = async (days: number, applyToAll: boolean) => {
    const resp = await fetch('/api/config/lookback', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ scope: 'global', days, apply_to_all: applyToAll }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        config: { global_default_lookback_days: number };
        stocks: StockRowView[];
      };
      setGlobalLookbackDays(data.config.global_default_lookback_days);
      setStocks(data.stocks);
    }
  };

  const handleUpdateStockLookback = async (symbol: string, days: number | null) => {
    const resp = await fetch('/api/config/lookback', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ scope: 'stock', symbol, days }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { stocks: StockRowView[] };
      setStocks(data.stocks);
    }
  };

  const handleStartSync = async (
    mode: 'delta' | 'full_refetch' | 'retry_errors',
    symbols?: string[],
  ) => {
    setBannerNotice(null);
    const resp = await fetch('/api/sync/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ mode, symbols }),
    });
    if (resp.ok) {
      await fetchAllData();
    }
  };

  const handleControlSync = async (action: 'pause' | 'resume' | 'stop') => {
    await fetch('/api/sync/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action }),
    });
    await fetchAllData();
  };

  const handleClearErrors = async () => {
    await fetch('/api/errors/clear', { method: 'POST', credentials: 'include' });
    await fetchAllData();
  };

  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader
        activeRoute={route}
        onNavigate={handleNavigate}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        status={status}
        screener1Count={screener1Data ? screener1Data.latest_session.matches.length : null}
        screener1LiveStreaming={Boolean(screener1Data?.latest_session.is_live_streaming)}
        screener2Count={screener2Data ? screener2Data.latest_session.matches.length : null}
        screener2LiveStreaming={Boolean(screener2Data?.latest_session.is_live_streaming)}
        screener3Count={screener3Data ? screener3Data.latest_session.matches.length : null}
        screener3LiveStreaming={Boolean(screener3Data?.latest_session.is_live_streaming)}
        superScreenCount={
          superScreenData
            ? superScreenData.active_trades.length || superScreenData.tomorrows_hotlist.picks.length
            : null
        }
        onConnectOAuth={() => void handleConnectOAuth()}
      />

      <MarketContextStrip
        context={marketContext}
        baselineMode={contextBaseline}
        onChangeBaseline={setContextBaseline}
        collapsed={contextCollapsed}
        onToggleCollapse={() => setContextCollapsed((c) => !c)}
        selectedSector={selectedSector}
        onSelectSector={setSelectedSector}
        inspectedSymbol={inspectedSymbol}
        onFilterSymbol={setInspectedSymbol}
        isFyersConnected={
          status?.auth_status === 'CONNECTED' || status?.auth_status === 'EXPIRING_SOON'
        }
        refreshing={contextRefreshing}
        onRefreshQuotes={() => void handleRefreshMarketContext()}
        theme={theme}
      />

      <main className="flex-1 flex flex-col">
        {route === 'home' ? (
          <HomePage
            status={status}
            screener1={screener1Data}
            screener2={screener2Data}
            screener3={screener3Data}
            screenerLoading={screener1Loading}
            sectorFilterLabel={selectedSectorLabel}
            sectorUnderlyings={sectorUnderlyings}
            inspectedSymbol={inspectedSymbol}
            connectingOAuth={connectingOAuth}
            runningTotp={runningTotp}
            bannerNotice={bannerNotice}
            onDismissBanner={() => setBannerNotice(null)}
            theme={theme}
            onNavigate={handleNavigate}
            onConnectOAuth={() => void handleConnectOAuth()}
            onTotpRefresh={() => void handleTotpRefresh()}
            onDisconnect={() => void handleDisconnect()}
          />
        ) : route === 'superscreen' ? (
          <SuperScreenPage
            data={superScreenData}
            loading={superScreenLoading}
            runningEod={runningEodScan}
            refreshingNews={refreshingNews}
            updatingConfig={updatingSuperConfig}
            sectorFilterLabel={selectedSectorLabel}
            sectorUnderlyings={sectorUnderlyings}
            inspectedSymbol={inspectedSymbol}
            theme={theme}
            onUpdateConfig={(partial) => void handleUpdateSuperConfig(partial)}
            onRecalculate={() => void handleRecalculateSuperScreen()}
            onRunEodScan={() => void handleRunEodScan()}
            onUploadMto={(txt) => void handleUploadMto(txt)}
            onRefreshNews={() => void handleRefreshNews()}
          />
        ) : route === 'screener1' ? (
          <Screener1Page
            data={screener1Data}
            loading={screener1Loading}
            recomputing={screener1Recomputing}
            selectedDays={screener1Days}
            sectorFilterLabel={selectedSectorLabel}
            sectorUnderlyings={sectorUnderlyings}
            inspectedSymbol={inspectedSymbol}
            theme={theme}
            onChangeDays={(d) => setScreener1Days(d)}
            onRecompute={() => void handleRecomputeScreener1()}
          />
        ) : route === 'screener2' ? (
          <Screener2Page
            data={screener2Data}
            loading={screener2Loading}
            updatingThreshold={screener2UpdatingThreshold}
            recomputing={screener2Recomputing}
            selectedDays={screener2Days}
            minTurnoverCr={screener2ThresholdCr}
            recentFlashIds={screener2FlashIds}
            sectorFilterLabel={selectedSectorLabel}
            sectorUnderlyings={sectorUnderlyings}
            inspectedSymbol={inspectedSymbol}
            theme={theme}
            onApplyThreshold={(val) => void handleApplyScreener2Threshold(val)}
            onChangeDays={handleChangeScreener2Days}
            onRecompute={() => void handleRecomputeScreener2()}
          />
        ) : route === 'screener3' ? (
          <Screener3Page
            data={screener3Data}
            loading={screener3Loading}
            updatingRules={screener3UpdatingRules}
            recomputing={screener3Recomputing}
            selectedDays={screener3Days}
            recentFlashIds={screener3FlashIds}
            sectorFilterLabel={selectedSectorLabel}
            sectorUnderlyings={sectorUnderlyings}
            inspectedSymbol={inspectedSymbol}
            theme={theme}
            onUpdateRules={(partial) => void handleUpdateScreener3Rules(partial)}
            onResetRules={() => void handleResetScreener3Rules()}
            onChangeDays={(d) => setScreener3Days(d)}
            onRecompute={() => void handleRecomputeScreener3()}
          />
        ) : (
          <DataAdminPage
            status={status}
            stocks={stocks}
            globalLookbackDays={globalLookbackDays}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            sectorFilterLabel={selectedSectorLabel}
            sectorUnderlyings={sectorUnderlyings}
            inspectedSymbol={inspectedSymbol}
            logs={logs}
            errors={errors}
            bannerNotice={bannerNotice}
            setBannerNotice={setBannerNotice}
            connectingOAuth={connectingOAuth}
            runningTotp={runningTotp}
            refreshingUniverse={refreshingUniverse}
            copiedCallback={copiedCallback}
            theme={theme}
            onCopyCallback={() => void handleCopyCallback()}
            onConnectOAuth={() => void handleConnectOAuth()}
            onTotpRefresh={() => void handleTotpRefresh()}
            onDisconnect={() => void handleDisconnect()}
            onRefreshUniverse={() => void handleRefreshUniverse()}
            onSyncAll={() => void handleStartSync('delta')}
            onControlSync={(action) => void handleControlSync(action)}
            onApplyGlobalLookback={handleApplyGlobalLookback}
            onUpdateStockLookback={handleUpdateStockLookback}
            onStartSync={handleStartSync}
            onClearErrors={handleClearErrors}
          />
        )}
      </main>

      <SiteFooter onNavigate={handleNavigate} status={status} />
    </div>
  );
}
