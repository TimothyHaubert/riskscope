// Perpetual futures risk math — pure functions.
// Conventions: size in base units (positive), side carries direction, prices in USDC.
// Liquidation happens when account equity falls to the maintenance margin requirement.

import type { PerpPosition } from "@/lib/types";

export interface MarginState {
  notional: number;
  unrealizedPnl: number;
  initialMargin: number;
  maintenanceMargin: number;
  equity: number;
  healthFactor: number; // equity / maintenance requirement; liq at 1.0
  liquidationPrice: number | null; // null only when mathematically unreachable
}

export function notional(size: number, price: number): number {
  return size * price;
}

export function unrealizedPnl(side: "long" | "short", size: number, entryPrice: number, markPrice: number): number {
  return side === "long" ? size * (markPrice - entryPrice) : size * (entryPrice - markPrice);
}

export function initialMargin(size: number, entryPrice: number, leverage: number): number {
  return (size * entryPrice) / leverage;
}

/** Isolated-position liquidation price (closed form):
 *  long:  P* = entry · (1 − 1/L) / (1 − m)
 *  short: P* = entry · (1 + 1/L) / (1 + m)
 *  Derived from margin + uPnL(P) = m · size · P. */
export function liquidationPrice(side: "long" | "short", size: number, entryPrice: number, leverage: number, mmr: number): number {
  if (side === "long") {
    const denom = 1 - mmr;
    if (denom <= 0) return Number.POSITIVE_INFINITY;
    return (entryPrice * (1 - 1 / leverage)) / denom;
  }
  const denom = 1 + mmr;
  return (entryPrice * (1 + 1 / leverage)) / denom;
}

/**
 * Numeric liquidation price via bisection — used to verify the closed form and to
 * handle cases (fees, non-standard margining) where the closed form is not exact.
 * Returns the mark price at which equity(P) = maintenanceRequirement(P).
 */
export function liquidationPriceNumeric(
  side: "long" | "short",
  size: number,
  entryPrice: number,
  leverage: number,
  mmr: number,
  opts?: { feeRate?: number; lo?: number; hi?: number; iters?: number },
): number {
  const feeRate = opts?.feeRate ?? 0;
  const iters = opts?.iters ?? 80;
  const posted = initialMargin(size, entryPrice, leverage);
  const deficit = (p: number): number => {
    const pnl = unrealizedPnl(side, size, entryPrice, p);
    const closeCost = feeRate * size * p;
    const equity = posted + pnl - closeCost;
    const maint = mmr * size * p;
    return equity - maint; // > 0 healthy, < 0 underwater
  };

  let lo = opts?.lo ?? entryPrice * 0.02;
  let hi = opts?.hi ?? entryPrice * 4;
  // Bracket the root.
  if (side === "long") {
    hi = entryPrice; // longs liquidate below entry (for L >= 1)
    if (deficit(lo) > 0) return Number.NaN; // never liquidates in range
    if (deficit(hi) < 0) return entryPrice; // already underwater at entry
  } else {
    lo = entryPrice;
    if (deficit(hi) > 0) return Number.NaN;
    if (deficit(lo) < 0) return entryPrice;
  }
  for (let i = 0; i < iters; i++) {
    const mid = (lo + hi) / 2;
    if (deficit(mid) > 0) {
      if (side === "long") hi = mid;
      else lo = mid;
    } else {
      if (side === "long") lo = mid;
      else hi = mid;
    }
  }
  return side === "long" ? (lo + hi) / 2 : (lo + hi) / 2;
}

/** Full margin state of an isolated position at a mark price. */
export function marginState(pos: PerpPosition, markPrice: number, mmr: number): MarginState {
  const n = notional(pos.size, markPrice);
  const pnl = unrealizedPnl(pos.side, pos.size, pos.entryPrice, markPrice);
  const im = initialMargin(pos.size, pos.entryPrice, pos.leverage);
  const mm = mmr * n;
  const equity = pos.margin + pnl;
  const liq = liquidationPrice(pos.side, pos.size, pos.entryPrice, pos.leverage, mmr);
  return {
    notional: n,
    unrealizedPnl: pnl,
    initialMargin: im,
    maintenanceMargin: mm,
    equity,
    healthFactor: mm > 0 ? equity / mm : Number.POSITIVE_INFINITY,
    liquidationPrice: Number.isFinite(liq) ? liq : null,
  };
}

export interface VenueRisk {
  venue: string;
  margining: "cross" | "isolated";
  collateral: number;
  /** Net worth held at this venue: collateral + margins + uPnL. */
  equity: number;
  /** Equity actually backing positions (excludes unallocated collateral at isolated venues). */
  riskEquity: number;
  grossNotional: number;
  netNotional: number;
  maintenanceRequirement: number;
  healthFactor: number; // riskEquity / maintenance requirement (cross-account)
  unrealizedPnl: number;
}

/** Cross-account risk for a set of positions sharing one collateral pool. */
export function venueRisk(
  venue: string,
  collateral: number,
  positions: PerpPosition[],
  markPrices: Record<string, number>,
  mmrByMarket: Record<string, number>,
  margining: "cross" | "isolated" = "cross",
): VenueRisk {
  let pnl = 0;
  let gross = 0;
  let signed = 0;
  let maint = 0;
  let margins = 0;
  for (const p of positions) {
    const price = markPrices[p.marketId];
    if (price === undefined) continue;
    const n = notional(p.size, price);
    pnl += unrealizedPnl(p.side, p.size, p.entryPrice, price);
    gross += n;
    signed += p.side === "long" ? n : -n;
    maint += (mmrByMarket[p.marketId] ?? 0.05) * n;
    margins += p.margin;
  }
  // Cross venue: the whole collateral pool backs every position (margin field is
  // informational). Isolated venue: each position stands on its own posted margin;
  // free collateral is not at risk but still belongs to the trader's net worth.
  const riskEquity = margining === "cross" ? collateral + pnl : margins + pnl;
  const equity = margining === "cross" ? collateral + pnl : collateral + margins + pnl;
  return {
    venue,
    margining,
    collateral,
    equity,
    riskEquity,
    grossNotional: gross,
    netNotional: signed,
    maintenanceRequirement: maint,
    healthFactor: maint > 0 ? riskEquity / maint : Number.POSITIVE_INFINITY,
    unrealizedPnl: pnl,
  };
}

export interface PositionRiskRow extends MarginState {
  position: PerpPosition;
  markPrice: number;
  /** Signed percentage distance from mark to liquidation (positive = safe). */
  liqDistancePct: number;
  /** Funding accrual: per 8h interval and projected daily (negative = paying). */
  fundingPerInterval: number;
  fundingDaily: number;
}

export function positionRiskRow(pos: PerpPosition, markPrice: number, mmr: number, fundingRate: number): PositionRiskRow {
  const state = marginState(pos, markPrice, mmr);
  const notionalNow = state.notional;
  // Longs pay positive funding; shorts receive it.
  const perInterval = pos.side === "long" ? -notionalNow * fundingRate : notionalNow * fundingRate;
  const dist =
    state.liquidationPrice !== null
      ? pos.side === "long"
        ? ((markPrice - state.liquidationPrice) / markPrice) * 100
        : ((state.liquidationPrice - markPrice) / markPrice) * 100
      : Number.POSITIVE_INFINITY;
  return {
    ...state,
    position: pos,
    markPrice,
    liqDistancePct: dist,
    fundingPerInterval: perInterval,
    fundingDaily: perInterval * 3,
  };
}

/** Total projected daily funding across positions (negative = net payer). */
export function fundingBurn(rows: PositionRiskRow[]): number {
  return rows.reduce((acc, r) => acc + r.fundingDaily, 0);
}
