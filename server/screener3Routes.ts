import type { Express, Request, Response } from 'express';
import type { Screener3DashboardPayload, Screener3RulesConfig } from './screener3Types.ts';
import { getScreener3Rules, resetScreener3Rules, updateScreener3Rules } from './config.ts';
import { telemetry } from './events.ts';
import {
  clearScreener3DailyCache,
  getScreener3DateLabel,
  queryScreener3History,
} from './screener3History.ts';
import { screener3LiveEngine } from './screener3Live.ts';
import { serializeScreener3Csv } from './screener3Logic.ts';

function parseDaysParam(raw: unknown): number {
  const parsed = Number(raw ?? 90);
  if (!Number.isFinite(parsed) || parsed < 7) return 90;
  return Math.min(365, Math.round(parsed));
}

function rulesMatch(a: Screener3RulesConfig, b: Screener3RulesConfig): boolean {
  return (
    a.high_lookback_days === b.high_lookback_days &&
    a.enable_20d_high === b.enable_20d_high &&
    a.enable_rsi === b.enable_rsi &&
    a.rsi_period === b.rsi_period &&
    a.rsi_min === b.rsi_min &&
    a.enable_vol_contraction === b.enable_vol_contraction &&
    a.enable_min_gain === b.enable_min_gain &&
    a.min_gain_multiplier === b.min_gain_multiplier &&
    a.enable_prev_high === b.enable_prev_high &&
    a.enable_min_turnover === b.enable_min_turnover &&
    a.min_turnover_cr === b.min_turnover_cr
  );
}

function buildScreener3DashboardPayload(
  rules: Screener3RulesConfig,
  daysParam: number,
  forceRecompute = false,
): Screener3DashboardPayload {
  const history = queryScreener3History(rules, daysParam, forceRecompute);
  const live = screener3LiveEngine.getLiveStateSnapshot();

  const useLiveZone =
    rulesMatch(live.rules, history.rules) &&
    (live.mode === 'LIVE_OPEN' ||
      (live.mode === 'POST_OPEN_LOCKED' &&
        history.latestCompletedDateKey !== live.dateKey));

  return {
    generated_at: new Date().toISOString(),
    rules: history.rules,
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
        }
      : {
          mode: 'LAST_COMPLETED_SESSION',
          date_key: history.latestCompletedDateKey,
          date_label: getScreener3DateLabel(history.latestCompletedDateKey),
          is_live_streaming: false,
          socket_connected: live.socketConnected,
          live_tick_count: live.liveTickCount,
          matches: history.latestCompletedMatches,
        },
    backtest_history: history.backtestHistory,
  };
}

export function registerScreener3Routes(app: Express): void {
  app.get('/api/screener3/dashboard', (req: Request, res: Response) => {
    try {
      const rules = getScreener3Rules();
      const days = parseDaysParam(req.query['days']);
      const payload = buildScreener3DashboardPayload(rules, days, false);
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to compute Screener 3 dashboard';
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/screener3/rules', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        reset?: boolean;
        rules?: Partial<Screener3RulesConfig>;
        days?: number;
      };
      const cfg = body.reset
        ? resetScreener3Rules()
        : updateScreener3Rules(body.rules ?? (body as Partial<Screener3RulesConfig>));
      const savedRules = cfg.screener3_rules ?? getScreener3Rules();
      screener3LiveEngine.setRules(savedRules);

      const days = parseDaysParam(body.days ?? req.query['days']);
      const payload = buildScreener3DashboardPayload(savedRules, days, false);
      telemetry.log(
        'INFO',
        `Screener 3 rules updated (${payload.latest_session.matches.length} session matches, ${payload.backtest_history.total_triggers} ${days}D breakouts).`,
      );
      res.json({ config: cfg, ...payload });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update Screener 3 rules';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/screener3/live', (_req: Request, res: Response) => {
    res.json(screener3LiveEngine.getLiveStateSnapshot());
  });

  app.post('/api/screener3/recompute', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { days?: number };
      const rules = getScreener3Rules();
      const days = parseDaysParam(body.days);
      clearScreener3DailyCache();
      const payload = buildScreener3DashboardPayload(rules, days, true);
      screener3LiveEngine.refreshBaselines();
      telemetry.log(
        'INFO',
        `Screener 3 daily matrix rebuilt (${days}D: ${payload.backtest_history.total_triggers} triggers, ${payload.latest_session.matches.length} latest matches).`,
      );
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to recompute Screener 3';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/screener3/export', (req: Request, res: Response) => {
    try {
      const scope = req.query['scope'] === 'session' ? 'session' : 'backtest';
      const days = parseDaysParam(req.query['days']);
      const dateFilter = typeof req.query['date'] === 'string' ? req.query['date'] : '';
      const rules = getScreener3Rules();

      const payload = buildScreener3DashboardPayload(rules, days, false);
      let rows =
        scope === 'session' ? payload.latest_session.matches : payload.backtest_history.events;
      if (dateFilter) {
        rows = rows.filter((r) => r.dateKey === dateFilter);
      }

      const csv = serializeScreener3Csv(rows);
      const filename =
        scope === 'session'
          ? `screener3-20d-breakout-session-${payload.latest_session.date_key || 'latest'}.csv`
          : `screener3-20d-breakout-backtest-${days}d.csv`;

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export Screener 3 CSV';
      res.status(500).json({ error: msg });
    }
  });
}
