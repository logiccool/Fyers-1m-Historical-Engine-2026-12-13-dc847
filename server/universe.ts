import type { FnoUniverseEntry } from './types.ts';
import { parseFyersCsvUniverse } from './pureLogic.ts';
import {
  archiveExcludedSymbols,
  ensureDataDirectories,
  readUniverseCache,
  writeUniverseCache,
} from './storage.ts';
import { telemetry } from './events.ts';
import { futuresMapper } from './futuresMapper.ts';
import { marketContextEngine } from './marketContext.ts';

const NSE_FO_CSV_URL = 'https://public.fyers.in/sym_details/NSE_FO.csv';
const NSE_CM_CSV_URL = 'https://public.fyers.in/sym_details/NSE_CM.csv';

export async function refreshFnoUniverse(): Promise<{
  entries: FnoUniverseEntry[];
  updatedAt: string;
  archivedCount: number;
}> {
  ensureDataDirectories();
  telemetry.log('INFO', 'Downloading NSE_FO.csv and NSE_CM.csv from Fyers symbol master...');

  const [foResp, cmResp] = await Promise.all([
    fetch(NSE_FO_CSV_URL),
    fetch(NSE_CM_CSV_URL),
  ]);

  if (!foResp.ok) {
    throw new Error(`Failed to fetch NSE_FO.csv (HTTP ${foResp.status})`);
  }
  if (!cmResp.ok) {
    throw new Error(`Failed to fetch NSE_CM.csv (HTTP ${cmResp.status})`);
  }

  const [foCsv, cmCsv] = await Promise.all([foResp.text(), cmResp.text()]);
  const entries = parseFyersCsvUniverse(foCsv, cmCsv);

  if (entries.length === 0) {
    throw new Error('Parsed 0 active F&O equity symbols from Fyers CSVs.');
  }

  const activeSet = new Set(entries.map((e) => e.symbol));
  const archived = archiveExcludedSymbols(activeSet);
  const updatedAt = new Date().toISOString();
  writeUniverseCache(entries, updatedAt);
  futuresMapper.reload();
  marketContextEngine.reloadUniverse();
  void marketContextEngine.refreshFromFyersQuotes(true);

  telemetry.log(
    'SUCCESS',
    `F&O universe synced: ${entries.length} active NSE F&O stocks (${archived.length} excluded symbols archived).`,
  );

  return {
    entries,
    updatedAt,
    archivedCount: archived.length,
  };
}

export function getCachedUniverse(): {
  updated_at: string | null;
  entries: FnoUniverseEntry[];
} {
  ensureDataDirectories();
  return readUniverseCache();
}
