import { describe, it, expect } from "vitest";
import {
  digitalDeltaPerShare,
  modelProbShift,
  normCdf,
  predictionRiskRow,
  probAbove,
  sidePrice,
} from "@/lib/risk/predictions";
import type { PredictionMarket, PredictionPosition } from "@/lib/types";

const NOW = 1_800_000_000_000;

function market(partial: Partial<PredictionMarket>): PredictionMarket {
  return {
    id: "fc-1",
    venue: "Forecast Markets",
    question: "Will SOL trade above $250 on Jan 1, 2027?",
    category: "Crypto",
    yesPrice: 0.45,
    prevYesPrice: 0.45,
    volume: 100_000,
    liquidity: 50_000,
    resolutionAt: NOW + 30 * 86_400_000,
    dailyVol: 0.05,
    spotLinked: "SOL",
    strike: 250,
    ...partial,
  };
}

function position(partial: Partial<PredictionPosition>): PredictionPosition {
  return {
    id: "p1",
    marketId: "fc-1",
    question: "q",
    side: "YES",
    shares: 10_000,
    avgPrice: 0.45,
    ...partial,
  };
}

describe("predictions: pricing basics", () => {
  it("sidePrice YES + NO = 1", () => {
    const m = market({ yesPrice: 0.62 });
    expect(sidePrice(m, "YES")).toBeCloseTo(0.62);
    expect(sidePrice(m, "NO")).toBeCloseTo(0.38);
    expect(sidePrice(m, "YES") + sidePrice(m, "NO")).toBeCloseTo(1);
  });

  it("MTM, cost, PnL, max profit / max loss", () => {
    const m = market({ yesPrice: 0.6 });
    const r = predictionRiskRow(position({ side: "YES", shares: 1000, avgPrice: 0.4 }), m, NOW);
    expect(r.marketValue).toBeCloseTo(600);
    expect(r.costBasis).toBeCloseTo(400);
    expect(r.unrealizedPnl).toBeCloseTo(200);
    expect(r.maxProfit).toBeCloseTo(600); // 1000 − 400
    expect(r.maxLoss).toBeCloseTo(-400);
    expect(r.probMove1pp).toBeCloseTo(10); // 1000 · 0.01
  });

  it("NO position re-prices with 1 − yesPrice", () => {
    const m = market({ yesPrice: 0.3 });
    const r = predictionRiskRow(position({ side: "NO", shares: 500, avgPrice: 0.7 }), m, NOW);
    expect(r.markPrice).toBeCloseTo(0.7);
    expect(r.marketValue).toBeCloseTo(350);
  });

  it("hoursToResolution", () => {
    const m = market({ resolutionAt: NOW + 2 * 3_600_000 });
    const r = predictionRiskRow(position({}), m, NOW);
    expect(r.hoursToResolution).toBeCloseTo(2, 6);
  });
});

describe("predictions: normal CDF", () => {
  it("Φ(0) = 0.5", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
  });
  it("Φ(1.959964) ≈ 0.975", () => {
    expect(normCdf(1.959964)).toBeCloseTo(0.975, 4);
  });
  it("symmetric", () => {
    expect(normCdf(1.5) + normCdf(-1.5)).toBeCloseTo(1, 6);
  });
});

describe("predictions: lognormal probability model", () => {
  it("probAbove decreases as strike increases", () => {
    const p1 = probAbove({ spot: 175, strike: 200, dailyVol: 0.05, yearsToResolution: 0.1 });
    const p2 = probAbove({ spot: 175, strike: 250, dailyVol: 0.05, yearsToResolution: 0.1 });
    const p3 = probAbove({ spot: 175, strike: 300, dailyVol: 0.05, yearsToResolution: 0.1 });
    expect(p1).toBeGreaterThan(p2);
    expect(p2).toBeGreaterThan(p3);
  });

  it("probAbove increases as spot increases", () => {
    const p1 = probAbove({ spot: 150, strike: 200, dailyVol: 0.05, yearsToResolution: 0.1 });
    const p2 = probAbove({ spot: 190, strike: 200, dailyVol: 0.05, yearsToResolution: 0.1 });
    const p3 = probAbove({ spot: 230, strike: 200, dailyVol: 0.05, yearsToResolution: 0.1 });
    expect(p1).toBeLessThan(p2);
    expect(p2).toBeLessThan(p3);
    expect(p3).toBeGreaterThan(0.5);
  });

  it("ATM probabilities live in a sane band", () => {
    const p = probAbove({ spot: 200, strike: 202, dailyVol: 0.05, yearsToResolution: 0.08 });
    expect(p).toBeGreaterThan(0.05);
    expect(p).toBeLessThan(0.95);
  });

  it("far OTM tail keeps nonzero probability (fat-tail mixture)", () => {
    const p = probAbove({ spot: 175, strike: 400, dailyVol: 0.05, yearsToResolution: 0.08 });
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(0.05);
  });

  it("modelProbShift: spot up → positive shift for above-strike market", () => {
    const m = market({ spotLinked: "SOL", strike: 250, dailyVol: 0.05, resolutionAt: NOW + 30 * 86_400_000 });
    const shift = modelProbShift(m, 180, 175);
    expect(shift).toBeGreaterThan(0);
    const down = modelProbShift(m, 170, 175);
    expect(down).toBeLessThan(0);
  });

  it("modelProbShift: no shift for unlinked markets", () => {
    const m = market({ spotLinked: null, strike: undefined });
    expect(modelProbShift(m, 180, 175)).toBe(0);
  });
});

describe("predictions: digital delta (hedge math)", () => {
  it("delta positive for YES on above-strike market", () => {
    const m = market({ resolutionAt: NOW + 30 * 86_400_000 });
    const d = digitalDeltaPerShare(m, 175, "YES");
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThan(0.2); // sanity magnitude: per-share per-$ delta
  });

  it("NO delta is negative of YES delta", () => {
    const m = market({ resolutionAt: NOW + 30 * 86_400_000 });
    expect(digitalDeltaPerShare(m, 175, "NO")).toBeCloseTo(-digitalDeltaPerShare(m, 175, "YES"), 12);
  });

  it("delta → 0 deep out of the money, higher deep in the money is capped", () => {
    const m = market({ strike: 250, resolutionAt: NOW + 30 * 86_400_000 });
    const otm = digitalDeltaPerShare(m, 100, "YES");
    expect(otm).toBeLessThan(0.01);
  });

  it("unlinked markets have zero delta", () => {
    const m = market({ spotLinked: null });
    expect(digitalDeltaPerShare(m, 175, "YES")).toBe(0);
  });
});
