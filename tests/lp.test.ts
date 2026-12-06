import { describe, it, expect } from "vitest";
import { concentrationPct, hedgeSuggestions, inventoryRows, markoutForFill } from "@/lib/risk/lp";
import { seedMakerBook, seedPerpMarkets, seedPredictionMarkets, type SeedPrices } from "@/lib/engine/fixtures";
import type { LPFill, MarketMakerAccount } from "@/lib/types";

const NOW = 1_800_000_000_000;
const PRICES: SeedPrices = { SOL: 175, BTC: 92_000, ETH: 3_250 };

describe("lp: fill markouts", () => {
  it("long inventory marked against = negative markout", () => {
    const f: LPFill = { id: "f1", marketId: "m", symbol: "SOL-PERP", kind: "perp", side: "long", qty: 10, fillPrice: 100, priceNow: 98, time: NOW };
    expect(markoutForFill(f)).toBeCloseTo(-20);
  });
  it("short inventory with price falling = positive markout", () => {
    const f: LPFill = { id: "f2", marketId: "m", symbol: "SOL-PERP", kind: "perp", side: "short", qty: 10, fillPrice: 100, priceNow: 98, time: NOW };
    expect(markoutForFill(f)).toBeCloseTo(20);
  });
  it("YES inventory with prob rising = positive markout", () => {
    const f: LPFill = { id: "f3", marketId: "m", symbol: "YES", kind: "prediction", side: "YES", qty: 1000, fillPrice: 0.4, priceNow: 0.5, time: NOW };
    expect(markoutForFill(f)).toBeCloseTo(100);
  });
});

describe("lp: inventory rows", () => {
  const perpMarkets = seedPerpMarkets(PRICES, NOW);
  const predictions = seedPredictionMarkets(PRICES, NOW);
  const mm = seedMakerBook(PRICES);
  const rows = inventoryRows(mm, perpMarkets, predictions, { ...PRICES }, { ...PRICES }, []);

  it("produces one row per maker account", () => {
    expect(rows).toHaveLength(mm.length);
  });

  it("perp netDelta = long − short; skew in [−1, 1]", () => {
    const sol = rows.find((r) => r.marketId === "mer-sol")!;
    expect(sol.netDelta).toBeCloseTo(640 - 485, 8);
    expect(sol.skew).toBeGreaterThan(0);
    expect(sol.exposureUsd).toBeCloseTo(155 * 175, 8);
  });

  it("spot-linked prediction rows carry finite digital delta", () => {
    const pred = rows.filter((r) => r.kind === "prediction" && r.base !== null);
    for (const r of pred) {
      expect(Number.isFinite(r.netDelta)).toBe(true);
    }
  });

  it("totals are consistent", () => {
    for (const r of rows) {
      expect(r.grossInventory).toBeGreaterThanOrEqual(0);
      expect(r.fillCount).toBe(0); // no fills passed
    }
  });
});

describe("lp: hedge suggestions neutralize delta", () => {
  const perpMarkets = seedPerpMarkets(PRICES, NOW);
  const accounts: MarketMakerAccount[] = [
    { marketId: "mer-sol", symbol: "SOL-PERP", kind: "perp", base: "SOL", longSize: 100, shortSize: 30, yesShares: 0, noShares: 0, avgEntryPrice: 175 },
  ];
  const rows = inventoryRows(accounts, perpMarkets, [], { ...PRICES }, { ...PRICES }, []);
  const hedges = hedgeSuggestions(rows, perpMarkets, { ...PRICES });

  it("suggests selling exactly the net long delta", () => {
    expect(hedges).toHaveLength(1);
    expect(hedges[0].action).toBe("sell");
    expect(hedges[0].sizeBase).toBeCloseTo(70, 8);
    expect(hedges[0].estNotionalUsd).toBeCloseTo(70 * 175, 8);
  });

  it("mixed-book aggregation sums per base", () => {
    const mixed: MarketMakerAccount[] = [
      { marketId: "mer-sol", symbol: "SOL-PERP", kind: "perp", base: "SOL", longSize: 100, shortSize: 30, yesShares: 0, noShares: 0, avgEntryPrice: 175 },
      { marketId: "pul-sol", symbol: "SOL-PERP", kind: "perp", base: "SOL", longSize: 20, shortSize: 90, yesShares: 0, noShares: 0, avgEntryPrice: 175 },
    ];
    const r2 = inventoryRows(mixed, perpMarkets, [], { ...PRICES }, { ...PRICES }, []);
    const h2 = hedgeSuggestions(r2, perpMarkets, { ...PRICES });
    // net = +70 + (−70) = 0 → no hedge needed
    expect(h2.filter((h) => h.base === "SOL")).toHaveLength(0);
  });

  it("tiny deltas below 1 unit are ignored", () => {
    const tiny: MarketMakerAccount[] = [
      { marketId: "mer-sol", symbol: "SOL-PERP", kind: "perp", base: "SOL", longSize: 1.0005, shortSize: 1, yesShares: 0, noShares: 0, avgEntryPrice: 175 },
    ];
    const r3 = inventoryRows(tiny, perpMarkets, [], { ...PRICES }, { ...PRICES }, []);
    expect(hedgeSuggestions(r3, perpMarkets, { ...PRICES })).toHaveLength(0);
  });
});

describe("lp: concentration", () => {
  it("single market = 100%", () => {
    const rows = [
      { marketId: "a", symbol: "a", kind: "perp" as const, base: "SOL", netDelta: 10, grossInventory: 10, skew: 1, exposureUsd: 1000, markoutUsd: 0, fillCount: 0 },
    ];
    expect(concentrationPct(rows)).toBeCloseTo(100);
  });
  it("two equal markets = 50%", () => {
    const rows = [
      { marketId: "a", symbol: "a", kind: "perp" as const, base: "SOL", netDelta: 10, grossInventory: 10, skew: 1, exposureUsd: 1000, markoutUsd: 0, fillCount: 0 },
      { marketId: "b", symbol: "b", kind: "perp" as const, base: "BTC", netDelta: -10, grossInventory: 10, skew: -1, exposureUsd: 1000, markoutUsd: 0, fillCount: 0 },
    ];
    expect(concentrationPct(rows)).toBeCloseTo(50);
  });
  it("empty book = 0", () => {
    expect(concentrationPct([])).toBe(0);
  });
});
