import type { Express, Request, Response } from 'express';
import type { Screener1DashboardPayload } from './screener1Types.ts';
import { telemetry } from './events.ts';
import {
  clearScreener1HistoryCache,
  computeScreener1History,
  getLatestDateLabel,
} from './screener1History.ts';
import { screener1LiveEngine } from './screener1Live.ts';
import { serializeScreener1Csv } from './screener1Logic.ts';

function buildDashboardPayload(daysParam: number, forceRecompute = false): Screener1DashboardPayload {
  const history = computeScreener1History(daysParam, forceRecompute);
  const live = screener1LiveEngine.getLiveStateSnapshot();

  // Decide Zone A mode:
  // 1) During 09:15-09:19 IST weekday -> LIVE_OPEN
  // 2) After 09:20 IST same day if live breakouts were locked and not yet synced into shards -> POST_OPEN_LOCKED
  // 3) Otherwise -> LAST_COMPLETED_SESSION from Phase-1 1m shards
  const useLiveZone =
    live.mode === 'LIVE_OPEN' ||
    (live.mode === 'POST_OPEN_LOCKED' &&
      history.latest_completed_date_key !== live.dateKey);

  return {
    generated_at: new Date().toISOString(),
    backtest_days: history.days,
    universe_total: history.universe_total,
    universe_synced: history.universe_synced,
    latest_session: useLiveZone
      ? {
          mode: live.mode!,
          date_key: live.dateKey,
          date_label: live.dateLabel,
          baseline_dates: live.baselineDates,
          is_live_streaming: live.isLiveStreaming,
          socket_connected: live.socketConnected,
          live_tick_count: live.liveTickCount,
          matches: live.matches,
          approaching: live.approaching,
        }
      : {
          mode: 'LAST_COMPLETED_SESSION',
          date_key: history.latest_completed_date_key,
          date_label: getLatestDateLabel(history.latest_completed_date_key),
          baseline_dates: history.latest_completed_baseline_dates,
          is_live_streaming: false,
          socket_connected: live.socketConnected,
          live_tick_count: live.liveTickCount,
          matches: history.latest_completed_matches,
          approaching: [],
        },
    backtest_history: history.backtest_history,
  };
}

export function registerScreener1Routes(app: Express): void {
  app.get('/api/screener1/dashboard', (req: Request, res: Response) => {
    try {
      const rawDays = Number(req.query['days'] ?? 90);
      const days = Number.isFinite(rawDays) && rawDays >= 7 ? Math.min(365, Math.round(rawDays)) : 90;
      const payload = buildDashboardPayload(days, false);
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to compute Screener 1 dashboard';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/screener1/live', (_req: Request, res: Response) => {
    res.json(screener1LiveEngine.getLiveStateSnapshot());
  });

  app.post('/api/screener1/recompute', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { days?: number };
      const rawDays = Number(body.days ?? 90);
      const days = Number.isFinite(rawDays) && rawDays >= 7 ? Math.min(365, Math.round(rawDays)) : 90;
      clearScreener1HistoryCache();
      screener1LiveEngine.refreshBaseline();
      const payload = buildDashboardPayload(days, true);
      telemetry.log(
        'INFO',
        `Screener 1 recomputed (${days}D backtest: ${payload.backtest_history.total_triggers} historical triggers, ${payload.latest_session.matches.length} latest session matches).`,
      );
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to recompute Screener 1';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/screener1/export', (req: Request, res: Response) => {
    try {
      const scope = req.query['scope'] === 'session' ? 'session' : 'backtest';
      const rawDays = Number(req.query['days'] ?? 90);
      const days = Number.isFinite(rawDays) && rawDays >= 7 ? Math.min(365, Math.round(rawDays)) : 90;
      const dateFilter = typeof req.query['date'] === 'string' ? req.query['date'] : '';

      const payload = buildDashboardPayload(days, false);
      let rows =
        scope === 'session' ? payload.latest_session.matches : payload.backtest_history.events;
      if (dateFilter) {
        rows = rows.filter((r) => r.dateKey === dateFilter);
      }

      const csv = serializeScreener1Csv(rows);
      const filename =
        scope === 'session'
          ? `screener1-session-${payload.latest_session.date_key || 'latest'}.csv`
          : `screener1-backtest-${days}d.csv`;

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export Screener 1 CSV';
      res.status(500).json({ error: msg });
    }
  });
}
