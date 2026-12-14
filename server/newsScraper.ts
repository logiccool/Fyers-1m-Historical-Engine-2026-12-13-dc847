import path from 'node:path';
import type { MorningNewsPayload, NewsArticleMatch } from './superScreenTypes.ts';
import { DATA_ROOT, atomicWriteJsonSync, readJsonSafe } from './storage.ts';
import { getCachedUniverse } from './universe.ts';
import { telemetry } from './events.ts';

export const MORNING_NEWS_CACHE_PATH = path.join(
  DATA_ROOT,
  'cache',
  'morning_news_cache.json',
);

const NEWS_FEEDS: Array<{ source: string; url: string }> = [
  {
    source: 'NDTV Profit',
    url: 'https://news.google.com/rss/search?q=site:ndtvprofit.com+stocks+to+watch+OR+shares+when:1d&hl=en-IN&gl=IN&ceid=IN:en',
  },
  {
    source: 'Zee Business',
    url: 'https://news.google.com/rss/search?q=site:zeebiz.com+stocks+to+watch+OR+shares+when:1d&hl=en-IN&gl=IN&ceid=IN:en',
  },
  {
    source: 'Zee Business Markets',
    url: 'https://www.zeebiz.com/markets/stocks/rss.xml',
  },
];

const BULLISH_WORDS = [
  'upgrade',
  'buy',
  'outperform',
  'order win',
  'bags order',
  'profit jumps',
  'surges',
  'approval',
  'dividend',
  'buyback',
  'target raised',
];

const BEARISH_WORDS = [
  'downgrade',
  'sell',
  'underperform',
  'profit falls',
  'slumps',
  'penalty',
  'notice',
  'probe',
  'weak',
  'target cut',
];

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  return m ? decodeXmlEntities(m[1]) : '';
}

export function classifyNewsSentiment(text: string): 'BULLISH' | 'BEARISH' | 'CATALYST' {
  const low = text.toLowerCase();
  let bHits = 0;
  let sHits = 0;
  for (const w of BULLISH_WORDS) {
    if (low.includes(w)) bHits += 1;
  }
  for (const w of BEARISH_WORDS) {
    if (low.includes(w)) sHits += 1;
  }
  if (bHits > sHits) return 'BULLISH';
  if (sHits > bHits) return 'BEARISH';
  return 'CATALYST';
}

export function buildNewsMatchers(symbolToCompany: Record<string, string>): {
  tickerPatterns: Map<string, RegExp>;
  companyAliases: Map<string, string>;
} {
  const tickerPatterns = new Map<string, RegExp>();
  const companyAliases = new Map<string, string>();

  for (const [sym, fullName] of Object.entries(symbolToCompany)) {
    const upperSym = sym.trim().toUpperCase();
    if (upperSym.length >= 3) {
      const escaped = upperSym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      tickerPatterns.set(upperSym, new RegExp(`\\b${escaped}\\b`, 'i'));
    }
    const clean = fullName
      .toUpperCase()
      .replace(/\b(LIMITED|LTD|INDIA|INDUSTRIES|CORP|CORPORATION)\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length >= 5) {
      companyAliases.set(clean, upperSym);
    }
  }

  const staticAliases: Record<string, string> = {
    'TATA MOTORS': 'TMPV',
    'RELIANCE INDUSTRIES': 'RELIANCE',
    'STATE BANK OF INDIA': 'SBIN',
    'LARSEN & TOUBRO': 'LT',
    'HINDUSTAN AERONAUTICS': 'HAL',
    'BHARAT ELECTRONICS': 'BEL',
  };
  for (const [alias, sym] of Object.entries(staticAliases)) {
    if (symbolToCompany[sym]) {
      companyAliases.set(alias, sym);
    }
  }

  return { tickerPatterns, companyAliases };
}

export function parseRssXmlItems(
  xmlText: string,
  sourceName: string,
  matchers: ReturnType<typeof buildNewsMatchers>,
  seenTitles: Set<string>,
  targetMap: Record<string, NewsArticleMatch[]>,
): void {
  const itemMatches = xmlText.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  for (const block of itemMatches.slice(0, 40)) {
    const title = extractTag(block, 'title');
    const link = extractTag(block, 'link');
    const pubDate = extractTag(block, 'pubDate');
    if (!title || seenTitles.has(title)) continue;
    seenTitles.add(title);

    const foundSyms = new Set<string>();
    for (const [sym, pat] of matchers.tickerPatterns.entries()) {
      if (pat.test(title)) {
        foundSyms.add(sym);
      }
    }

    const titleUpper = title.toUpperCase();
    for (const [alias, sym] of matchers.companyAliases.entries()) {
      if (titleUpper.includes(alias)) {
        foundSyms.add(sym);
      }
    }

    if (foundSyms.size === 0) continue;
    const sentiment = classifyNewsSentiment(title);
    for (const sym of foundSyms) {
      if (!targetMap[sym]) targetMap[sym] = [];
      targetMap[sym].push({
        source: sourceName,
        title,
        url: link,
        published: pubDate,
        sentiment,
      });
    }
  }
}

export async function refreshMorningNews(): Promise<MorningNewsPayload> {
  const { entries } = getCachedUniverse();
  const symbolToCompany: Record<string, string> = {};
  for (const e of entries) {
    symbolToCompany[e.underlying.trim().toUpperCase()] = e.name || e.underlying;
  }

  const matchers = buildNewsMatchers(symbolToCompany);
  const matchedBySymbol: Record<string, NewsArticleMatch[]> = {};
  const seenTitles = new Set<string>();

  await Promise.all(
    NEWS_FEEDS.map(async (feed) => {
      try {
        const resp = await fetch(feed.url, {
          signal: AbortSignal.timeout(12_000),
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; FyersQuantScanner/1.0)',
          },
        });
        if (!resp.ok) return;
        const xml = await resp.text();
        parseRssXmlItems(xml, feed.source, matchers, seenTitles, matchedBySymbol);
      } catch {
        // Non-fatal feed failure
      }
    }),
  );

  const payload: MorningNewsPayload = {
    updated_at: new Date().toISOString(),
    stocks_in_news: matchedBySymbol,
  };
  atomicWriteJsonSync(MORNING_NEWS_CACHE_PATH, payload, true);
  telemetry.log(
    'INFO',
    `Morning news scan complete: matched ${Object.keys(matchedBySymbol).length} F&O stock(s) in NDTV Profit / Zee Business.`,
  );
  return payload;
}

export function loadCachedMorningNews(): MorningNewsPayload {
  const saved = readJsonSafe<MorningNewsPayload>(MORNING_NEWS_CACHE_PATH);
  if (saved && saved.stocks_in_news && typeof saved.stocks_in_news === 'object') {
    return saved;
  }
  return {
    updated_at: null,
    stocks_in_news: {},
  };
}
