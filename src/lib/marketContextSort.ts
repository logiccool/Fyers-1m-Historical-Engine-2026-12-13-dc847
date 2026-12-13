import type { SectorTilePayload } from '../types';

export type HeatmapSortOrder = 'DESC' | 'ASC';

export interface SectorMetaItem {
  key: string;
  label: string;
}

export interface SortedSectorHeatmapItem extends SectorMetaItem {
  tile: SectorTilePayload | undefined;
  pct: number | null;
}

export function sortSectorHeatmapItems(
  sectors: ReadonlyArray<SectorMetaItem>,
  sectorByKey: ReadonlyMap<string, SectorTilePayload>,
  metricKey: 'chg_open_pct' | 'chg_prev_pct',
  order: HeatmapSortOrder = 'DESC',
): SortedSectorHeatmapItem[] {
  return sectors
    .map((sec, idx) => {
      const tile = sectorByKey.get(sec.key);
      const rawPct = tile ? tile[metricKey] : null;
      const pct =
        typeof rawPct === 'number' && Number.isFinite(rawPct) ? rawPct : null;
      return {
        ...sec,
        tile,
        pct,
        idx,
      };
    })
    .sort((a, b) => {
      if (a.pct === null && b.pct === null) return a.idx - b.idx;
      if (a.pct === null) return 1;
      if (b.pct === null) return -1;
      if (a.pct !== b.pct) {
        return order === 'DESC' ? b.pct - a.pct : a.pct - b.pct;
      }
      return a.idx - b.idx;
    })
    .map(({ idx: _idx, ...item }) => item);
}
