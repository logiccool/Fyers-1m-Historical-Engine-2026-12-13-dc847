import type { Express } from 'express';
import express from 'express';
import type { SuperScreenConfig } from './superScreenTypes.ts';
import { superScreenEngine } from './superScreenEngine.ts';

export function registerSuperScreenRoutes(app: Express): void {
  app.get('/api/superscreen', (_req, res) => {
    res.json(superScreenEngine.buildDashboardPayload());
  });

  app.post('/api/superscreen/config', (req, res) => {
    const body = (req.body || {}) as Partial<SuperScreenConfig>;
    superScreenEngine.updateConfig(body);
    res.json(superScreenEngine.buildDashboardPayload());
  });

  app.post('/api/superscreen/recalculate', (_req, res) => {
    superScreenEngine.recalculate();
    res.json(superScreenEngine.buildDashboardPayload());
  });

  app.post('/api/eod/run', async (_req, res) => {
    try {
      await superScreenEngine.triggerEodScan();
      res.json(superScreenEngine.buildDashboardPayload());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'EOD Hotlist scan failed';
      res.status(500).json({ error: msg });
    }
  });

  app.post(
    '/api/eod/upload-mto',
    express.text({ type: ['text/plain', 'text/csv', 'application/octet-stream'], limit: '5mb' }),
    async (req, res) => {
      try {
        const rawText =
          typeof req.body === 'string'
            ? req.body
            : typeof (req.body as { content?: string } | undefined)?.content === 'string'
              ? (req.body as { content: string }).content
              : '';
        if (!rawText.trim()) {
          res.status(400).json({ error: 'Empty MTO file payload' });
          return;
        }
        await superScreenEngine.triggerEodScan(rawText);
        res.json(superScreenEngine.buildDashboardPayload());
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'MTO upload scan failed';
        res.status(500).json({ error: msg });
      }
    },
  );

  app.post('/api/news/refresh', async (_req, res) => {
    try {
      await superScreenEngine.triggerNewsRefresh();
      res.json(superScreenEngine.buildDashboardPayload());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Morning news refresh failed';
      res.status(500).json({ error: msg });
    }
  });
}
