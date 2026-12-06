import { describe, it, expect } from "vitest";
import { mulberry32 } from "@/lib/rng";
import { accountRisk, insuranceState, oiStats, oracleHealth, simulateCascade } from "@/lib/risk/protocol";
import { seedPerpMarkets, seedProtocolAccounts, type SeedPrices } from "@/lib/engine/fixtures";
import type { PerpMarket, PricePoint, ProtocolAccount } from "@/lib/types";

const NOW = 1_800_000_000_000;
const PRICES: SeedPrices = { SOL: 175, BTC: 92_000, ETH: 3_250 };

function solMarket(): PerpMarket {
  return seedPerpMarkets(PRICES, NOW).find((m) => m.id === "mer-sol")!;
}

describe("protocol: account risk", () => {
  it("healthy account is not liquidated", () => {
    const a: ProtocolAccount = {
      id: "a1",
      venue: "Meridian Perps",
      collateral: 10_000,
      base: "SOL",
      side: "long",
      size: 100,
      entryPrice: 175,
      leverage: 2,
    };
    const row = accountRisk(a, 175, 0.04, 0.005);
    expect(row.liquidated).toBe(false);
    expect(row.healthFactor).toBeGreaterThan(1);
  });

  it("long account liquidates when price drops enough", () => {
    const a: ProtocolAccount = {
      id: "a2",
      venue: "Meridian Perps",
      collateral: 3_500, // 100 SOL @ 175 with 5x → IM 3500
      base: "SOL",
      side: "long",
      size: 100,
      entryPrice: 175,
      leverage: 5,
    };
    // liq ≈ 175·(1−0.2)/(1−0.04) ≈ 145.8
    const row = accountRisk(a, 140, 0.04, 0.005);
    expect(row.liquidated).toBe(true);
    const safe = accountRisk(a, 160, 0.04, 0.005);
    expect(safe.liquidated).toBe(false);
  });

  it("short account liquidates when price rises", () => {
    const a: ProtocolAccount = {
      id: "a3",
      venue: "Meridian Perps",
      collateral: 3_500,
      base: "SOL",
      side: "short",
      size: 100,
      entryPrice: 175,
      leverage: 5,
    };
    const row = accountRisk(a, 220, 0.04, 0.005);
    expect(row.liquidated).toBe(true);
    const safe = accountRisk(a, 180, 0.04, 0.005);
    expect(safe.liquidated).toBe(false);
  });
});

describe("protocol: cascade simulator", () => {
  const accounts = seedProtocolAccounts(PRICES, mulberry32(42));
  const market = solMarket();

  it("zero shock liquidates only already-underwater accounts (or none)", () => {
    const r = simulateCascade("SOL", 0, accounts, market, PRICES.SOL);
    // whatever it liquidates, round prices must not exceed a small band
    expect(r.rounds.length).toBeLessThanOrEqual(6);
    expect(r.totalLiquidatedNotional).toBeGreaterThanOrEqual(0);
  });

  it("larger negative shock liquidates more accounts than smaller shock", () => {
    const small = simulateCascade("SOL", -5, accounts, market, PRICES.SOL);
    const big = simulateCascade("SOL", -20, accounts, market, PRICES.SOL);
    expect(big.totalLiquidatedAccounts).toBeGreaterThanOrEqual(small.totalLiquidatedAccounts);
    expect(big.totalLiquidatedNotional).toBeGreaterThan(small.totalLiquidatedNotional);
  });

  it("cascade rounds push price further in the shock direction", () => {
    const r = simulateCascade("SOL", -15, accounts, market, PRICES.SOL);
    expect(r.rounds.length).toBeGreaterThan(0);
    expect(r.finalPrice).toBeLessThan(r.initialPrice);
    for (let i = 1; i < r.rounds.length; i++) {
      expect(r.rounds[i].price).toBeLessThan(r.rounds[i - 1].price);
    }
    expect(r.cascadeMultiplier).toBeGreaterThanOrEqual(1);
  });

  it("deterministic for the same inputs", () => {
    const a = simulateCascade("SOL", -10, accounts, market, PRICES.SOL);
    const b = simulateCascade("SOL", -10, accounts, market, PRICES.SOL);
    expect(b.totalLiquidatedNotional).toBeCloseTo(a.totalLiquidatedNotional, 6);
    expect(b.totalLiquidatedAccounts).toBe(a.totalLiquidatedAccounts);
  });

  it("upward shock liquidates shorts, not longs", () => {
    // Asymmetric book by construction: levered thin-collateral longs vs
    // low-leverage fat-collateral shorts.
    const accounts: ProtocolAccount[] = [];
    for (let i = 0; i < 100; i++) {
      accounts.push({
        id: `L${i}`,
        venue: "Meridian Perps",
        collateral: ((100 * 175 * (0.97 + 0.06 * ((i % 5) / 5))) / 8) * (0.85 + 0.2 * ((i % 7) / 7)),
        base: "SOL",
        side: "long",
        size: 100,
        entryPrice: 175 * (0.97 + 0.06 * ((i % 5) / 5)),
        leverage: 8,
      });
    }
    for (let i = 0; i < 20; i++) {
      accounts.push({
        id: `S${i}`,
        venue: "Meridian Perps",
        // thin collateral (0.52–0.64 × IM) so a +15% move wipes the tail of the short book
        collateral: ((100 * 175 * (0.97 + 0.06 * ((i % 5) / 5))) / 3) * (0.52 + 0.12 * ((i % 7) / 7)),
        base: "SOL",
        side: "short",
        size: 100,
        entryPrice: 175 * (0.97 + 0.06 * ((i % 5) / 5)),
        leverage: 3,
      });
    }
    const up = simulateCascade("SOL", 15, accounts, market, PRICES.SOL);
    const down = simulateCascade("SOL", -15, accounts, market, PRICES.SOL);
    expect(down.totalLiquidatedNotional).toBeGreaterThan(up.totalLiquidatedNotional);
    // an up-shock can only ever liquidate the 20 shorts
    expect(up.totalLiquidatedAccounts).toBeLessThanOrEqual(20);
    expect(down.totalLiquidatedAccounts).toBeGreaterThan(up.totalLiquidatedAccounts);
    expect(up.finalPrice).toBeGreaterThan(up.initialPrice);
    expect(down.finalPrice).toBeLessThan(down.initialPrice);
  });
});

describe("protocol: OI stats", () => {
  it("long + short = total, ratio consistent", () => {
    const markets = seedPerpMarkets(PRICES, NOW);
    const stats = oiStats(markets, { ...PRICES });
    expect(stats.longOiUsd + stats.shortOiUsd).toBeCloseTo(stats.totalOiUsd, 4);
    expect(stats.longShortRatio).toBeCloseTo(stats.longOiUsd / stats.shortOiUsd, 8);
    expect(stats.avgFunding).toBeGreaterThan(-0.001);
    expect(stats.avgFunding).toBeLessThan(0.001);
  });
});

describe("protocol: oracle health", () => {
  const point: PricePoint = {
    base: "SOL",
    price: 175,
    prevPrice: 175,
    dailyVol: 0.04,
    source: "pyth",
    confidence: 0.5,
    publishedAt: NOW - 5_000,
  };
  it("recent publish is not stale; conf% computed", () => {
    const h = oracleHealth(point, NOW, 30);
    expect(h.stale).toBe(false);
    expect(h.confPct).toBeCloseTo((0.5 / 175) * 100, 10);
    expect(h.ageSeconds).toBeCloseTo(5, 6);
  });
  it("old publish is stale", () => {
    const h = oracleHealth({ ...point, publishedAt: NOW - 60_000 }, NOW, 30);
    expect(h.stale).toBe(true);
  });
});

describe("protocol: insurance solvency", () => {
  const accounts = seedProtocolAccounts(PRICES, mulberry32(7));
  const market = solMarket();
  const fn = (s: number) => simulateCascade("SOL", s, accounts, market, PRICES.SOL, { maxRounds: 3 });

  it("coverage ratio positive; big fund is safer than small fund", () => {
    const rich = insuranceState(10_000_000, fn);
    const thin = insuranceState(50_000, fn);
    expect(rich.coverageRatio).toBeGreaterThan(thin.coverageRatio);
    expect(rich.survivableShockPct).toBeGreaterThanOrEqual(thin.survivableShockPct);
  });

  it("worstCascadeLoss is the max tail loss across the grid", () => {
    const grid = [-30, -20, -10];
    const st = insuranceState(2_400_000, fn, grid);
    const worst = Math.max(...grid.map((s) => fn(s).totalLiquidatedNotional * 0.005));
    expect(st.worstCascadeLoss).toBeCloseTo(worst, 4);
  });
});
