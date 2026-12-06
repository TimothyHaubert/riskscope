import { describe, it, expect } from "vitest";
import { snapshot, getEngine, priceMap } from "@/lib/engine/market-engine";
import { traderPayload, lpPayload, protocolPayload, marketsPayload, alertsPayload, stressGridPayload } from "@/lib/risk-service";
import { PYTH_FEED_IDS } from "@/lib/engine/pyth";
import { isValidSolanaAddress } from "@/lib/engine/solana";

describe("engine: world state", () => {
  const state = snapshot(Date.now());

  it("singleton returns the same world", () => {
    expect(getEngine()).toBe(state);
  });

  it("has 9 perp markets, 8 prediction markets, 240 protocol accounts", () => {
    expect(state.markets).toHaveLength(9);
    expect(state.predictions).toHaveLength(8);
    expect(state.protocolAccounts).toHaveLength(240);
  });

  it("prices are positive and internally consistent", () => {
    const prices = priceMap(state);
    for (const base of ["SOL", "BTC", "ETH"]) {
      expect(prices[base]).toBeGreaterThan(0);
    }
    expect(state.stablePrice).toBeGreaterThan(0.9);
    expect(state.stablePrice).toBeLessThanOrEqual(1.003);
  });

  it("prediction prices are valid probabilities", () => {
    for (const m of state.predictions) {
      expect(m.yesPrice).toBeGreaterThan(0.005);
      expect(m.yesPrice).toBeLessThan(0.995);
    }
  });

  it("spot-linked probabilities are plausible given spot", () => {
    // SOL near 56 with strike 70 in ~26 days should have a moderate-low implied probability
    const sol70 = state.predictions.find((m) => m.id === "fc-sol-70")!;
    expect(sol70.yesPrice).toBeLessThan(0.5);
    // BTC near 43.8k with a 52k strike → below even odds
    const btc52k = state.predictions.find((m) => m.id === "fc-btc-52k")!;
    expect(btc52k.yesPrice).toBeLessThan(0.5);
  });

  it("advancing time moves prices within a sane band and grows history", () => {
    const before = priceMap(state);
    const lenBefore = state.priceHistory.SOL.length;
    const tickBefore = state.tick;
    const later = snapshot(Date.now() + 4_000);
    const after = priceMap(later);
    for (const base of ["SOL", "BTC", "ETH"]) {
      expect(after[base] / before[base]).toBeGreaterThan(0.98);
      expect(after[base] / before[base]).toBeLessThan(1.02);
    }
    expect(later.priceHistory.SOL.length).toBeGreaterThan(lenBefore);
    expect(later.tick).toBeGreaterThan(tickBefore);
  });

  it("venues, trader portfolio and maker book are seeded", () => {
    expect(state.trader.perpPositions).toHaveLength(5);
    expect(state.trader.predictionPositions).toHaveLength(3);
    expect(state.trader.venues).toHaveLength(3);
    expect(state.mmAccounts).toHaveLength(6);
    expect(state.fills.length).toBeGreaterThan(10);
    expect(state.insuranceBalance).toBeGreaterThan(0);
  });
});

describe("risk-service payloads (smoke over live engine)", () => {
  const now = Date.now();
  const state = snapshot(now);

  it("trader payload is fully populated with sane metrics", () => {
    const p = traderPayload(state, now);
    expect(p.equity).toBeGreaterThan(0);
    expect(p.perpRows).toHaveLength(5);
    expect(p.predictionRows).toHaveLength(3);
    expect(Number.isFinite(p.healthFactor)).toBe(true);
    expect(p.stressGrid.length).toBe(3 * 10);
    for (const r of p.perpRows) {
      expect(Number.isFinite(r.liqDistancePct)).toBe(true);
      expect(r.liqDistancePct).toBeGreaterThan(0);
    }
    expect(Number.isFinite(p.var95)).toBe(true);
    expect(p.var95).toBeGreaterThan(0);
  });

  it("lp payload has inventory, hedges and fills", () => {
    const p = lpPayload(state, now);
    expect(p.inventory).toHaveLength(6);
    expect(p.recentFills.length).toBeGreaterThan(0);
    expect(Number.isFinite(p.totals.grossUsd)).toBe(true);
    for (const h of p.hedges) {
      expect(["buy", "sell"]).toContain(h.action);
      expect(h.sizeBase).toBeGreaterThan(0);
    }
  });

  it("protocol payload has OI, cascade, oracle and at-risk accounts", () => {
    const p = protocolPayload(state, now, -10);
    expect(p.oi.totalOiUsd).toBeGreaterThan(0);
    expect(p.cascade.base).toBe("SOL");
    expect(p.cascade.rounds.length).toBeLessThanOrEqual(6);
    expect(p.topAtRisk.length).toBeGreaterThan(0);
    expect(p.topAtRisk[0].healthFactor).toBeLessThanOrEqual(p.topAtRisk[p.topAtRisk.length - 1].healthFactor);
    expect(p.oracle).toHaveLength(3);
    expect(p.cascadeGrid).toHaveLength(7);
  });

  it("markets payload lists every market with a price", () => {
    const p = marketsPayload(state, now, {
      pyth: state.priceFeed.pyth,
      jupiter: state.priceFeed.jupiter,
      priceSource: state.priceFeed.source,
      solanaRpc: { status: "live", endpoint: "test" },
      engineTick: state.tick,
      generatedAt: now,
    });
    expect(p.perp).toHaveLength(9);
    expect(p.prediction).toHaveLength(8);
    for (const m of p.perp) expect(m.price).toBeGreaterThan(0);
  });

  it("alerts payload is an array of well-formed alerts", () => {
    const alerts = alertsPayload(state, now);
    for (const a of alerts) {
      expect(["trader", "lp", "protocol"]).toContain(a.scope);
      expect(["info", "warn", "critical"]).toContain(a.severity);
      expect(a.title.length).toBeGreaterThan(0);
    }
  });

  it("stress grid covers all bases and shocks", () => {
    const { grid, shocks } = stressGridPayload(state, now);
    expect(grid).toHaveLength(3 * shocks.length);
    for (const cell of grid) expect(Number.isFinite(cell.portfolioPnl)).toBe(true);
  });
});

describe("data sources", () => {
  it("Pyth feed IDs are canonical 64-hex strings", () => {
    for (const id of Object.values(PYTH_FEED_IDS)) {
      expect(id).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("Solana address validation accepts a known-good address and rejects garbage", () => {
    expect(isValidSolanaAddress("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4")).toBe(true);
    expect(isValidSolanaAddress("not-an-address")).toBe(false);
    expect(isValidSolanaAddress("")).toBe(false);
  });
});
