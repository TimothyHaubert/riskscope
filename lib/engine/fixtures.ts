// Fixtures: the demo trader portfolio, market-maker book, protocol account
// book and insurance fund. All simulated and clearly labeled as such in the UI.

import type { MarketMakerAccount, PerpMarket, PerpPosition, PredictionMarket, PredictionPosition, ProtocolAccount, VenueAccount } from "@/lib/types";
import { probAbove } from "@/lib/risk/predictions";

export interface SeedPrices {
  SOL: number;
  BTC: number;
  ETH: number;
}

// Anchored to approximate market levels at the time of writing (Dec 2026);
// live providers overwrite these on the first successful fetch anyway.
export const DEFAULT_SEED: SeedPrices = { SOL: 56, BTC: 43_800, ETH: 1_320 };

export const VENUES = {
  meridian: "Meridian Perps", // cross margin
  pulse: "Pulse Perps", // isolated margin
  vortex: "Vortex Futures", // isolated margin
  forecast: "Forecast Markets", // prediction venue
} as const;

export function seedPerpMarkets(prices: SeedPrices, now: number): PerpMarket[] {
  const mk = (
    id: string,
    venue: string,
    venueKind: "cross" | "isolated",
    base: keyof SeedPrices,
    maxLev: number,
    mmr: number,
    liqFee: number,
    baseOi: number,
    skewLong: number,
    vol: number,
  ): PerpMarket => {
    const total = baseOi;
    const longOi = total * skewLong;
    const shortOi = total - longOi;
    const price = prices[base];
    return {
      id,
      venue,
      venueKind,
      base,
      symbol: `${base}-PERP`,
      maxLeverage: maxLev,
      maintenanceMarginRatio: mmr,
      liquidationFeeRate: liqFee,
      // funding anchored near fair value with per-market skew
      fundingRate: 0.0001 + (skewLong - 0.5) * 0.0004,
      openInterest: total,
      longOi,
      shortOi,
      dailyVolume: total * price * (2 + skewLong),
      dailyVol: vol,
    };
  };
  return [
    mk("mer-sol", VENUES.meridian, "cross", "SOL", 10, 0.04, 0.005, 52_000, 0.56, 0.042),
    mk("mer-btc", VENUES.meridian, "cross", "BTC", 10, 0.035, 0.005, 640, 0.52, 0.031),
    mk("mer-eth", VENUES.meridian, "cross", "ETH", 8, 0.045, 0.005, 9_800, 0.47, 0.045),
    mk("pul-sol", VENUES.pulse, "isolated", "SOL", 20, 0.05, 0.006, 31_000, 0.61, 0.042),
    mk("pul-btc", VENUES.pulse, "isolated", "BTC", 15, 0.04, 0.006, 410, 0.49, 0.031),
    mk("pul-eth", VENUES.pulse, "isolated", "ETH", 12, 0.05, 0.006, 5_600, 0.55, 0.045),
    mk("vor-sol", VENUES.vortex, "isolated", "SOL", 15, 0.06, 0.007, 18_500, 0.44, 0.042),
    mk("vor-btc", VENUES.vortex, "isolated", "BTC", 12, 0.05, 0.007, 230, 0.51, 0.031),
    mk("vor-eth", VENUES.vortex, "isolated", "ETH", 10, 0.06, 0.007, 3_200, 0.58, 0.045),
  ];
}

/** Prediction markets; spot-linked ones get an internally consistent implied probability. */
export function seedPredictionMarkets(prices: SeedPrices, now: number): PredictionMarket[] {
  const day = 86_400_000;
  const mk = (
    id: string,
    question: string,
    category: string,
    days: number,
    vol: number,
    spotLinked: keyof SeedPrices | null,
    strike?: number,
    anchorProb?: number,
  ): PredictionMarket => {
    let yesPrice: number;
    if (spotLinked && strike !== undefined) {
      const years = days / 365;
      yesPrice = probAbove({ spot: prices[spotLinked], strike, dailyVol: vol, yearsToResolution: years });
    } else {
      yesPrice = anchorProb ?? 0.5;
    }
    yesPrice = Math.min(0.96, Math.max(0.04, yesPrice));
    return {
      id,
      venue: VENUES.forecast,
      question,
      category,
      yesPrice,
      prevYesPrice: yesPrice,
      volume: 40_000 + Math.abs(yesPrice - 0.5) * 900_000 + days * 3_000,
      liquidity: 25_000 + days * 1_400,
      resolutionAt: now + days * day,
      dailyVol: vol,
      spotLinked: spotLinked ?? null,
      strike,
    };
  };
  return [
    // Strikes are set relative to realistic spot levels so the implied
    // probabilities are meaningful; live prices re-anchor them on boot.
    mk("fc-sol-70", "Will SOL trade above $70 on Jan 1, 2027?", "Crypto", 26, 0.055, "SOL", 70),
    mk("fc-sol-85", "Will SOL trade above $85 by Feb 15, 2027?", "Crypto", 71, 0.05, "SOL", 85),
    mk("fc-btc-52k", "Will BTC trade above $52,000 on Jan 1, 2027?", "Crypto", 26, 0.045, "BTC", 52_000),
    mk("fc-eth-1600", "Will ETH trade above $1,600 on Jan 15, 2027?", "Crypto", 40, 0.048, "ETH", 1_600),
    mk("fc-fed", "Will the Fed cut rates at the January FOMC?", "Macro", 39, 0.06, null, undefined, 0.44),
    mk("fc-etf", "Will a spot Solana ETF be approved by March 2027?", "Regulation", 101, 0.04, null, undefined, 0.38),
    mk("fc-depeg", "Will any major stablecoin depeg below $0.98 in December?", "Stablecoin", 19, 0.07, null, undefined, 0.12),
    mk("fc-tx", "Will Solana daily transactions exceed 150M by Dec 31, 2026?", "Network", 25, 0.065, null, undefined, 0.57),
  ];
}

export function seedTraderPortfolio(prices: SeedPrices, predictionMarkets?: PredictionMarket[]): { venues: VenueAccount[]; perpPositions: PerpPosition[]; predictionPositions: PredictionPosition[]; wallet: string } {
  // Cost bases anchored to freshly-seeded market prices with small per-position
  // dispersion, so PnL starts near zero and drifts realistically.
  const predMarkets = predictionMarkets ?? seedPredictionMarkets(prices, Date.now());
  const avgCost = (marketId: string, side: "YES" | "NO", i: number): number => {
    const m = predMarkets.find((x) => x.id === marketId);
    const mark = m ? (side === "YES" ? m.yesPrice : 1 - m.yesPrice) : 0.5;
    const factor = 0.97 + 0.06 * ((i % 3) / 2); // 0.97 / 1.0 / 1.03
    return Math.min(0.99, Math.max(0.01, mark * factor));
  };
  const perpPositions: PerpPosition[] = [
    // Meridian — cross margin account
    {
      id: "pos-1",
      venue: VENUES.meridian,
      marketId: "mer-sol",
      symbol: "SOL-PERP",
      base: "SOL",
      side: "long",
      size: 420,
      entryPrice: prices.SOL * 0.985,
      leverage: 5,
      margin: (420 * prices.SOL * 0.985) / 5,
      mode: "cross",
    },
    {
      id: "pos-2",
      venue: VENUES.meridian,
      marketId: "mer-eth",
      symbol: "ETH-PERP",
      base: "ETH",
      side: "short",
      size: 14,
      entryPrice: prices.ETH * 1.015,
      leverage: 3,
      margin: (14 * prices.ETH * 1.015) / 3,
      mode: "cross",
    },
    // Pulse — isolated
    {
      id: "pos-3",
      venue: VENUES.pulse,
      marketId: "pul-btc",
      symbol: "BTC-PERP",
      base: "BTC",
      side: "short",
      size: 0.75,
      entryPrice: prices.BTC * 1.04,
      leverage: 4,
      margin: (0.75 * prices.BTC * 1.04) / 4,
      mode: "isolated",
    },
    {
      id: "pos-4",
      venue: VENUES.pulse,
      marketId: "pul-sol",
      symbol: "SOL-PERP",
      base: "SOL",
      side: "long",
      size: 150,
      entryPrice: prices.SOL * 0.992,
      leverage: 8,
      margin: (150 * prices.SOL * 0.992) / 8,
      mode: "isolated",
    },
    // Vortex — isolated
    {
      id: "pos-5",
      venue: VENUES.vortex,
      marketId: "vor-eth",
      symbol: "ETH-PERP",
      base: "ETH",
      side: "long",
      size: 21,
      entryPrice: prices.ETH * 0.982,
      leverage: 5,
      margin: (21 * prices.ETH * 0.982) / 5,
      mode: "isolated",
    },
  ];
  const predictionPositions: PredictionPosition[] = [
    { id: "prd-1", marketId: "fc-sol-70", question: "Will SOL trade above $70 on Jan 1, 2027?", side: "YES", shares: 24_000, avgPrice: avgCost("fc-sol-70", "YES", 0) },
    { id: "prd-2", marketId: "fc-fed", question: "Will the Fed cut rates at the January FOMC?", side: "NO", shares: 18_000, avgPrice: avgCost("fc-fed", "NO", 1) },
    { id: "prd-3", marketId: "fc-btc-52k", question: "Will BTC trade above $52,000 on Jan 1, 2027?", side: "NO", shares: 30_000, avgPrice: avgCost("fc-btc-52k", "NO", 2) },
  ];
  const venues: VenueAccount[] = [
    { venue: VENUES.meridian, usdc: 22_000 },
    { venue: VENUES.pulse, usdc: 2_500 },
    { venue: VENUES.vortex, usdc: 1_200 },
  ];
  return { venues, perpPositions, predictionPositions, wallet: "SIM-DEMO-TRADER (simulated portfolio)" };
}

export function seedMakerBook(prices: SeedPrices, predictionMarkets?: PredictionMarket[]): MarketMakerAccount[] {
  const predMarkets = predictionMarkets ?? seedPredictionMarkets(prices, Date.now());
  const predEntry = (marketId: string): number => predMarkets.find((x) => x.id === marketId)?.yesPrice ?? 0.5;
  return [
    { marketId: "mer-sol", symbol: "SOL-PERP", kind: "perp", base: "SOL", longSize: 640, shortSize: 485, yesShares: 0, noShares: 0, avgEntryPrice: prices.SOL * 0.998 },
    { marketId: "pul-btc", symbol: "BTC-PERP", kind: "perp", base: "BTC", longSize: 9.5, shortSize: 14.2, yesShares: 0, noShares: 0, avgEntryPrice: prices.BTC * 1.001 },
    { marketId: "mer-eth", symbol: "ETH-PERP", kind: "perp", base: "ETH", longSize: 96, shortSize: 62, yesShares: 0, noShares: 0, avgEntryPrice: prices.ETH * 0.997 },
    { marketId: "fc-sol-70", symbol: "SOL > $70 (Jan 1)", kind: "prediction", base: null, longSize: 0, shortSize: 0, yesShares: 32_000, noShares: 19_500, avgEntryPrice: predEntry("fc-sol-70") },
    { marketId: "fc-fed", symbol: "Fed cut (Jan FOMC)", kind: "prediction", base: null, longSize: 0, shortSize: 0, yesShares: 48_000, noShares: 66_000, avgEntryPrice: predEntry("fc-fed") },
    { marketId: "fc-btc-52k", symbol: "BTC > $52k (Jan 1)", kind: "prediction", base: null, longSize: 0, shortSize: 0, yesShares: 12_000, noShares: 28_500, avgEntryPrice: predEntry("fc-btc-52k") },
  ];
}

/** Protocol account book used by the cascade simulator (240 accounts). */
export function seedProtocolAccounts(prices: SeedPrices, rand: () => number): ProtocolAccount[] {
  const accounts: ProtocolAccount[] = [];
  const venues = [VENUES.meridian, VENUES.pulse, VENUES.vortex];
  const bases: (keyof SeedPrices)[] = ["SOL", "SOL", "SOL", "BTC", "BTC", "ETH"]; // weighted toward SOL
  for (let i = 0; i < 240; i++) {
    const base = bases[Math.floor(rand() * bases.length)];
    const side = rand() > 0.52 ? "long" : "short";
    // Leverage distribution: heavy in 2-6x, tail to 10x.
    const lev = Math.min(10, Math.max(1.5, 1.5 + Math.pow(rand(), 1.6) * 8.5));
    const price = prices[base];
    const sizeBase =
      base === "SOL" ? 40 + rand() * 2_200 : base === "BTC" ? 0.15 + rand() * 9 : 2 + rand() * 130;
    const entryPrice = price * (0.9 + rand() * 0.2);
    const notional = sizeBase * entryPrice;
    const im = notional / lev;
    // collateral multiplier spread produces a tail of near-liquidation accounts
    const collateral = im * (0.8 + rand() * 1.15);
    accounts.push({
      id: `acct-${i.toString().padStart(3, "0")}`,
      venue: venues[Math.floor(rand() * venues.length)],
      collateral,
      base,
      side,
      size: sizeBase,
      entryPrice,
      leverage: lev,
    });
  }
  return accounts;
}

export const INSURANCE_FUND_BALANCE = 2_400_000;
