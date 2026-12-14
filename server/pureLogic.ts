import crypto from 'node:crypto';
import type { CandleTuple, FnoUniverseEntry, FyersPlanTier } from './types.ts';

const IST_OFFSET_SEC = 5 * 3600 + 30 * 60; // +05:30
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * Ensures Web App Client ID always ends with `-100` for Fyers API v3.
 */
export function normalizeFyersAppId(rawAppId: string): string {
  const trimmed = rawAppId.trim();
  if (!trimmed) return '';
  return trimmed.includes('-') ? trimmed : `${trimmed}-100`;
}

/**
 * Computes Fyers `appIdHash` = SHA-256 hex digest of `${appId}:${secretKey}`.
 */
export function computeFyersAppIdHash(appId: string, secretKey: string): string {
  const normalized = normalizeFyersAppId(appId);
  return crypto
    .createHash('sha256')
    .update(`${normalized}:${secretKey.trim()}`, 'utf8')
    .digest('hex');
}

/**
 * Generates an RFC 6238 6-digit TOTP code from a Base32 secret.
 */
export function generateTotp(secretBase32: string, timestampMs = Date.now()): string {
  const clean = secretBase32.replace(/[\s=-]/g, '').toUpperCase();
  if (!clean) {
    throw new Error('TOTP secret is empty');
  }

  let bits = '';
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character in TOTP secret: ${ch}`);
    }
    bits += idx.toString(2).padStart(5, '0');
  }

  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  }
  const key = Buffer.from(bytes);

  const counter = Math.floor(timestampMs / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;

  return code.toString().padStart(6, '0');
}

/**
 * Computes the next 06:00 AM IST expiry epoch (seconds) after `issuedAtMs`.
 * Fyers access tokens expire daily at 06:00 AM IST.
 */
export function computeNextFyersExpiryEpoch(issuedAtMs = Date.now()): number {
  const istSec = Math.floor(issuedAtMs / 1000) + IST_OFFSET_SEC;
  const dayStartIst = Math.floor(istSec / 86400) * 86400;
  let expiryIst = dayStartIst + 6 * 3600;
  if (istSec >= expiryIst) {
    expiryIst += 86400;
  }
  return expiryIst - IST_OFFSET_SEC;
}

/**
 * Safely splits a single CSV line handling optional double-quoted fields.
 */
export function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

/**
 * Parses Fyers headerless NSE_FO.csv and NSE_CM.csv files, extracting active
 * FUTSTK equity futures underlyings and mapping them to validated NSE:<SYM>-EQ tickers.
 */
export function parseFyersCsvUniverse(nseFoCsv: string, nseCmCsv: string): FnoUniverseEntry[] {
  const cmBySymbol = new Map<
    string,
    { symbol: string; name: string; isin: string }
  >();

  for (const rawLine of nseCmCsv.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = splitCsvLine(line);
    if (cols.length < 10) continue;
    const ticker = cols[9] || '';
    if (!ticker.startsWith('NSE:') || !ticker.endsWith('-EQ')) continue;
    cmBySymbol.set(ticker, {
      symbol: ticker,
      name: cols[1] || ticker,
      isin: cols[5] || '',
    });
  }

  const futuresByUnderlying = new Map<
    string,
    { lotSize: number; futuresSymbol: string }
  >();

  for (const rawLine of nseFoCsv.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = splitCsvLine(line);
    if (cols.length < 17) continue;

    const optionType = cols[16] || '';
    const instrumentType = cols[2] || '';
    const ticker = cols[9] || '';
    const underlying = (cols[13] || '').toUpperCase();
    const lotSize = Number.parseInt(cols[3] || '1', 10) || 1;

    // Fyers NSE_FO uses option_type == 'XX' for futures (or explicit 'FUTSTK')
    const isFuture =
      optionType === 'XX' ||
      instrumentType === 'FUTSTK' ||
      ticker.endsWith('FUT');
    if (!isFuture || !underlying) continue;

    // Exclude index futures if instrumentType is explicitly FUTIDX
    if (instrumentType === 'FUTIDX') continue;

    if (!futuresByUnderlying.has(underlying)) {
      futuresByUnderlying.set(underlying, {
        lotSize,
        futuresSymbol: ticker,
      });
    }
  }

  const entries: FnoUniverseEntry[] = [];
  for (const [underlying, foInfo] of futuresByUnderlying.entries()) {
    const eqSymbol = `NSE:${underlying}-EQ`;
    const cm = cmBySymbol.get(eqSymbol);
    if (!cm) continue; // Validates against NSE_CM.csv so indices (NIFTY, BANKNIFTY) are excluded

    entries.push({
      symbol: eqSymbol,
      underlying,
      name: cm.name,
      isin: cm.isin,
      lot_size: foInfo.lotSize,
      futures_symbol: foInfo.futuresSymbol,
    });
  }

  entries.sort((a, b) => a.underlying.localeCompare(b.underlying));
  return entries;
}

/**
 * Sanitizes NSE:RELIANCE-EQ -> NSE_RELIANCE-EQ for directory storage.
 */
export function sanitizeSymbolDir(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9._-]/g, '_');
}

/**
 * Partial candle guard: never fetch the currently forming minute.
 * Clamps range_to to the start epoch of the previous completed minute.
 */
export function getClampedRangeToEpoch(nowMs = Date.now()): number {
  const floorMinute = Math.floor(nowMs / 1000 / 60) * 60;
  return floorMinute - 60;
}

/**
 * Computes lookback start epoch (seconds) anchored to today's IST midnight (00:00:00 IST)
 * and clamped to the plan tier cap. Anchoring to IST midnight prevents the 00:00:00–00:00:59 IST
 * minute from subtracting 365 days from yesterday 23:59 IST (which Fyers rejects with -50).
 */
export function computeTargetStartEpoch(
  lookbackDays: number,
  planTier: FyersPlanTier,
  nowMs = Date.now(),
): number {
  const maxDays = planTier === 'PRIME' ? 3285 : 365;
  const effectiveDays = Math.max(1, Math.min(lookbackDays, maxDays));
  const istSec = Math.floor(nowMs / 1000) + IST_OFFSET_SEC;
  const todayIstMidnightEpoch = Math.floor(istSec / 86400) * 86400 - IST_OFFSET_SEC;
  return todayIstMidnightEpoch - effectiveDays * 86400;
}

/**
 * Forward incremental range: reads latest_epoch, fetches from latest_epoch - 120s
 * up to clamped range_to. Returns null if already caught up.
 */
export function computeForwardDeltaRange(
  latestEpoch: number | null,
  targetStartEpoch: number,
  nowMs = Date.now(),
): { from: number; to: number } | null {
  const rangeTo = getClampedRangeToEpoch(nowMs);
  if (latestEpoch === null) {
    return targetStartEpoch <= rangeTo ? { from: targetStartEpoch, to: rangeTo } : null;
  }
  if (latestEpoch >= rangeTo) {
    return null;
  }
  const from = Math.max(targetStartEpoch, latestEpoch - 120);
  if (from > rangeTo) return null;
  return { from, to: rangeTo };
}

/**
 * Backward lookback expansion range: compares targetStartEpoch against earliestEpoch.
 * Returns missing historical gap [targetStartEpoch, earliestEpoch - 60] or null.
 */
export function computeBackwardExpansionRange(
  targetStartEpoch: number,
  earliestEpoch: number | null,
): { from: number; to: number } | null {
  if (earliestEpoch === null) return null;
  // Allow 1-day tolerance around weekends/holidays so we don't endlessly re-request a non-trading start day
  if (targetStartEpoch >= earliestEpoch - 86400 * 3) {
    return null;
  }
  const to = earliestEpoch - 60;
  if (targetStartEpoch >= to) return null;
  return { from: targetStartEpoch, to };
}

/**
 * Splits [startEpoch, endEpoch] into sequential chunks of at most `maxDays` calendar days (default 100 for Fyers 1m).
 */
export function splitDateRangeChunks(
  startEpoch: number,
  endEpoch: number,
  maxDays = 100,
): Array<{ from: number; to: number }> {
  if (startEpoch > endEpoch) return [];
  const maxSpanSec = maxDays * 86400 - 60;
  const chunks: Array<{ from: number; to: number }> = [];
  let cursor = startEpoch;
  while (cursor <= endEpoch) {
    const chunkEnd = Math.min(endEpoch, cursor + maxSpanSec);
    chunks.push({ from: cursor, to: chunkEnd });
    cursor = chunkEnd + 60;
  }
  return chunks;
}

/**
 * Converts epoch seconds to IST calendar parts.
 */
export function epochToIstParts(epochSec: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  monthKey: string;
  dateKey: string;
} {
  const istDate = new Date((epochSec + IST_OFFSET_SEC) * 1000);
  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth() + 1;
  const day = istDate.getUTCDate();
  const hour = istDate.getUTCHours();
  const minute = istDate.getUTCMinutes();
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    year,
    month,
    day,
    hour,
    minute,
    monthKey: `${year}-${mm}`,
    dateKey: `${year}-${mm}-${dd}`,
  };
}

/**
 * Keeps only regular NSE cash session candles: 09:15:00 to 15:29:00 IST inclusive.
 */
export function isRegularNseSessionCandle(epochSec: number): boolean {
  const { hour, minute } = epochToIstParts(epochSec);
  const totalMinutes = hour * 60 + minute;
  return totalMinutes >= 9 * 60 + 15 && totalMinutes <= 15 * 60 + 29;
}

/**
 * Merges existing and incoming candles, deduplicating by epoch and sorting ascending.
 */
export function mergeAndDedupeCandles(
  existing: CandleTuple[],
  incoming: CandleTuple[],
): CandleTuple[] {
  const map = new Map<number, CandleTuple>();
  for (const row of existing) {
    map.set(row[0], row);
  }
  for (const row of incoming) {
    map.set(row[0], row);
  }
  return Array.from(map.values()).sort((a, b) => a[0] - b[0]);
}

/**
 * Checks for >25% overnight jump between prior trading day's last close and next day's open.
 */
export function detectSplitAnomaly(
  candles: CandleTuple[],
  initialPrevClose: number | null = null,
): {
  suspected: boolean;
  dateKey?: string;
  prevClose?: number;
  nextOpen?: number;
  jumpRatio?: number;
} {
  if (candles.length === 0) return { suspected: false };

  let lastDateKey: string | null = null;
  let lastClose: number | null = initialPrevClose;

  for (const candle of candles) {
    const [epoch, open, , , close] = candle;
    const { dateKey } = epochToIstParts(epoch);
    if (lastDateKey !== null && dateKey !== lastDateKey && lastClose && lastClose > 0) {
      const jumpRatio = Math.abs(open - lastClose) / lastClose;
      if (jumpRatio > 0.25) {
        return {
          suspected: true,
          dateKey,
          prevClose: lastClose,
          nextOpen: open,
          jumpRatio,
        };
      }
    } else if (lastDateKey === null && lastClose && lastClose > 0) {
      const jumpRatio = Math.abs(open - lastClose) / lastClose;
      if (jumpRatio > 0.25) {
        return {
          suspected: true,
          dateKey,
          prevClose: lastClose,
          nextOpen: open,
          jumpRatio,
        };
      }
    }
    lastDateKey = dateKey;
    lastClose = close;
  }

  return { suspected: false };
}

/**
 * Translates Fyers error codes/HTTP statuses into human-readable diagnosis & next step.
 */
export function diagnoseFyersError(
  httpStatus: number | null,
  fyersCode: number | null,
  rawMessage: string,
): { diagnosis: string; actionableFix: string } {
  if (httpStatus === 429 || fyersCode === -429 || fyersCode === -360) {
    return {
      diagnosis: 'Fyers API rate limit reached for this window.',
      actionableFix: 'Queue automatically paused for 60s with exponential backoff to protect your account.',
    };
  }
  if (httpStatus === 401 || fyersCode === -16 || fyersCode === -17) {
    return {
      diagnosis: 'Fyers daily access token is expired or invalid (tokens expire at 06:00 AM IST).',
      actionableFix: 'Click "Connect Fyers Account" (or run TOTP Auto-Refresh) to re-authenticate.',
    };
  }
  if (httpStatus === 422 || fyersCode === -50) {
    return {
      diagnosis:
        'Fyers rejected the history range input (HTTP 422 / Code -50), usually from a lookback date slightly outside your plan window.',
      actionableFix: 'Click "Retry Failed Stocks" or reduce Lookback Days by 1 day.',
    };
  }
  if (fyersCode === -300 || fyersCode === -301) {
    return {
      diagnosis: 'Symbol format invalid or delisted on NSE Cash segment.',
      actionableFix: 'Click "Refresh F&O Universe" to sync the latest NSE_FO and NSE_CM symbol list.',
    };
  }
  if (httpStatus !== null && httpStatus >= 500) {
    return {
      diagnosis: 'Upstream Fyers server returned a temporary 5xx error.',
      actionableFix: 'Use "Retry Failed Stocks" once Fyers API stabilizes.',
    };
  }
  return {
    diagnosis: rawMessage || 'Unexpected API response from Fyers.',
    actionableFix: 'Inspect credentials/network and click "Retry Failed Stocks".',
  };
}

/**
 * Returns the UTC epoch seconds for an IST date string (`YYYY-MM-DD`) at the given IST HH:MM.
 */
export function getIstDateTimeEpoch(dateKey: string, hour: number, minute: number): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hour, minute, 0) - IST_OFFSET_SEC * 1000;
  return Math.floor(utcMs / 1000);
}

/**
 * Determines whether a late-start / post-09:30 IST Delta Sync catch-up should run automatically
 * so Screeners 1–3 populate today's opening breakouts even when the app starts after 09:30 IST.
 */
export function shouldTriggerLateStartCatchup(params: {
  isWeekday: boolean;
  secondOfDayIst: number;
  hasAuthToken: boolean;
  jobState: 'IDLE' | 'RUNNING' | 'PAUSED' | 'STOPPING';
  alreadyTriggeredToday: boolean;
  dailyRequestsUsed: number;
  dailyHardCap: number;
  universeCount: number;
  syncedTodayCount: number;
}): boolean {
  if (!params.isWeekday) return false;
  if (params.secondOfDayIst < 9 * 3600 + 30 * 60 + 30) return false;
  if (!params.hasAuthToken) return false;
  if (params.jobState !== 'IDLE') return false;
  if (params.alreadyTriggeredToday) return false;
  if (params.dailyRequestsUsed >= params.dailyHardCap) return false;
  if (params.universeCount <= 0) return false;
  return params.syncedTodayCount < Math.floor(params.universeCount * 0.9);
}
