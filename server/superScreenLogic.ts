import type { IntradayStructure } from './intradayMetrics.ts';
import type {
  HotTier,
  InstitutionalTradePlan,
  NewsArticleMatch,
  SuperScreenConfig,
} from './superScreenTypes.ts';

export const DEFAULT_SUPERSCREEN_CONFIG: SuperScreenConfig = {
  min_score: 75,
  max_risk_inr: 2000,
  max_sl_pct: 1.35,
  entry_buffer_pct: 0.05,
};

export function sanitizeSuperScreenConfig(
  partial?: Partial<SuperScreenConfig>,
  base: SuperScreenConfig = DEFAULT_SUPERSCREEN_CONFIG,
): SuperScreenConfig {
  const minScoreRaw = Number(partial?.min_score ?? base.min_score);
  const maxRiskRaw = Number(partial?.max_risk_inr ?? base.max_risk_inr);
  const maxSlRaw = Number(partial?.max_sl_pct ?? base.max_sl_pct);
  const bufRaw = Number(partial?.entry_buffer_pct ?? base.entry_buffer_pct);

  return {
    min_score: Number.isFinite(minScoreRaw)
      ? Math.max(40, Math.min(95, Math.round(minScoreRaw)))
      : base.min_score,
    max_risk_inr: Number.isFinite(maxRiskRaw)
      ? Math.max(500, Math.min(500000, Math.round(maxRiskRaw)))
      : base.max_risk_inr,
    max_sl_pct: Number.isFinite(maxSlRaw)
      ? Math.max(0.25, Math.min(5.0, Number(maxSlRaw.toFixed(2))))
      : base.max_sl_pct,
    entry_buffer_pct: Number.isFinite(bufRaw)
      ? Math.max(0, Math.min(1.0, Number(bufRaw.toFixed(2))))
      : base.entry_buffer_pct,
  };
}

export function evaluateInstitutionalSetup(params: {
  structure: IntradayStructure;
  underlying: string;
  sector: string;
  sectorChgOpenPct: number;
  niftyChgOpenPct: number;
  futOiCurr: number | null;
  futOiPrev: number | null;
  lotSize: number;
  activeBadges: readonly string[];
  newsArticles: readonly NewsArticleMatch[];
  eodReasons: readonly string[];
  cfg: SuperScreenConfig;
}): InstitutionalTradePlan | null {
  const {
    structure,
    underlying,
    sector,
    sectorChgOpenPct,
    niftyChgOpenPct,
    futOiCurr,
    futOiPrev,
    lotSize,
    activeBadges,
    newsArticles,
    eodReasons,
    cfg,
  } = params;

  if (structure.session_open <= 0 || structure.ltp <= 0) return null;

  const chgOpenPct = ((structure.ltp - structure.session_open) / structure.session_open) * 100;
  const alphaPct = chgOpenPct - niftyChgOpenPct;

  let direction: 'LONG' | 'SHORT';
  if (structure.ltp >= structure.session_open && structure.ltp >= structure.vwap) {
    direction = 'LONG';
  } else if (structure.ltp < structure.session_open && structure.ltp < structure.vwap) {
    direction = 'SHORT';
  } else {
    return null;
  }

  let oiChangePct = 0;
  const oiAvailable = Boolean(futOiCurr && futOiPrev && futOiPrev > 0);
  if (futOiCurr && futOiPrev && futOiPrev > 0) {
    oiChangePct = ((futOiCurr - futOiPrev) / futOiPrev) * 100;
  }

  const oiRegime: InstitutionalTradePlan['oi_regime'] =
    direction === 'LONG'
      ? oiChangePct > 0
        ? 'LONG_BUILDUP'
        : 'SHORT_COVERING'
      : oiChangePct > 0
        ? 'SHORT_BUILDUP'
        : 'LONG_UNWINDING';

  let score = 0;
  const tags: string[] = [...activeBadges];
  const wasEodHot = eodReasons.length > 0;

  // 1. Stage 1 EOD Hot Pick + Morning News + Screeners 1–3 Confluence (Max 25 pts)
  const screenerPts = activeBadges.length * 7;
  const newsPts = newsArticles.length > 0 ? 6 : 0;
  const eodPts = wasEodHot ? 8 : 0;
  if (wasEodHot) {
    tags.unshift(`EOD Hot Pick (${eodReasons[0]})`);
  }
  if (newsArticles.length > 0) {
    tags.push(`News (${newsArticles[0].source})`);
  }
  score += Math.min(25, screenerPts + newsPts + eodPts);

  // 2. Session VWAP Control (Max 20 pts)
  let vwapStatus: 'ABOVE_VWAP' | 'BELOW_VWAP';
  if (direction === 'LONG') {
    vwapStatus = 'ABOVE_VWAP';
    score += structure.ltp > structure.vwap * 1.001 ? 20 : 12;
  } else {
    vwapStatus = 'BELOW_VWAP';
    score += structure.ltp < structure.vwap * 0.999 ? 20 : 12;
  }

  // 3. Futures OI Buildup (Max 25 pts)
  if (oiChangePct >= 2.0) {
    score += 25;
    tags.push(`${oiRegime.replace('_', ' ')} (+${oiChangePct.toFixed(1)}% OI)`);
  } else if (oiChangePct >= 0.8) {
    score += 15;
    tags.push(`OI +${oiChangePct.toFixed(1)}%`);
  } else if (oiChangePct < -1.5) {
    score += 8;
  }

  // 4. Sector & Nifty Alpha Alignment (Max 15 pts)
  if (direction === 'LONG') {
    if (sectorChgOpenPct > 0.15) {
      score += 7;
      tags.push(`Sector +${sectorChgOpenPct.toFixed(2)}%`);
    }
    if (alphaPct >= 0.75) {
      score += 8;
      tags.push(`Alpha +${alphaPct.toFixed(2)}%`);
    }
  } else {
    if (sectorChgOpenPct < -0.15) {
      score += 7;
      tags.push(`Sector ${sectorChgOpenPct.toFixed(2)}%`);
    }
    if (alphaPct <= -0.75) {
      score += 8;
      tags.push(`Alpha ${alphaPct.toFixed(2)}%`);
    }
  }

  // 5. 15-Minute ORB Confirmation (Max 15 pts)
  let orbStatus: InstitutionalTradePlan['orb_status'] = 'INSIDE_ORB';
  const orbLevel = direction === 'LONG' ? structure.orb15_high : structure.orb15_low;
  if (structure.orb15_locked && orbLevel) {
    if (direction === 'LONG') {
      if (structure.last_5m_close !== null && structure.last_5m_close > orbLevel) {
        score += 15;
        orbStatus = 'ORB_CONFIRMED';
        tags.push('15m ORB Break');
      } else if (structure.ltp > orbLevel) {
        score += 8;
        orbStatus = 'INTRABAR_BREAK';
      }
    } else {
      if (structure.last_5m_close !== null && structure.last_5m_close < orbLevel) {
        score += 15;
        orbStatus = 'ORB_CONFIRMED';
        tags.push('15m ORB Breakdown');
      } else if (structure.ltp < orbLevel) {
        score += 8;
        orbStatus = 'INTRABAR_BREAK';
      }
    }
  }

  if (score < cfg.min_score) return null;

  let hotTier: HotTier;
  if (wasEodHot && (newsArticles.length > 0 || activeBadges.length > 0)) {
    hotTier = 'SUPER_HOT';
  } else if (wasEodHot && newsArticles.length > 0) {
    hotTier = 'HOT_NEWS';
  } else {
    hotTier = 'INTRADAY_MOVER';
  }

  const buf = cfg.entry_buffer_pct / 100;
  let entry: number;
  let stopLoss: number;
  let riskPerShare: number;
  let target1: number;
  let target2: number;

  if (direction === 'LONG') {
    const anchor = structure.orb15_high ?? structure.ltp;
    entry = Number(Math.max(anchor * (1 + buf), structure.ltp).toFixed(2));
    const rawSl = Math.min(structure.vwap, structure.last_5m_low ?? structure.vwap);
    stopLoss = Number(Math.min(rawSl, entry * 0.9975).toFixed(2));
    riskPerShare = Math.max(0.05, entry - stopLoss);
    target1 = Number((entry + 1.5 * riskPerShare).toFixed(2));
    target2 = Number((entry + 2.5 * riskPerShare).toFixed(2));
  } else {
    const anchor = structure.orb15_low ?? structure.ltp;
    entry = Number(Math.min(anchor * (1 - buf), structure.ltp).toFixed(2));
    const rawSl = Math.max(structure.vwap, structure.last_5m_high ?? structure.vwap);
    stopLoss = Number(Math.max(rawSl, entry * 1.0025).toFixed(2));
    riskPerShare = Math.max(0.05, stopLoss - entry);
    target1 = Number((entry - 1.5 * riskPerShare).toFixed(2));
    target2 = Number((entry - 2.5 * riskPerShare).toFixed(2));
  }

  const slPct = Number(((riskPerShare / entry) * 100).toFixed(2));
  const recommendedQty = Math.max(1, Math.floor(cfg.max_risk_inr / riskPerShare));
  const fnoLots = Number((recommendedQty / Math.max(1, lotSize)).toFixed(2));

  return {
    symbol: structure.symbol,
    underlying,
    sector,
    hot_tier: hotTier,
    was_eod_hot_pick: wasEodHot,
    direction,
    score,
    oi_regime: oiRegime,
    oi_change_pct: Number(oiChangePct.toFixed(2)),
    oi_available: oiAvailable,
    ltp: structure.ltp,
    chg_open_pct: Number(chgOpenPct.toFixed(2)),
    alpha_vs_nifty_pct: Number(alphaPct.toFixed(2)),
    vwap: structure.vwap,
    vwap_status: vwapStatus,
    orb15_level: orbLevel,
    orb_status: orbStatus,
    confirmations: tags,
    news_headlines: [...newsArticles],
    eod_reasons: [...eodReasons],
    entry_price: entry,
    stop_loss: stopLoss,
    sl_pct: slPct,
    wide_sl_warning: slPct > cfg.max_sl_pct,
    target_1: target1,
    target_2: target2,
    recommended_qty: recommendedQty,
    lot_size: lotSize,
    fno_lots_equiv: fnoLots,
  };
}
