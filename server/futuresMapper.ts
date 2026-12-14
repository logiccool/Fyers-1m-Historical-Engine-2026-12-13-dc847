import { getCachedUniverse } from './universe.ts';

export interface FuturesContractInfo {
  underlying: string;
  eqSymbol: string;
  futSymbol: string;
  lotSize: number;
}

class NearMonthFuturesMapper {
  private byUnderlying = new Map<string, FuturesContractInfo>();

  public reload(): void {
    const { entries } = getCachedUniverse();
    const next = new Map<string, FuturesContractInfo>();
    for (const entry of entries) {
      const underlying = entry.underlying.trim().toUpperCase();
      if (!underlying || !entry.futures_symbol) continue;
      next.set(underlying, {
        underlying,
        eqSymbol: entry.symbol,
        futSymbol: entry.futures_symbol,
        lotSize: entry.lot_size || 1,
      });
    }
    this.byUnderlying = next;
  }

  public getFutInfo(underlyingOrSymbol: string): FuturesContractInfo | null {
    if (this.byUnderlying.size === 0) {
      this.reload();
    }
    const clean = underlyingOrSymbol
      .trim()
      .toUpperCase()
      .replace(/^NSE:/, '')
      .replace(/-EQ$/, '');
    return this.byUnderlying.get(clean) ?? null;
  }

  public size(): number {
    if (this.byUnderlying.size === 0) {
      this.reload();
    }
    return this.byUnderlying.size;
  }
}

export const futuresMapper = new NearMonthFuturesMapper();
