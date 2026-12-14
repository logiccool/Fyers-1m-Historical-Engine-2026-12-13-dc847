import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import type { SyncControlAction, SyncMode, SystemStatusPayload } from './server/types.ts';
import {
  buildFyersLoginUrl,
  exchangeAuthCodeForToken,
  getAuthState,
  invalidateToken,
  performHeadlessTotpLogin,
} from './server/auth.ts';
import {
  getEnvConfig,
  getMaskedAppId,
  getScreenerConfig,
  hasFyersCredentials,
  hasTotpCredentials,
  updateGlobalLookback,
  updateStockLookback,
} from './server/config.ts';
import { telemetry } from './server/events.ts';
import { syncEngine } from './server/fetcher.ts';
import { liveMarketHub } from './server/liveMarketHub.ts';
import { marketContextEngine } from './server/marketContext.ts';
import {
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  getRedirectUri,
  renderOAuthCallbackHtml,
} from './server/oauthHelpers.ts';
import { rateLimiter } from './server/rateLimiter.ts';
import { computeScreener1History } from './server/screener1History.ts';
import { registerScreener1Routes } from './server/screener1Routes.ts';
import { screener1LiveEngine } from './server/screener1Live.ts';
import { rebuildScreener2Matrix } from './server/screener2History.ts';
import { registerScreener2Routes } from './server/screener2Routes.ts';
import { screener2LiveEngine } from './server/screener2Live.ts';
import { rebuildScreener3DailyMatrix } from './server/screener3History.ts';
import { registerScreener3Routes } from './server/screener3Routes.ts';
import { screener3LiveEngine } from './server/screener3Live.ts';
import { registerSuperScreenRoutes } from './server/superScreenRoutes.ts';
import { superScreenEngine } from './server/superScreenEngine.ts';
import { ensureDataDirectories, getStorageSummary } from './server/storage.ts';
import { getCachedUniverse, refreshFnoUniverse } from './server/universe.ts';

ensureDataDirectories();

function buildStatusPayload(): SystemStatusPayload {
  const env = getEnvConfig();
  const auth = getAuthState();
  const rows = syncEngine.buildStockRows();
  const universe = getCachedUniverse();

  return {
    app_id_masked: getMaskedAppId(),
    has_credentials: hasFyersCredentials(),
    has_totp_credentials: hasTotpCredentials(),
    plan_tier: env.planTier,
    lookback_cap_days: env.lookbackCapDays,
    redirect_uri: getRedirectUri('/auth/callback'),
    auth_status: auth.status,
    auth_expires_at: auth.expiresAtIso,
    auth_method: auth.authMethod,
    rate_limiter: rateLimiter.getSnapshot(),
    storage: getStorageSummary(),
    sync: syncEngine.getProgress(),
    universe_last_updated: universe.updated_at,
    counts: {
      total: rows.length,
      synced: rows.filter((r) => r.status === 'SYNCED').length,
      pending: rows.filter(
        (r) => r.status === 'PENDING' || r.status === 'QUEUED' || r.status === 'SYNCING',
      ).length,
      warnings: rows.filter((r) => r.status === 'SPLIT_WARN').length,
      errors: rows.filter((r) => r.status === 'ERROR').length,
    },
    errors: telemetry.getErrors(),
  };
}

syncEngine.setStateListener(() => {
  telemetry.emitStatus(buildStatusPayload());
});

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(cookieParser());

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

// Status & Configuration
app.get('/api/status', (_req, res) => {
  res.json(buildStatusPayload());
});

app.get('/api/config', (_req, res) => {
  res.json(getScreenerConfig());
});

app.put('/api/config/lookback', (req, res) => {
  const body = req.body as {
    scope?: 'global' | 'stock';
    symbol?: string;
    days?: number | null;
    apply_to_all?: boolean;
  };

  if (body.scope === 'global') {
    if (typeof body.days !== 'number' || !Number.isFinite(body.days) || body.days < 1) {
      res.status(400).json({ error: 'days must be a positive number' });
      return;
    }
    const cfg = updateGlobalLookback(body.days, Boolean(body.apply_to_all));
    telemetry.log(
      'INFO',
      `Global default lookback updated to ${cfg.global_default_lookback_days} days${body.apply_to_all ? ' (applied to all stocks)' : ''}.`,
    );
    telemetry.emitStatus(buildStatusPayload());
    res.json({ config: cfg, stocks: syncEngine.buildStockRows() });
    return;
  }

  if (body.scope === 'stock' && typeof body.symbol === 'string') {
    const cfg = updateStockLookback(body.symbol, body.days ?? null);
    telemetry.log(
      'INFO',
      body.days === null
        ? `Reset ${body.symbol} lookback to global default (${cfg.global_default_lookback_days}d).`
        : `Set ${body.symbol} custom lookback to ${body.days}d.`,
      body.symbol,
    );
    telemetry.emitStatus(buildStatusPayload());
    res.json({ config: cfg, stocks: syncEngine.buildStockRows() });
    return;
  }

  res.status(400).json({ error: 'Invalid lookback payload' });
});

// Auth: OAuth URL (supports both /api/auth/url and /api/auth/login-url)
app.get(['/api/auth/url', '/api/auth/login-url'], (_req, res) => {
  try {
    const { state, nonce } = createOAuthState();
    const url = buildFyersLoginUrl(state);
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: 10 * 60 * 1000,
    });
    res.json({ url, redirect_uri: getRedirectUri('/auth/callback') });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to construct Fyers OAuth URL';
    res.status(400).json({ error: msg });
  }
});

// Auth: OAuth Callback (both with and without trailing slash)
app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const authCode =
    (typeof req.query['auth_code'] === 'string' && req.query['auth_code']) ||
    (typeof req.query['code'] === 'string' && req.query['code']) ||
    undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const error =
    (typeof req.query['error_description'] === 'string' && req.query['error_description']) ||
    (typeof req.query['error'] === 'string' && req.query['error']) ||
    undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !authCode || !consumeOAuthState(state, stateNonce)) {
    const reason = error || 'Invalid or expired OAuth state';
    telemetry.log('ERROR', `Fyers OAuth callback rejected: ${reason}`);
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, reason));
    return;
  }

  try {
    await exchangeAuthCodeForToken(authCode, 'oauth');
    liveMarketHub.nudge();
    void marketContextEngine.refreshFromFyersQuotes(true);
    syncEngine.maybeTriggerLateStartCatchup();
    telemetry.emitStatus(buildStatusPayload());
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Token exchange failed';
    telemetry.log('ERROR', `Fyers token exchange failed: ${msg}`);
    telemetry.recordError({
      symbol: 'AUTH',
      http_status: 401,
      fyers_code: null,
      message: msg,
      diagnosis: 'Fyers rejected the authorization code or App ID/Secret mismatch.',
      actionable_fix: 'Verify FYERS_APP_ID, FYERS_SECRET_ID, and the callback URL in Fyers App settings.',
      severity: 'ERROR',
    });
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, msg));
  }
});

// Auth: Headless TOTP Auto-Refresh trigger
app.post('/api/auth/totp-refresh', async (_req, res) => {
  try {
    const record = await performHeadlessTotpLogin();
    liveMarketHub.nudge();
    void marketContextEngine.refreshFromFyersQuotes(true);
    syncEngine.maybeTriggerLateStartCatchup();
    telemetry.emitStatus(buildStatusPayload());
    res.json({
      ok: true,
      expires_at: new Date(record.expires_at_epoch * 1000).toISOString(),
      method: record.auth_method,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Headless TOTP login failed';
    telemetry.log('ERROR', msg);
    telemetry.recordError({
      symbol: 'AUTH',
      http_status: 400,
      fyers_code: null,
      message: msg,
      diagnosis: 'Headless TOTP login could not complete.',
      actionable_fix: 'Check FYERS_USER_ID, FYERS_TOTP_KEY, and FYERS_PIN in Settings > Secrets, or use browser OAuth.',
      severity: 'ERROR',
    });
    res.status(400).json({ error: msg });
  }
});

app.post('/api/auth/logout', (_req, res) => {
  invalidateToken();
  telemetry.log('INFO', 'Cleared local Fyers access token.');
  telemetry.emitStatus(buildStatusPayload());
  res.json({ ok: true });
});

// Universe
app.post('/api/universe/refresh', async (_req, res) => {
  try {
    const result = await refreshFnoUniverse();
    telemetry.emitStatus(buildStatusPayload());
    res.json({
      count: result.entries.length,
      updated_at: result.updatedAt,
      archived_count: result.archivedCount,
      stocks: syncEngine.buildStockRows(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to refresh F&O universe';
    telemetry.log('ERROR', msg);
    telemetry.recordError({
      symbol: 'UNIVERSE',
      http_status: null,
      fyers_code: null,
      message: msg,
      diagnosis: 'Could not download NSE_FO.csv or NSE_CM.csv from public.fyers.in.',
      actionable_fix: 'Verify outbound internet access and click "Refresh F&O Universe" again.',
      severity: 'ERROR',
    });
    res.status(502).json({ error: msg });
  }
});

// Stocks
app.get('/api/stocks', (_req, res) => {
  res.json({
    config: getScreenerConfig(),
    stocks: syncEngine.buildStockRows(),
  });
});

// Sync Controls
app.post('/api/sync/start', (req, res) => {
  const body = (req.body || {}) as { mode?: SyncMode; symbols?: string[] };
  const mode: SyncMode =
    body.mode === 'full_refetch' || body.mode === 'retry_errors' ? body.mode : 'delta';
  const result = syncEngine.startSync(mode, body.symbols);
  res.json({ ok: true, ...result, sync: syncEngine.getProgress() });
});

app.post('/api/sync/control', (req, res) => {
  const body = (req.body || {}) as { action?: SyncControlAction };
  if (body.action !== 'pause' && body.action !== 'resume' && body.action !== 'stop') {
    res.status(400).json({ error: 'action must be pause, resume, or stop' });
    return;
  }
  const job_state = syncEngine.control(body.action);
  res.json({ ok: true, job_state });
});

app.post('/api/errors/clear', (_req, res) => {
  telemetry.clearAllErrors();
  telemetry.emitStatus(buildStatusPayload());
  res.json({ ok: true });
});

// Screener 1, 2, 3 & Super Screen API Routes
registerScreener1Routes(app);
registerScreener2Routes(app);
registerScreener3Routes(app);
registerSuperScreenRoutes(app);

// Global Market Context & Sector Heatmap
app.get('/api/market-context', (_req, res) => {
  res.json(marketContextEngine.buildPayload());
});

app.post('/api/market-context/refresh', async (_req, res) => {
  try {
    const refreshed = await marketContextEngine.refreshFromFyersQuotes(true);
    res.json({ ok: refreshed, context: marketContextEngine.buildPayload() });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to refresh market context';
    res.status(500).json({ error: msg });
  }
});

// Server-Sent Events Telemetry Stream (/api/events and /api/stream)
app.get(['/api/events', '/api/stream'], (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const cleanup = telemetry.addClient(res);
  req.on('close', cleanup);
});

async function startServer(): Promise<void> {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Fyers 1m Historical Engine listening on http://0.0.0.0:${port}`);
    telemetry.log('INFO', 'Fyers 1m Historical Engine server initialized.');
    screener1LiveEngine.startScheduler();
    screener2LiveEngine.start();
    screener3LiveEngine.start();
    marketContextEngine.start();
    superScreenEngine.start();
    setTimeout(() => {
      try {
        computeScreener1History(90, false);
        rebuildScreener2Matrix(false);
        rebuildScreener3DailyMatrix(false);
      } catch {
        // Warm-up failure handled on next request
      }
      syncEngine.maybeTriggerLateStartCatchup();
    }, 500);
  });
}

startServer();
