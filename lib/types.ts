// Shared domain types for RiskScope.
// Amounts are in USDC unless stated otherwise.

export type Side = "long" | "short";
export type PredictionSide = "YES" | "NO";

export interface PerpMarket {
  id: string;
  venue: string;
  venueKind: "cross" | "isolated";
  base: string; // underlying asset, e.g. "SOL"
  symbol: string; // e.g. "SOL-PERP"
  maxLeverage: number;
  maintenanceMarginRatio: number;
  liquidationFeeRate: number;
  fundingRate: number; // per 8h interval, positive = longs pay shorts
  openInterest: number; // base units
  longOi: number;
  shortOi: number;
  dailyVolume: number; // USDC notional
  dailyVol: number; // daily return vol, e.g. 0.04
}

export interface PredictionMarket {
  id: string;
  venue: string;
  question: string;
  category: string;
  yesPrice: number; // implied probability of YES in (0, 1)
  prevYesPrice: number;
  volume: number; // USDC
  liquidity: number; // USDC
  resolutionAt: number; // epoch ms
  dailyVol: number; // daily prob vol
  spotLinked: string | null; // linked base asset (e.g. "SOL") if market depends on spot
  strike?: number; // strike for spot-linked markets
}

export interface PricePoint {
  base: string;
  price: number;
  prevPrice: number;
  dailyVol: number;
  source: "pyth" | "jupiter" | "sim";
  confidence?: number; // Pyth conf interval half-width (same unit as price)
  publishedAt?: number; // oracle publish time / provider fetch time (epoch ms)
}

export interface PerpPosition {
  id: string;
  venue: string;
  marketId: string;
  symbol: string;
  base: string;
  side: Side;
  size: number; // base units, always positive; side carries direction
  entryPrice: number;
  leverage: number;
  margin: number; // USDC margin posted (isolated)
  mode: "isolated" | "cross";
}

export interface PredictionPosition {
  id: string;
  marketId: string;
  question: string;
  side: PredictionSide;
  shares: number;
  avgPrice: number; // avg cost per share
}

export interface VenueAccount {
  venue: string;
  usdc: number; // collateral deposited
}

export interface TraderPortfolio {
  wallet: string;
  venues: VenueAccount[];
  perpPositions: PerpPosition[];
  predictionPositions: PredictionPosition[];
}

export interface LPFill {
  id: string;
  marketId: string;
  symbol: string;
  kind: "perp" | "prediction";
  side: Side | PredictionSide; // inventory side acquired
  qty: number; // base units or shares
  fillPrice: number;
  priceNow: number;
  time: number;
}

export interface MarketMakerAccount {
  marketId: string;
  symbol: string;
  kind: "perp" | "prediction";
  base: string | null;
  longSize: number; // perp: base units long
  shortSize: number; // perp: base units short
  yesShares: number;
  noShares: number;
  avgEntryPrice: number; // blended
}

export interface ProtocolAccount {
  id: string;
  venue: string;
  collateral: number; // USDC
  base: string;
  side: Side;
  size: number; // base units
  entryPrice: number;
  leverage: number;
}

export interface Alert {
  id: string;
  scope: "trader" | "lp" | "protocol";
  severity: "info" | "warn" | "critical";
  title: string;
  detail: string;
  metric: string;
  value: string;
  at: number;
}

export interface SourceStatus {
  pyth: ProviderStatus;
  jupiter: ProviderStatus;
  priceSource: PriceSource; // provider actually feeding engine prices
  solanaRpc: { status: "live" | "unavailable"; latencyMs?: number; endpoint: string; detail?: string };
  engineTick: number;
  generatedAt: number;
}

export type PriceSource = "pyth" | "jupiter" | "sim";

export interface ProviderStatus {
  status: "live" | "sim" | "unavailable" | "skipped";
  latencyMs?: number;
  detail?: string;
}
