export interface FyersChartUrlOptions {
  symbol: string;
  resolution?: string;
  theme?: 'light' | 'dark';
}

/**
 * Builds a deep-link URL to Fyers Popout Chart on the requested symbol and resolution.
 * Passing `independent=true` and `isSymbolProvided=true` forces Fyers Web to open the
 * clicked symbol rather than falling back to the user's last saved workspace symbol.
 */
export function buildFyersChartUrl({
  symbol,
  resolution = '5',
  theme = 'light',
}: FyersChartUrlOptions): string {
  const cleanSymbol = symbol.trim();
  if (!cleanSymbol) {
    return 'https://trade.fyers.in/';
  }

  const url = new URL('https://trade.fyers.in/popout/popout.html');
  url.searchParams.set('symbol', cleanSymbol);
  url.searchParams.set('resolution', resolution);
  url.searchParams.set('theme', theme);
  url.searchParams.set('independent', 'true');
  url.searchParams.set('isSymbolProvided', 'true');
  return url.toString();
}

export function buildFyersChartTitle(symbol: string, dateKey?: string): string {
  if (dateKey) {
    return `Open ${symbol} 5m chart in Fyers (Session ${dateKey} · press Alt+G in Fyers chart to jump to date)`;
  }
  return `Open ${symbol} 5m chart in Fyers`;
}
