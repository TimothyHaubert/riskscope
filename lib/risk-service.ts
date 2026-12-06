// Server-side risk service: binds live engine state to the pure risk library.
// Every API route is a thin wrapper around these functions.

import type { Alert, LPFill, PerpMarket, PredictionMarket, PredictionPosition, SourceStatus } from "@/lib/types";
import type { EngineState } from "@/lib/engine/market-engine";
import { priceMap } from "@/lib/engine/market-engine";
import { buildPortfolioSnapshot, stressPnl, STRESS_SHOCKS, type PortfolioSnapshot, type StressCell, type StressContext } from "@/lib/risk/portfolio";
import { inventoryRows, hedgeSuggestions, concentrationPct, markoutForFill, type HedgeSuggestion, type LPInventoryRow } from "@/lib/risk/lp";
import { oiStats, oracleHealth, simulateCascade, insuranceState, accountRisk, stalenessLimitFor, type CascadeResult, type InsuranceState, type OiStats, type OracleHealth } from "@/lib/risk/protocol";
import { traderAlerts, lpAlerts, protocolAlerts, resolutionRiskAlerts } from "@/lib/risk/alerts";
import { isValidSolanaAddress, auditWallet, RPC_ENDPOINT, type WalletAudit } from "@/lib/engine/solana";

export function traderRisk(state: EngineState, now: number): PortfolioSnapshot & { wallet: string; prices: Record<string, number> } {
  const prices = priceMap(state);
  const volByBase: Record<string, number> = { SOL: 0.042, BTC: 0.031, ETH: 0.045 };
  const snap = buildPortfolioSnapshot(state.trader, state.markets, state.predictions, prices, volByBase, now);
  return { ...snap, wallet: state.trader.wallet, prices };
}

export interface TraderPayload extends PortfolioSnapshot {
  wallet: string;
  prices: Record<string, number>;
  alerts: Alert[];
  stressGrid: StressCell[];
  stressShocks: number[];
}

export function traderPayload(state: EngineState, now: number): TraderPayload {
  const risk = traderRisk(state, now);
  const alerts = [...traderAlerts({ snapshot: risk }, now), ...resolutionRiskAlerts(risk.predictionRows, risk.equity, now)];
  const { grid, shocks } = stressGridPayload(state, now);
  return { ...risk, alerts, stressGrid: grid, stressShocks: shocks };
}

export interface LpPayload {
  inventory: LPInventoryRow[];
  hedges: HedgeSuggestion[];
  concentrationPct: number;
  recentFills: LPFill[];
  totals: { grossUsd: number; markoutUsd: number; fills: number };
  alerts: Alert[];
  prices: Record<string, number>;
}

export function lpPayload(state: EngineState, now: number): LpPayload {
  const prices = priceMap(state);
  const inventory = inventoryRows(state.mmAccounts, state.markets, state.predictions, prices, prices, state.fills);
  const hedges = hedgeSuggestions(inventory, state.markets, prices);
  const totals = {
    grossUsd: inventory.reduce((a, r) => a + r.exposureUsd, 0),
    markoutUsd: state.fills.reduce((a, f) => a + markoutForFill(f), 0),
    fills: state.fills.length,
  };
  return {
    inventory,
    hedges,
    concentrationPct: concentrationPct(inventory),
    recentFills: state.fills.slice(0, 24),
    totals,
    alerts: lpAlerts(inventory, now),
    prices,
  };
}

export interface ProtocolPayload {
  oi: OiStats;
  oiHistory: { t: number; total: number; long: number; short: number }[];
  priceHistory: Record<string, { t: number; p: number }[]>;
  oracle: OracleHealth[];
  stablePrice: number;
  cascade: CascadeResult;
  cascadeGrid: { shockPct: number; notional: number; accounts: number }[];
  insurance: InsuranceState;
  topAtRisk: { id: string; venue: string; base: string; side: string; size: number; notional: number; healthFactor: number; equity: number }[];
  alerts: Alert[];
  prices: Record<string, number>;
}

const CASCASDE_BASE = "SOL";

export function protocolPayload(state: EngineState, now: number, shockPct = -10): ProtocolPayload {
  const prices = priceMap(state);
  const oi = oiStats(state.markets, prices);
  const market = state.markets.find((m) => m.base === CASCASDE_BASE && m.venue.includes("Meridian"))!;
  const cascade = simulateCascade(CASCASDE_BASE, shockPct, state.protocolAccounts, market, prices[CASCASDE_BASE]);
  const cascadeGrid = [-30, -20, -10, -5, 5, 10, 20].map((s) => {
    const r = simulateCascade(CASCASDE_BASE, s, state.protocolAccounts, market, prices[CASCASDE_BASE], { maxRounds: 4 });
    return { shockPct: s, notional: r.totalLiquidatedNotional, accounts: r.totalLiquidatedAccounts };
  });
  const insurance = insuranceState(state.insuranceBalance, (s) =>
    simulateCascade(CASCASDE_BASE, s, state.protocolAccounts, market, prices[CASCASDE_BASE], { maxRounds: 4 }),
  );
  const oracle = Object.entries(state.assets).map(([base, a]) =>
    oracleHealth(
      {
        base,
        price: a.price,
        prevPrice: a.price,
        dailyVol: a.dailyVol,
        source: a.source,
        confidence: a.confidence,
        publishedAt: a.publishedAt,
      },
      now,
      stalenessLimitFor(a.source),
    ),
  );
  const topAtRisk = state.protocolAccounts
    .map((a) => ({ a, row: accountRisk(a, prices[a.base], market.maintenanceMarginRatio, market.liquidationFeeRate) }))
    .filter((x) => x.a.size > 0)
    .sort((x, y) => x.row.healthFactor - y.row.healthFactor)
    .slice(0, 10)
    .map((x) => ({
      id: x.a.id,
      venue: x.a.venue,
      base: x.a.base,
      side: x.a.side,
      size: x.a.size,
      notional: x.a.size * prices[x.a.base],
      healthFactor: x.row.healthFactor,
      equity: x.row.equity,
    }));
  const alerts = protocolAlerts(oracle, cascade, oi, insurance, state.stablePrice, now);
  return {
    oi,
    oiHistory: state.oiHistory.slice(-180),
    priceHistory: {
      SOL: state.priceHistory.SOL.slice(-180),
      BTC: state.priceHistory.BTC.slice(-180),
      ETH: state.priceHistory.ETH.slice(-180),
    },
    oracle,
    stablePrice: state.stablePrice,
    cascade,
    cascadeGrid,
    insurance,
    topAtRisk,
    alerts,
    prices,
  };
}

export interface MarketsPayload {
  perp: Array<PerpMarket & { price: number; changePct24h: number }>;
  prediction: Array<PredictionMarket & { changePct: number; hoursToResolution: number }>;
  prices: Record<string, number>;
  source: SourceStatus;
}

export function marketsPayload(state: EngineState, now: number, sourceStatus: SourceStatus): MarketsPayload {
  const prices = priceMap(state);
  return {
    perp: state.markets.map((m) => ({
      ...m,
      price: prices[m.base],
      changePct24h: ((prices[m.base] - (state.priceHistory[m.base][0]?.p ?? prices[m.base])) / prices[m.base]) * 100,
    })),
    prediction: state.predictions.map((m) => ({
      ...m,
      changePct: ((m.yesPrice - m.prevYesPrice) / Math.max(m.prevYesPrice, 1e-6)) * 100,
      hoursToResolution: Math.max(0, (m.resolutionAt - now) / 3_600_000),
    })),
    prices,
    source: sourceStatus,
  };
}

export function alertsPayload(state: EngineState, now: number): Alert[] {
  const t = traderPayload(state, now).alerts;
  const l = lpPayload(state, now).alerts;
  const p = protocolPayload(state, now).alerts;
  return [...t, ...l, ...p].sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
}

function severityRank(s: Alert["severity"]): number {
  return s === "critical" ? 2 : s === "warn" ? 1 : 0;
}

export function stressGridPayload(state: EngineState, now: number): { grid: StressCell[]; shocks: number[] } {
  const prices = priceMap(state);
  const volByBase: Record<string, number> = { SOL: 0.042, BTC: 0.031, ETH: 0.045 };
  const snap = buildPortfolioSnapshot(state.trader, state.markets, state.predictions, prices, volByBase, now);
  const ctx: StressContext = {
    perpMarkets: state.markets,
    predictionMarkets: state.predictions,
    prices,
    mmrByMarket: Object.fromEntries(state.markets.map((m) => [m.id, m.maintenanceMarginRatio])),
    equity: snap.equity,
    riskEquity: snap.riskEquity,
  };
  const bases = Object.keys(prices);
  const grid: StressCell[] = [];
  for (const b of bases) {
    for (const s of STRESS_SHOCKS) {
      grid.push(stressPnl(b, s, state.trader.perpPositions, state.trader.predictionPositions as PredictionPosition[], ctx));
    }
  }
  return { grid, shocks: STRESS_SHOCKS };
}

export { isValidSolanaAddress, auditWallet, RPC_ENDPOINT };
export type { WalletAudit };
