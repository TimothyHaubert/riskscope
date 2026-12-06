// Client-side payload shapes (structural mirrors of the server responses).
// Kept free of server imports so client bundles stay small.

import type { Alert, PerpMarket, PredictionMarket, PredictionPosition, PerpPosition, SourceStatus } from "@/lib/types";

export interface MarketsResponse {
  perp: Array<PerpMarket & { price: number; changePct24h: number }>;
  prediction: Array<PredictionMarket & { changePct: number; hoursToResolution: number }>;
  prices: Record<string, number>;
  source: SourceStatus;
}

export interface PerpRowDto {
  position: PerpPosition;
  markPrice: number;
  notional: number;
  unrealizedPnl: number;
  initialMargin: number;
  maintenanceMargin: number;
  equity: number;
  healthFactor: number;
  liquidationPrice: number | null;
  liqDistancePct: number;
  fundingPerInterval: number;
  fundingDaily: number;
}

export interface PredictionRowDto {
  position: PredictionPosition;
  market: PredictionMarket;
  markPrice: number;
  marketValue: number;
  costBasis: number;
  unrealizedPnl: number;
  maxProfit: number;
  maxLoss: number;
  probMove1pp: number;
  hoursToResolution: number;
}

export interface VenueDto {
  venue: string;
  margining: "cross" | "isolated";
  collateral: number;
  equity: number;
  riskEquity: number;
  grossNotional: number;
  netNotional: number;
  maintenanceRequirement: number;
  healthFactor: number;
  unrealizedPnl: number;
}

export interface StressCellDto {
  base: string;
  shockPct: number;
  portfolioPnl: number;
  equityAfter: number;
  healthAfter: number;
  liquidating: boolean;
}

export interface PortfolioResponse {
  wallet: string;
  equity: number;
  collateral: number;
  riskEquity: number;
  unrealizedPnl: number;
  grossExposure: number;
  netExposure: number;
  maintenanceRequirement: number;
  healthFactor: number;
  fundingDaily: number;
  var95: number;
  var99: number;
  portfolioVolDaily: number;
  venues: VenueDto[];
  perpRows: PerpRowDto[];
  predictionRows: PredictionRowDto[];
  worstStress: StressCellDto | null;
  stressGrid: StressCellDto[];
  stressShocks: number[];
  alerts: Alert[];
  prices: Record<string, number>;
  generatedAt: number;
}

export interface InventoryRowDto {
  marketId: string;
  symbol: string;
  kind: "perp" | "prediction";
  base: string | null;
  netDelta: number;
  grossInventory: number;
  skew: number;
  exposureUsd: number;
  markoutUsd: number;
  fillCount: number;
}

export interface HedgeDto {
  base: string;
  action: "buy" | "sell";
  sizeBase: number;
  venue: string;
  reason: string;
  estNotionalUsd: number;
}

export interface FillDto {
  id: string;
  marketId: string;
  symbol: string;
  kind: "perp" | "prediction";
  side: string;
  qty: number;
  fillPrice: number;
  priceNow: number;
  time: number;
}

export interface LpResponse {
  inventory: InventoryRowDto[];
  hedges: HedgeDto[];
  concentrationPct: number;
  recentFills: FillDto[];
  totals: { grossUsd: number; markoutUsd: number; fills: number };
  alerts: Alert[];
  prices: Record<string, number>;
  generatedAt: number;
}

export interface CascadeRoundDto {
  round: number;
  price: number;
  liquidatedAccounts: number;
  liquidatedNotional: number;
  feeToInsurance: number;
}

export interface CascadeDto {
  base: string;
  shockPct: number;
  initialPrice: number;
  finalPrice: number;
  rounds: CascadeRoundDto[];
  totalLiquidatedAccounts: number;
  totalLiquidatedNotional: number;
  totalFeeToInsurance: number;
  cascadeMultiplier: number;
  oiBefore: number;
  oiAfter: number;
}

export interface OracleHealthDto {
  base: string;
  source: "pyth" | "jupiter" | "sim";
  price: number;
  confidence?: number;
  confPct?: number;
  ageSeconds?: number;
  stale: boolean;
}

export interface ProtocolResponse {
  oi: { totalOiUsd: number; longOiUsd: number; shortOiUsd: number; longShortRatio: number; avgFunding: number };
  oiHistory: { t: number; total: number; long: number; short: number }[];
  priceHistory: Record<string, { t: number; p: number }[]>;
  oracle: OracleHealthDto[];
  stablePrice: number;
  cascade: CascadeDto;
  cascadeGrid: { shockPct: number; notional: number; accounts: number }[];
  insurance: { balance: number; worstCascadeLoss: number; coverageRatio: number; survivableShockPct: number };
  topAtRisk: { id: string; venue: string; base: string; side: string; size: number; notional: number; healthFactor: number; equity: number }[];
  alerts: Alert[];
  prices: Record<string, number>;
  generatedAt: number;
}

export interface HealthResponse {
  engine: { tick: number; now: number; assets: Record<string, { price: number; source: string }> };
  prices: {
    source: "pyth" | "jupiter" | "sim";
    status: "live" | "unavailable";
    latencyMs?: number;
    detail?: string;
    pyth: { status: string; latencyMs?: number; detail?: string };
    jupiter: { status: string; latencyMs?: number; detail?: string };
  };
  pyth: { status: string; latencyMs?: number; detail?: string };
  solanaRpc: { endpoint: string; status: string; latencyMs?: number; version?: string; detail?: string };
  generatedAt: number;
}

export interface WalletResponse {
  address: string;
  solBalance: number;
  lamports: number;
  tokenAccounts: { mint: string; amount: number; decimals: number }[];
  slot: number;
  latencyMs: number;
  endpoint: string;
  cached?: boolean;
  error?: string;
  detail?: string;
}
