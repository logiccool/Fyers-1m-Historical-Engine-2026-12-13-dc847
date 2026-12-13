import type { Express, Request, Response } from 'express';
import type { Screener2DashboardPayload } from './screener2Types.ts';
import { getScreener2ThresholdCr, updateScreener2ThresholdCr } from './config.ts';
import { telemetry } from './events.ts';
import {
  clearScreener2MatrixCache,
  getScreener2DateLabel,
  queryScreener2History,
} from './screener2History.ts';
import { screener2LiveEngine } from './screener2Live.ts';
import { serializeScreener2Csv } from './screener2Logic.ts';

function parseTurnoverParam(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') {
    return getScreener2ThresholdCr();
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0.1) {
    return getScreener2ThresholdCr();
  }
  return Number(Math.min(10000, parsed).toFixed(2));
}

function parseDaysParam(raw: unknown): number {
  const parsed = Number(raw ?? 90);
  if (!Number.isFinite(parsed) || parsed < 7) return 90;
  return Math.min(365, Math.round(parsed));
}

function buildScreener2DashboardPayload(
  minTurnoverCr: number,
  daysParam: number,
  forceRecompute = false,
): Screener2DashboardPayload {
  const history = queryScreener2History(minTurnoverCr, daysParam, forceRecompute);
  const live = screener2LiveEngine.getLiveStateSnapshot();

  // Only show live matches directly when live threshold matches requested threshold (or user didn't override for what-if preview)
  const sameLiveThreshold = Math.abs(live.activeThresholdCr - history.minTurnoverCr) < 0.01;
  const useLiveZone =
    sameLiveThreshold &&
    (live.mode === 'LIVE_OPEN' ||
      (live.mode === 'POST_OPEN_LOCKED' &&
        history.latestCompletedDateKey !== live.dateKey));

  return {
    generated_at: new Date().toISOString(),
    min_turnover_cr: history.minTurnoverCr,
    backtest_days: history.days,
    universe_total: history.universeTotal,
    universe_synced: history.universeSynced,
    latest_session: useLiveZone
      ? {
          mode: live.mode!,
          date_key: live.dateKey,
          date_label: live.dateLabel,
          is_live_streaming: live.isLiveStreaming,
          socket_connected: live.socketConnected,
          live_tick_count: live.liveTickCount,
          matches: live.matches,
          approaching: live.approaching,
        }
      : {
          mode: 'LAST_COMPLETED_SESSION',
          date_key: history.latestCompletedDateKey,
          date_label: getScreener2DateLabel(history.latestCompletedDateKey),
          is_live_streaming: false,
          socket_connected: live.socketConnected,
          live_tick_count: live.liveTickCount,
          matches: history.latestCompletedMatches,
          approaching: [],
        },
    backtest_history: history.backtestHistory,
  };
}

export function registerScreener2Routes(app: Express): void {
  app.get('/api/screener2/dashboard', (req: Request, res: Response) => {
    try {
      const minTurnoverCr = parseTurnoverParam(req.query['turnover_cr']);
      const days = parseDaysParam(req.query['days']);
      const payload = buildScreener2DashboardPayload(minTurnoverCr, days, false);
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to compute Screener 2 dashboard';
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/screener2/config', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { min_turnover_cr?: number; days?: number };
      const rawVal = Number(body.min_turnover_cr);
      if (!Number.isFinite(rawVal) || rawVal < 0.1 || rawVal > 10000) {
        res.status(400).json({ error: 'min_turnover_cr must be between 0.1 and 10000' });
        return;
      }
      const cfg = updateScreener2ThresholdCr(rawVal);
      const savedVal = cfg.screener2_min_turnover_cr ?? 20.0;
      screener2LiveEngine.setThresholdCr(savedVal);

      const days = parseDaysParam(body.days ?? req.query['days']);
      const payload = buildScreener2DashboardPayload(savedVal, days, false);
      telemetry.log(
        'INFO',
        `Screener 2 turnover threshold updated to ₹${savedVal.toFixed(2)} Cr (${payload.latest_session.matches.length} session matches, ${payload.backtest_history.total_triggers} historical triggers).`,
      );
      res.json({ config: cfg, ...payload });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update Screener 2 threshold';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/screener2/live', (_req: Request, res: Response) => {
    res.json(screener2LiveEngine.getLiveStateSnapshot());
  });

  app.post('/api/screener2/recompute', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { turnover_cr?: number; days?: number };
      const minTurnoverCr = parseTurnoverParam(body.turnover_cr);
      const days = parseDaysParam(body.days);
      clearScreener2MatrixCache();
      const payload = buildScreener2DashboardPayload(minTurnoverCr, days, true);
      telemetry.log(
        'INFO',
        `Screener 2 matrix rebuilt (≥ ₹${minTurnoverCr.toFixed(2)} Cr, ${days}D: ${payload.backtest_history.total_triggers} historical triggers, ${payload.latest_session.matches.length} latest matches).`,
      );
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to recompute Screener 2';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/screener2/export', (req: Request, res: Response) => {
    try {
      const scope = req.query['scope'] === 'session' ? 'session' : 'backtest';
      const minTurnoverCr = parseTurnoverParam(req.query['turnover_cr']);
      const days = parseDaysParam(req.query['days']);
      const dateFilter = typeof req.query['date'] === 'string' ? req.query['date'] : '';

      const payload = buildScreener2DashboardPayload(minTurnoverCr, days, false);
      let rows =
        scope === 'session' ? payload.latest_session.matches : payload.backtest_history.events;
      if (dateFilter) {
        rows = rows.filter((r) => r.dateKey === dateFilter);
      }

      const csv = serializeScreener2Csv(rows);
      const thresholdSlug = String(minTurnoverCr).replace('.', '_');
      const filename =
        scope === 'session'
          ? `screener2-15m-${thresholdSlug}cr-session-${payload.latest_session.date_key || 'latest'}.csv`
          : `screener2-15m-${thresholdSlug}cr-backtest-${days}d.csv`;

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export Screener 2 CSV';
      res.status(500).json({ error: msg });
    }
  });
}
