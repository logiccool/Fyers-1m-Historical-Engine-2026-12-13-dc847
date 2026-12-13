import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFyersChartTitle, buildFyersChartUrl } from './fyersChartUrl';

test('buildFyersChartUrl builds 5-minute popout link with symbol and independent flags', () => {
  const url = buildFyersChartUrl({ symbol: 'NSE:KOTAKBANK-EQ' });
  const parsed = new URL(url);

  assert.equal(parsed.origin + parsed.pathname, 'https://trade.fyers.in/popout/popout.html');
  assert.equal(parsed.searchParams.get('symbol'), 'NSE:KOTAKBANK-EQ');
  assert.equal(parsed.searchParams.get('resolution'), '5');
  assert.equal(parsed.searchParams.get('theme'), 'light');
  assert.equal(parsed.searchParams.get('independent'), 'true');
  assert.equal(parsed.searchParams.get('isSymbolProvided'), 'true');
});

test('buildFyersChartUrl respects dark theme and trims symbol whitespace', () => {
  const url = buildFyersChartUrl({ symbol: ' NSE:SBIN-EQ ', theme: 'dark' });
  const parsed = new URL(url);

  assert.equal(parsed.searchParams.get('symbol'), 'NSE:SBIN-EQ');
  assert.equal(parsed.searchParams.get('theme'), 'dark');
  assert.equal(parsed.searchParams.get('resolution'), '5');
});

test('buildFyersChartUrl falls back to trade.fyers.in when symbol is empty', () => {
  assert.equal(buildFyersChartUrl({ symbol: '   ' }), 'https://trade.fyers.in/');
});

test('buildFyersChartTitle includes date jump hint when dateKey is provided', () => {
  const withDate = buildFyersChartTitle('NSE:SAIL-EQ', '2026-12-10');
  assert.match(withDate, /NSE:SAIL-EQ/);
  assert.match(withDate, /5m chart/);
  assert.match(withDate, /2026-12-10/);
  assert.match(withDate, /Alt\+G/);

  const withoutDate = buildFyersChartTitle('NSE:SAIL-EQ');
  assert.equal(withoutDate, 'Open NSE:SAIL-EQ 5m chart in Fyers');
});
