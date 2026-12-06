// Prediction-market risk math — pure functions.
// Shares pay exactly 1 USDC if the outcome matches the side held, 0 otherwise.

import type { PredictionMarket, PredictionPosition } from "@/lib/types";

export interface PredictionRiskRow {
  position: PredictionPosition;
  market: PredictionMarket;
  markPrice: number; // price of the held side
  marketValue: number; // shares · mark
  costBasis: number; // shares · avgPrice
  unrealizedPnl: number;
  maxProfit: number; // if resolved in favor (value − cost)
  maxLoss: number; // if resolved against (−cost)
  breakevenProb: number; // implied prob needed at resolution to break even
  probMove1pp: number; // $ change per 1pp probability move
  hoursToResolution: number;
  /** Exposure in "directional USDC" = shares · mark, signed by side. */
  signedExposure: number;
}

export function sidePrice(market: PredictionMarket, side: "YES" | "NO"): number {
  return side === "YES" ? market.yesPrice : 1 - market.yesPrice;
}

export function predictionRiskRow(position: PredictionPosition, market: PredictionMarket, nowMs: number): PredictionRiskRow {
  const mark = sidePrice(market, position.side);
  const marketValue = position.shares * mark;
  const cost = position.shares * position.avgPrice;
  const pnl = marketValue - cost;
  const maxProfit = position.shares - cost;
  const hoursToResolution = Math.max(0, (market.resolutionAt - nowMs) / 3_600_000);
  return {
    position,
    market,
    markPrice: mark,
    marketValue,
    costBasis: cost,
    unrealizedPnl: pnl,
    maxProfit,
    maxLoss: -cost,
    breakevenProb: position.avgPrice,
    probMove1pp: position.shares * 0.01,
    hoursToResolution,
    signedExposure: position.side === "YES" ? marketValue : -marketValue,
  };
}

// ---------------------------------------------------------------------------
// Binary-option pricing used for shock re-pricing and hedging.
// Cash-or-nothing digital with Black-76 style formula on the spot asset.
// ---------------------------------------------------------------------------

/** Abramowitz–Stegun 7.1.26 normal CDF (|err| < 7.5e-8). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const poly =
    t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const cdf = 1 - (Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI)) * poly;
  return x >= 0 ? cdf : 1 - cdf;
}

export function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

export interface DigitalModelInputs {
  spot: number;
  strike: number;
  dailyVol: number; // annualized in "daily vol" units; converted below
  yearsToResolution: number;
}

/**
 * Total log-vol over the horizon from a DAILY vol input, floored at 1 hour.
 */
function horizonVol(dailyVol: number, days: number): number {
  return dailyVol * Math.sqrt(Math.max(days, 1 / 24));
}

/**
 * P(spot_T > strike) under lognormal dynamics (drift 0), blended with a
 * two-regime fat-tail mixture (80% base vol / 20% doubled vol) so that far
 * out-of-the-money probabilities stay nonzero, matching how prediction
 * markets actually price tail events.
 */
export function probAbove({ spot, strike, dailyVol, yearsToResolution }: DigitalModelInputs): number {
  const days = yearsToResolution * 365;
  const sigma = horizonVol(dailyVol, days);
  if (sigma <= 0) return spot > strike ? 1 : 0;
  const p = (s: number): number => normCdf((Math.log(spot / strike) - (s * s) / 2) / s);
  return 0.8 * p(sigma) + 0.2 * p(2 * sigma);
}

/**
 * Model probability that `market` resolves YES given a shocked spot.
 * We anchor to the market's current implied probability and apply only the
 * *shift* the model implies, so live market pricing stays authoritative.
 */
export function modelProbShift(market: PredictionMarket, shockedSpot: number, spotNow: number): number {
  if (!market.spotLinked || market.strike === undefined) return 0;
  const years = Math.max((market.resolutionAt - Date.now()) / (365 * 24 * 3600 * 1000), 1 / (365 * 24));
  const base = probAbove({ spot: spotNow, strike: market.strike, dailyVol: market.dailyVol, yearsToResolution: years });
  const shocked = probAbove({ spot: shockedSpot, strike: market.strike, dailyVol: market.dailyVol, yearsToResolution: years });
  return shocked - base;
}

/**
 * Digital-option delta w.r.t. spot for a YES share: d(value)/d(spot) per share,
 * in probability points per USDC of spot move. NO shares carry the negated delta.
 * Uses the same two-regime mixture as probAbove for consistency.
 */
export function digitalDeltaPerShare(market: PredictionMarket, spot: number, side: "YES" | "NO"): number {
  if (!market.spotLinked || market.strike === undefined) return 0;
  const days = ((market.resolutionAt - Date.now()) / (365 * 24 * 3600 * 1000)) * 365;
  const sigma = horizonVol(market.dailyVol, days);
  if (sigma <= 0) return 0;
  const delta = (s: number): number => {
    const d2 = (Math.log(spot / market.strike!) - (s * s) / 2) / s;
    return normPdf(d2) / (spot * s);
  };
  const d = 0.8 * delta(sigma) + 0.2 * delta(2 * sigma);
  return side === "YES" ? d : -d;
}

/**
 * Hedge suggestion in perp base units for a book of prediction positions on the
 * same linked asset: net delta (base units) = Σ shares_i · digitalDelta_i.
 */
export function netDeltaBaseUnits(markets: PredictionMarket[], positions: PredictionPosition[], spotByBase: Record<string, number>, linkedBase: string): number {
  let delta = 0;
  for (const p of positions) {
    const m = markets.find((mm) => mm.id === p.marketId);
    if (!m || m.spotLinked !== linkedBase) continue;
    const spot = spotByBase[linkedBase];
    if (!spot) continue;
    delta += p.shares * digitalDeltaPerShare(m, spot, p.side);
  }
  return delta;
}
