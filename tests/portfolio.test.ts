import { describe, it, expect } from "vitest";
import { buildPortfolioSnapshot, correlation, STRESS_SHOCKS, stressPnl, varForAlpha } from "@/lib/risk/portfolio";
import { seedPerpMarkets, seedPredictionMarkets, seedTraderPortfolio } from "@/lib/engine/fixtures";
import type { PerpPosition, PredictionPosition } from "@/lib/types";

const NOW = 1_800_000_000_000;
const PRICES = { SOL: 175, BTC: 92_000, ETH: 3_250 };
const VOLS = { SOL: 0.042, BTC: 0.031, ETH: 0.045 };

function fullFixture() {
  const perpMarkets = seedPerpMarkets(PRICES, NOW);
  const predictions = seedPredictionMarkets(PRICES, NOW);
  const portfolio = seedTraderPortfolio(PRICES);
  return { perpMarkets, predictions, portfolio };
}

describe("portfolio: correlation matrix", () => {
  it("self-correlation is 1", () => {
    expect(correlation("SOL", "SOL")).toBe(1);
  });
  it("known pairs are symmetric", () => {
    expect(correlation("SOL", "BTC")).toBe(correlation("BTC", "SOL"));
    expect(correlation("SOL", "BTC")).toBeGreaterThan(0.5);
  });
  it("unknown pairs get a conservative default", () => {
    expect(correlation("DOGE", "SOL")).toBe(0.3);
  });
});

describe("portfolio: parametric VaR", () => {
  it("VaR grows with exposure and with alpha", () => {
    const { varValue: v95 } = varForAlpha({ SOL: 10_000 }, { SOL: 0.04 }, 10_000, 1.645);
    const { varValue: v99 } = varForAlpha({ SOL: 10_000 }, { SOL: 0.04 }, 10_000, 2.326);
    const { varValue: v95big } = varForAlpha({ SOL: 20_000 }, { SOL: 0.04 }, 20_000, 1.645);
    expect(v95).toBeGreaterThan(0);
    expect(v99).toBeGreaterThan(v95);
    expect(v95big).toBeGreaterThan(v95);
  });

  it("single-asset VaR = z · σ · exposure", () => {
    const { varValue } = varForAlpha({ SOL: 10_000 }, { SOL: 0.04 }, 10_000, 1.645);
    expect(varValue).toBeCloseTo(1.645 * 0.04 * 10_000, 6);
  });

  it("diversification: two positively-correlated-but-not-identical positions have VaR below the sum of singles", () => {
    const solo = varForAlpha({ SOL: 10_000 }, { SOL: 0.04 }, 20_000, 1.645).varValue;
    const combo = varForAlpha({ SOL: 10_000, BTC: 10_000 }, { SOL: 0.04, BTC: 0.031 }, 20_000, 1.645).varValue;
    expect(combo).toBeLessThan(2 * solo);
    expect(combo).toBeGreaterThan(solo);
  });
});

describe("portfolio: stress engine", () => {
  it("down shock hurts a long-heavy book more than an up shock", () => {
    const { perpMarkets, predictions, portfolio } = fullFixture();
    const mmr = Object.fromEntries(perpMarkets.map((m) => [m.id, m.maintenanceMarginRatio]));
    const ctx = {
      perpMarkets,
      predictionMarkets: predictions,
      prices: { ...PRICES },
      mmrByMarket: mmr,
      riskEquity: 15_000,
      equity: 20_000,
    };
    const down = stressPnl("SOL", -20, portfolio.perpPositions, portfolio.predictionPositions, ctx);
    const up = stressPnl("SOL", 20, portfolio.perpPositions, portfolio.predictionPositions, ctx);
    expect(down.portfolioPnl).toBeLessThan(up.portfolioPnl);
  });

  it("shock is monotonic in severity for a long book", () => {
    const { perpMarkets, predictions, portfolio } = fullFixture();
    const mmr = Object.fromEntries(perpMarkets.map((m) => [m.id, m.maintenanceMarginRatio]));
    const ctx = {
      perpMarkets,
      predictionMarkets: predictions,
      prices: { ...PRICES },
      mmrByMarket: mmr,
      riskEquity: 15_000,
      equity: 20_000,
    };
    // Ordered from most severe down-shock to mildest: a long-heavy book must
    // lose progressively less as the shock shrinks.
    const pnl = STRESS_SHOCKS.filter((s) => s < 0).map((s) => stressPnl("SOL", s, portfolio.perpPositions, portfolio.predictionPositions, ctx).portfolioPnl);
    for (let i = 1; i < pnl.length; i++) expect(pnl[i]).toBeGreaterThan(pnl[i - 1]);
  });

  it("spot-linked prediction position re-prices in the shock direction", () => {
    const { perpMarkets, predictions, portfolio } = fullFixture();
    const yesPos = portfolio.predictionPositions.find((p) => p.side === "YES")!;
    const mmr = Object.fromEntries(perpMarkets.map((m) => [m.id, m.maintenanceMarginRatio]));
    const ctx = {
      perpMarkets,
      predictionMarkets: predictions,
      prices: { ...PRICES },
      mmrByMarket: mmr,
      riskEquity: 0,
      equity: 10_000,
    };
    const down = stressPnl("SOL", -10, [], [yesPos], ctx);
    const up = stressPnl("SOL", 10, [], [yesPos], ctx);
    expect(up.portfolioPnl).toBeGreaterThan(down.portfolioPnl);
  });
});

describe("portfolio: full snapshot", () => {
  const { perpMarkets, predictions, portfolio } = fullFixture();
  const snap = buildPortfolioSnapshot(portfolio, perpMarkets, predictions, { ...PRICES }, { ...VOLS }, NOW);

  it("equity = Σ venue equity + prediction MTM; riskEquity backs positions", () => {
    const predMtm = snap.predictionRows.reduce((a, r) => a + r.marketValue, 0);
    const venueEquity = snap.venues.reduce((a, v) => a + v.equity, 0);
    expect(snap.equity).toBeCloseTo(venueEquity + predMtm, 6);
    const venueRiskEquity = snap.venues.reduce((a, v) => a + v.riskEquity, 0);
    expect(snap.riskEquity).toBeCloseTo(venueRiskEquity, 6);
    expect(snap.unrealizedPnl).toBeCloseTo(
      snap.perpRows.reduce((a, r) => a + r.unrealizedPnl, 0) + snap.predictionRows.reduce((a, r) => a + r.unrealizedPnl, 0),
      6,
    );
  });

  it("venues cover every venue with positions", () => {
    const venuesWithPositions = new Set(portfolio.perpPositions.map((p) => p.venue));
    expect(new Set(snap.venues.map((v) => v.venue))).toEqual(venuesWithPositions);
    for (const v of snap.venues) {
      // venue margining mode must match the positions held there
      const modes = new Set(portfolio.perpPositions.filter((p) => p.venue === v.venue).map((p) => p.mode));
      expect(modes.has(v.margining)).toBe(true);
    }
  });

  it("health factor equals riskEquity / maintenance requirement", () => {
    expect(snap.healthFactor).toBeCloseTo(snap.riskEquity / snap.maintenanceRequirement, 8);
  });

  it("all perp rows carry finite liq distances", () => {
    for (const r of snap.perpRows) {
      expect(r.liqDistancePct).toBeGreaterThan(0);
      expect(Number.isFinite(r.liqDistancePct)).toBe(true);
    }
  });

  it("worst stress is the minimum across the grid", () => {
    expect(snap.worstStress).not.toBeNull();
    let min = Number.POSITIVE_INFINITY;
    for (const base of Object.keys(PRICES)) {
      for (const s of STRESS_SHOCKS) {
        const c = stressPnl(
          base,
          s,
          portfolio.perpPositions,
          portfolio.predictionPositions,
          {
            perpMarkets,
            predictionMarkets: predictions,
            prices: { ...PRICES },
            mmrByMarket: Object.fromEntries(perpMarkets.map((m) => [m.id, m.maintenanceMarginRatio])),
            riskEquity: snap.riskEquity,
            equity: snap.equity,
          },
        );
        min = Math.min(min, c.portfolioPnl);
      }
    }
    // recomputation must agree with the snapshot; allow float-summation-order
    // noise (observed ~2.6e-6 on a ~26k notional) rather than bitwise equality
    expect(snap.worstStress!.portfolioPnl).toBeCloseTo(min, 4);
  });

  it("VaR is finite, positive and var99 > var95", () => {
    expect(snap.var95).toBeGreaterThan(0);
    expect(snap.var99).toBeGreaterThan(snap.var95);
    expect(Number.isFinite(snap.portfolioVolDaily)).toBe(true);
  });

  it("fundingDaily aggregates signed per-row funding", () => {
    const sum = snap.perpRows.reduce((a, r) => a + r.fundingDaily, 0);
    expect(snap.fundingDaily).toBeCloseTo(sum, 8);
  });
});

describe("portfolio: degenerate inputs", () => {
  it("empty portfolio has no positions and zero exposure", () => {
    const { perpMarkets, predictions } = fullFixture();
    const snap = buildPortfolioSnapshot(
      { venues: [], perpPositions: [], predictionPositions: [] },
      perpMarkets,
      predictions,
      { ...PRICES },
      { ...VOLS },
      NOW,
    );
    expect(snap.equity).toBe(0);
    expect(snap.grossExposure).toBe(0);
    expect(snap.perpRows).toHaveLength(0);
    expect(snap.healthFactor).toBe(Number.POSITIVE_INFINITY);
  });

  it("positions referencing missing markets are skipped, not crashed", () => {
    const { perpMarkets, predictions } = fullFixture();
    const ghost: PerpPosition = {
      id: "ghost",
      venue: "V",
      marketId: "nope",
      symbol: "GHOST-PERP",
      base: "GHOST",
      side: "long",
      size: 1,
      entryPrice: 1,
      leverage: 2,
      margin: 1,
      mode: "isolated",
    };
    const ghostPred: PredictionPosition = { id: "gp", marketId: "gone", question: "?", side: "YES", shares: 5, avgPrice: 0.5 };
    const snap = buildPortfolioSnapshot(
      { venues: [], perpPositions: [ghost], predictionPositions: [ghostPred] },
      perpMarkets,
      predictions,
      { ...PRICES },
      { ...VOLS },
      NOW,
    );
    // Ghost position marks at its own entry (no price available) → zero PnL; no collateral → equity 0.
    expect(snap.equity).toBeCloseTo(0, 6);
    expect(snap.perpRows).toHaveLength(1);
    expect(snap.predictionRows).toHaveLength(0);
  });
});
