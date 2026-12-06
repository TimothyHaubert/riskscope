// Protocol-level risk: open interest, liquidation cascade simulation,
// insurance-fund solvency, oracle health. Pure functions.

import type { PerpMarket, PricePoint, ProtocolAccount } from "@/lib/types";
import { unrealizedPnl } from "@/lib/risk/perps";

export interface AccountRiskRow {
  account: ProtocolAccount;
  markPrice: number;
  equity: number;
  maintenance: number;
  healthFactor: number;
  liquidated: boolean;
}

export function accountRisk(a: ProtocolAccount, shockedPrice: number, mmr: number, liqFeeRate: number): AccountRiskRow {
  const n = a.size * shockedPrice;
  const pnl = unrealizedPnl(a.side, a.size, a.entryPrice, shockedPrice);
  const closeCost = liqFeeRate * n; // assume closing cost in worst case
  const equity = a.collateral + pnl - closeCost;
  const maint = mmr * n;
  return {
    account: a,
    markPrice: shockedPrice,
    equity,
    maintenance: maint,
    healthFactor: maint > 0 ? equity / maint : Number.POSITIVE_INFINITY,
    liquidated: equity < maint,
  };
}

export interface CascadeRound {
  round: number;
  price: number; // price of the shocked asset at end of round
  liquidatedAccounts: number;
  liquidatedNotional: number;
  feeToInsurance: number;
}

export interface CascadeResult {
  base: string;
  shockPct: number;
  initialPrice: number;
  finalPrice: number;
  rounds: CascadeRound[];
  totalLiquidatedAccounts: number;
  totalLiquidatedNotional: number;
  totalFeeToInsurance: number;
  /** Final loss vs the loss from round-1 liquidations alone. */
  cascadeMultiplier: number;
  oiBefore: number;
  oiAfter: number;
}

/**
 * Liquidation cascade simulator.
 * Round 0: shock the asset price. Any account whose equity < maintenance is
 * liquidated: its position is force-closed, and the closing flow pushes the
 * price further in the shock direction with impact = k · liquidatedNotional / liquidity.
 * Repeats until no new liquidations or maxRounds.
 */
export function simulateCascade(
  base: string,
  shockPct: number,
  accounts: ProtocolAccount[],
  market: PerpMarket,
  spot: number,
  opts?: { impactK?: number; maxRounds?: number },
): CascadeResult {
  const impactK = opts?.impactK ?? 0.0008; // price impact per $1 liquidated notional
  const maxRounds = opts?.maxRounds ?? 6;
  const mmr = market.maintenanceMarginRatio;
  const fee = market.liquidationFeeRate;
  const liquidity = Math.max(market.dailyVolume * 0.02, 50_000); // effective book depth in USDC

  let price = spot * (1 + shockPct / 100);
  const initialPrice = price;
  const rounds: CascadeRound[] = [];
  const alive = accounts.map((a) => ({ ...a }));
  let totalNotional = 0;
  let totalAccounts = 0;
  let totalFees = 0;
  let firstRoundNotional = 0;

  for (let r = 0; r < maxRounds; r++) {
    let liqNotional = 0;
    let liqAccounts = 0;
    let fees = 0;
    for (const a of alive) {
      if (a.size <= 0) continue;
      const row = accountRisk(a, price, mmr, fee);
      if (row.liquidated) {
        const n = a.size * price;
        liqNotional += n;
        fees += fee * n;
        liqAccounts += 1;
        a.size = 0; // force-closed
      }
    }
    if (liqAccounts === 0) break;
    // Forced flows push price further in shock direction:
    // net direction = majority side liquidated relative to shock direction.
    const shockDir = shockPct >= 0 ? 1 : -1;
    const impact = (liqNotional / liquidity) * impactK * liquidity; // ≈ impactK · liqNotional
    price = price * (1 + shockDir * (impact / liquidity));
    rounds.push({
      round: r + 1,
      price,
      liquidatedAccounts: liqAccounts,
      liquidatedNotional: liqNotional,
      feeToInsurance: fees,
    });
    if (r === 0) firstRoundNotional = liqNotional;
    totalNotional += liqNotional;
    totalAccounts += liqAccounts;
    totalFees += fees;
  }

  const oiBefore = market.openInterest * spot;
  const oiAfter = oiBefore - totalNotional > 0 ? oiBefore - totalNotional : oiBefore * 0.2;
  const multiplier = firstRoundNotional > 0 ? totalNotional / firstRoundNotional : 1;

  return {
    base,
    shockPct,
    initialPrice,
    finalPrice: price,
    rounds,
    totalLiquidatedAccounts: totalAccounts,
    totalLiquidatedNotional: totalNotional,
    totalFeeToInsurance: totalFees,
    cascadeMultiplier: multiplier,
    oiBefore,
    oiAfter,
  };
}

export interface OiStats {
  totalOiUsd: number;
  longOiUsd: number;
  shortOiUsd: number;
  longShortRatio: number;
  avgFunding: number; // base points per 8h
}

export function oiStats(markets: PerpMarket[], prices: Record<string, number>): OiStats {
  let long = 0;
  let short = 0;
  let fundingWeighted = 0;
  let oiWeight = 0;
  for (const m of markets) {
    const price = prices[m.base] ?? 0;
    long += m.longOi * price;
    short += m.shortOi * price;
    const oi = (m.longOi + m.shortOi) * price;
    fundingWeighted += m.fundingRate * oi;
    oiWeight += oi;
  }
  return {
    totalOiUsd: long + short,
    longOiUsd: long,
    shortOiUsd: short,
    longShortRatio: short > 0 ? long / short : Number.POSITIVE_INFINITY,
    avgFunding: oiWeight > 0 ? fundingWeighted / oiWeight : 0,
  };
}

export interface OracleHealth {
  base: string;
  source: "pyth" | "jupiter" | "sim";
  price: number;
  confidence?: number;
  confPct?: number; // conf / price * 100
  ageSeconds?: number;
  stale: boolean;
}

/** Per-provider staleness budget: Pyth publishes ~1/s, Jupiter refreshes once a minute. */
export function stalenessLimitFor(source: string): number {
  return source === "pyth" ? 30 : source === "jupiter" ? 180 : 120;
}

export function oracleHealth(point: PricePoint, nowMs: number, stalenessLimitSec = 30): OracleHealth {
  const age = point.publishedAt !== undefined ? (nowMs - point.publishedAt) / 1000 : undefined;
  const confPct = point.confidence !== undefined && point.price > 0 ? (point.confidence / point.price) * 100 : undefined;
  return {
    base: point.base,
    source: point.source,
    price: point.price,
    confidence: point.confidence,
    confPct,
    ageSeconds: age,
    stale: age !== undefined ? age > stalenessLimitSec : false,
  };
}

export interface InsuranceState {
  balance: number;
  worstCascadeLoss: number; // tail loss estimate at max modeled shock
  coverageRatio: number; // balance / worstCascadeLoss
  survivableShockPct: number; // max shock before fund depletion (coarse grid search)
}

export function insuranceState(balance: number, cascadeFn: (shockPct: number) => CascadeResult, grid: number[] = [-30, -25, -20, -15, -12, -10, -8, -6, -5]): InsuranceState {
  let worstLoss = 0;
  let worstShock = 0;
  let survivable = 0;
  for (const s of grid) {
    const r = cascadeFn(s);
    // worst-case shortfall ≈ 0.5% of liquidated notional (margin already absorbed most of the loss)
    const shortfall = r.totalLiquidatedNotional * 0.005;
    if (r.totalLiquidatedNotional > worstLoss) {
      worstLoss = r.totalLiquidatedNotional;
      worstShock = s;
    }
    if (balance >= shortfall) survivable = Math.max(survivable, Math.abs(s));
  }
  const tailLoss = worstLoss * 0.005;
  return {
    balance,
    worstCascadeLoss: tailLoss,
    coverageRatio: tailLoss > 0 ? balance / tailLoss : Number.POSITIVE_INFINITY,
    survivableShockPct: survivable || Math.abs(worstShock),
  };
}
