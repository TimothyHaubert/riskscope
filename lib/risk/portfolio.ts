// Portfolio-level aggregation: unified equity, parametric VaR, stress grid.
// Pure functions; consumes rows produced by perps.ts / predictions.ts.

import type { PerpMarket, PredictionMarket, PerpPosition, PredictionPosition } from "@/lib/types";
import { positionRiskRow, venueRisk, fundingBurn, type PositionRiskRow, type VenueRisk } from "@/lib/risk/perps";
import { predictionRiskRow, modelProbShift, type PredictionRiskRow } from "@/lib/risk/predictions";

export const DEFAULT_CORRELATIONS: Record<string, number> = {
  // Keys are the two assets sorted alphabetically, joined with "|".
  "BTC|ETH": 0.65,
  "BTC|SOL": 0.7,
  "ETH|SOL": 0.75,
};

export function correlation(a: string, b: string): number {
  if (a === b) return 1;
  const key = [a, b].sort().join("|");
  return DEFAULT_CORRELATIONS[key] ?? 0.3;
}

export interface PortfolioSnapshot {
  equity: number;
  collateral: number;
  riskEquity: number; // equity actually backing perp positions (margins + cross pools)
  unrealizedPnl: number;
  grossExposure: number;
  netExposure: number;
  maintenanceRequirement: number;
  healthFactor: number;
  fundingDaily: number;
  var95: number;
  var99: number;
  portfolioVolDaily: number;
  venues: VenueRisk[];
  perpRows: PositionRiskRow[];
  predictionRows: PredictionRiskRow[];
  worstStress: StressCell | null;
}

export function varForAlpha(exposureByBase: Record<string, number>, volByBase: Record<string, number>, equity: number, z: number): { varValue: number; vol: number } {
  const bases = Object.keys(exposureByBase).filter((b) => exposureByBase[b] !== 0);
  // Portfolio variance = Σ_i Σ_j w_i w_j σ_i σ_j ρ_ij, on relative exposures.
  let variance = 0;
  for (const a of bases) {
    for (const b of bases) {
      const wa = exposureByBase[a] / equity;
      const wb = exposureByBase[b] / equity;
      variance += wa * wb * volByBase[a] * volByBase[b] * correlation(a, b);
    }
  }
  const vol = Math.sqrt(Math.max(variance, 0));
  return { varValue: z * vol * equity, vol };
}

export interface StressCell {
  base: string;
  shockPct: number; // negative = price down
  portfolioPnl: number;
  equityAfter: number;
  healthAfter: number;
  liquidating: boolean;
}

export interface StressContext {
  perpMarkets: PerpMarket[];
  predictionMarkets: PredictionMarket[];
  prices: Record<string, number>; // base → spot
  mmrByMarket: Record<string, number>;
  /** Net-worth equity at no shock (free collateral + margins + prediction MTM). */
  equity: number;
  /** Equity backing perp positions at no shock (margins + cross pools). */
  riskEquity: number;
}

/**
 * Applies a uniform shock to one base asset and re-prices the whole book.
 * Prediction positions re-price via the anchored model-probability shift.
 */
export function stressPnl(
  base: string,
  shockPct: number,
  perpPositions: PerpPosition[],
  predictionPositions: PredictionPosition[],
  ctx: StressContext,
): StressCell {
  const shocked = ctx.prices[base] * (1 + shockPct / 100);
  const prices = { ...ctx.prices, [base]: shocked };

  let pnl = 0;
  let maint = 0;
  for (const p of perpPositions) {
    const price = prices[p.base];
    if (price === undefined) continue;
    const dir = p.side === "long" ? 1 : -1;
    pnl += dir * p.size * (price - p.entryPrice);
    maint += (ctx.mmrByMarket[p.marketId] ?? 0.05) * p.size * price;
  }
  for (const p of predictionPositions) {
    const m = ctx.predictionMarkets.find((mm) => mm.id === p.marketId);
    if (!m) continue;
    const shift = m.spotLinked && prices[m.spotLinked] !== undefined ? modelProbShift(m, prices[m.spotLinked], ctx.prices[m.spotLinked]) : 0;
    const yesAfter = Math.min(1, Math.max(0, m.yesPrice + shift));
    const mark = p.side === "YES" ? yesAfter : 1 - yesAfter;
    pnl += p.shares * (mark - p.avgPrice);
  }
  const equityAfter = ctx.equity + pnl;
  const riskEquityAfter = ctx.riskEquity + pnl;
  return {
    base,
    shockPct,
    portfolioPnl: pnl,
    equityAfter,
    healthAfter: maint > 0 ? riskEquityAfter / maint : Number.POSITIVE_INFINITY,
    liquidating: maint > 0 && riskEquityAfter < maint,
  };
}

export const STRESS_SHOCKS = [-30, -20, -15, -10, -5, 5, 10, 15, 20, 30];

export function buildPortfolioSnapshot(
  portfolio: { venues: { venue: string; usdc: number }[]; perpPositions: PerpPosition[]; predictionPositions: PredictionPosition[] },
  perpMarkets: PerpMarket[],
  predictionMarkets: PredictionMarket[],
  prices: Record<string, number>,
  volByBase: Record<string, number>,
  nowMs: number,
): PortfolioSnapshot {
  const mmrByMarket: Record<string, number> = {};
  const marketById = new Map(perpMarkets.map((m) => [m.id, m]));
  for (const m of perpMarkets) mmrByMarket[m.id] = m.maintenanceMarginRatio;

  const perpRows = portfolio.perpPositions.map((p) => {
    const m = marketById.get(p.marketId);
    const mmr = m?.maintenanceMarginRatio ?? 0.05;
    const funding = m?.fundingRate ?? 0;
    const price = prices[p.base] ?? p.entryPrice;
    return positionRiskRow(p, price, mmr, funding);
  });

  const predictionRows: PredictionRiskRow[] = [];
  for (const p of portfolio.predictionPositions) {
    const m = predictionMarkets.find((mm) => mm.id === p.marketId);
    if (!m) continue;
    predictionRows.push(predictionRiskRow(p, m, nowMs));
  }

  // Venue-level risk: group by venue. venueRisk indexes prices by marketId and
  // applies the venue's margining mode (cross pools vs isolated margins).
  const marketPrices: Record<string, number> = {};
  for (const m of perpMarkets) marketPrices[m.id] = prices[m.base] ?? 0;
  const venues = portfolio.venues.map((v) => {
    const venuePositions = portfolio.perpPositions.filter((p) => p.venue === v.venue);
    const margining = venuePositions[0]?.mode ?? "cross";
    return venueRisk(v.venue, v.usdc, venuePositions, marketPrices, mmrByMarket, margining);
  });

  const collateral = portfolio.venues.reduce((a, v) => a + v.usdc, 0);
  const upnl = perpRows.reduce((a, r) => a + r.unrealizedPnl, 0) + predictionRows.reduce((a, r) => a + r.unrealizedPnl, 0);
  const equity = venues.reduce((a, v) => a + v.equity, 0) + predictionRows.reduce((a, r) => a + r.marketValue, 0);
  const riskEquity = venues.reduce((a, v) => a + v.riskEquity, 0);
  const gross = perpRows.reduce((a, r) => a + r.notional, 0);
  const net = perpRows.reduce((a, r) => a + (r.position.side === "long" ? r.notional : -r.notional), 0);
  const maint = venues.reduce((a, v) => a + v.maintenanceRequirement, 0);

  // VaR exposures: perp exposure per base + prediction delta-adjusted exposure.
  const exposureByBase: Record<string, number> = {};
  for (const r of perpRows) {
    exposureByBase[r.position.base] = (exposureByBase[r.position.base] ?? 0) + (r.position.side === "long" ? r.notional : -r.notional);
  }
  for (const p of portfolio.predictionPositions) {
    const m = predictionMarkets.find((mm) => mm.id === p.marketId);
    if (!m) continue;
    const exposure = p.shares * (m.yesPrice); // worst-case notional proxy
    const dir = p.side === "YES" ? 1 : -1;
    if (m.spotLinked && volByBase[m.spotLinked] !== undefined) {
      exposureByBase[m.spotLinked] = (exposureByBase[m.spotLinked] ?? 0) + dir * exposure * 0.5; // 0.5 = approximate binary delta
    } else {
      exposureByBase[m.id] = (exposureByBase[m.id] ?? 0) + dir * exposure;
      volByBase[m.id] = m.dailyVol;
    }
  }

  const { varValue: var95, vol } = varForAlpha(exposureByBase, volByBase, equity, 1.645);
  const { varValue: var99 } = varForAlpha(exposureByBase, volByBase, equity, 2.326);

  const ctx: StressContext = {
    perpMarkets,
    predictionMarkets,
    prices,
    mmrByMarket,
    equity,
    riskEquity,
  };
  const bases = Array.from(new Set([...Object.keys(prices)]));
  let worstStress: StressCell | null = null;
  for (const b of bases) {
    for (const s of STRESS_SHOCKS) {
      const cell = stressPnl(b, s, portfolio.perpPositions, portfolio.predictionPositions, ctx);
      if (!worstStress || cell.portfolioPnl < worstStress.portfolioPnl) worstStress = cell;
    }
  }

  return {
    equity,
    collateral,
    riskEquity,
    unrealizedPnl: upnl,
    grossExposure: gross,
    netExposure: net,
    maintenanceRequirement: maint,
    healthFactor: maint > 0 ? riskEquity / maint : Number.POSITIVE_INFINITY,
    fundingDaily: fundingBurn(perpRows),
    var95,
    var99,
    portfolioVolDaily: vol,
    venues,
    perpRows,
    predictionRows,
    worstStress,
  };
}
