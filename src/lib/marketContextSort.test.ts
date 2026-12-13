import test from 'node:test';
import assert from 'node:assert/strict';
import { sortSectorHeatmapItems } from './marketContextSort';
import type { SectorTilePayload } from '../types';

const SAMPLE_SECTORS = [
  { key: 'NIFTYBANK', label: 'NIFTY BANK' },
  { key: 'NIFTYIT', label: 'IT' },
  { key: 'NIFTYREALTY', label: 'REALTY' },
  { key: 'NIFTYMEDIA', label: 'MEDIA' },
  { key: 'NIFTYAUTO', label: 'AUTO' },
];

function makeTile(
  key: string,
  label: string,
  chgOpen: number,
  chgPrev: number,
): SectorTilePayload {
  return {
    key,
    label,
    fyers_symbol: `NSE:${key}-INDEX`,
    ltp: 1000,
    open: 1000,
    prev_close: 1000,
    chg_open_pct: chgOpen,
    chg_prev_pct: chgPrev,
  };
}

test('sortSectorHeatmapItems sorts descending by chg_open_pct and keeps missing values at end', () => {
  const map = new Map<string, SectorTilePayload>([
    ['NIFTYBANK', makeTile('NIFTYBANK', 'NIFTY BANK', 1.6, -0.4)],
    ['NIFTYIT', makeTile('NIFTYIT', 'IT', -0.34, -0.88)],
    ['NIFTYREALTY', makeTile('NIFTYREALTY', 'REALTY', 2.09, 1.15)],
    ['NIFTYAUTO', makeTile('NIFTYAUTO', 'AUTO', 2.05, 2.5)],
  ]);

  const sorted = sortSectorHeatmapItems(SAMPLE_SECTORS, map, 'chg_open_pct', 'DESC');
  assert.deepEqual(
    sorted.map((s) => s.key),
    ['NIFTYREALTY', 'NIFTYAUTO', 'NIFTYBANK', 'NIFTYIT', 'NIFTYMEDIA'],
  );
  assert.equal(sorted[4].pct, null);
});

test('sortSectorHeatmapItems sorts ascending by chg_open_pct with biggest losers first and missing at end', () => {
  const map = new Map<string, SectorTilePayload>([
    ['NIFTYBANK', makeTile('NIFTYBANK', 'NIFTY BANK', 1.6, -0.4)],
    ['NIFTYIT', makeTile('NIFTYIT', 'IT', -0.34, -0.88)],
    ['NIFTYREALTY', makeTile('NIFTYREALTY', 'REALTY', 2.09, 1.15)],
    ['NIFTYAUTO', makeTile('NIFTYAUTO', 'AUTO', 2.05, 2.5)],
  ]);

  const sorted = sortSectorHeatmapItems(SAMPLE_SECTORS, map, 'chg_open_pct', 'ASC');
  assert.deepEqual(
    sorted.map((s) => s.key),
    ['NIFTYIT', 'NIFTYBANK', 'NIFTYAUTO', 'NIFTYREALTY', 'NIFTYMEDIA'],
  );
  assert.equal(sorted[4].pct, null);
});

test('sortSectorHeatmapItems dynamically re-ranks when switching to chg_prev_pct baseline', () => {
  const map = new Map<string, SectorTilePayload>([
    ['NIFTYBANK', makeTile('NIFTYBANK', 'NIFTY BANK', 1.6, -0.4)],
    ['NIFTYIT', makeTile('NIFTYIT', 'IT', -0.34, -0.88)],
    ['NIFTYREALTY', makeTile('NIFTYREALTY', 'REALTY', 2.09, 1.15)],
    ['NIFTYAUTO', makeTile('NIFTYAUTO', 'AUTO', 2.05, 2.5)],
  ]);

  const descPrev = sortSectorHeatmapItems(SAMPLE_SECTORS, map, 'chg_prev_pct', 'DESC');
  assert.deepEqual(
    descPrev.map((s) => s.key),
    ['NIFTYAUTO', 'NIFTYREALTY', 'NIFTYBANK', 'NIFTYIT', 'NIFTYMEDIA'],
  );
});
