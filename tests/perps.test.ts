import { describe, it, expect } from "vitest";
import {
  liquidationPrice,
  liquidationPriceNumeric,
  marginState,
  positionRiskRow,
  unrealizedPnl,
  venueRisk,
  fundingBurn,
  initialMargin,
} from "@/lib/risk/perps";
import type { PerpPosition } from "@/lib/types";

const approx = (a: number, b: number, rel = 1e-6) => Math.abs(a / b - 1) < rel;

function pos(partial: Partial<PerpPosition>): PerpPosition {
  return {
    id: "t1",
    venue: "Meridian Perps",
    marketId: "mer-sol",
    symbol: "SOL-PERP",
    base: "SOL",
    side: "long",
    size: 100,
    entryPrice: 100,
    leverage: 5,
    margin: 2000,
    mode: "isolated",
    ...partial,
  };
}

describe("perps: liquidation price closed form vs numeric solver", () => {
  const cases = [
    { side: "long" as const, entry: 100, lev: 5, mmr: 0.05 },
    { side: "short" as const, entry: 100, lev: 5, mmr: 0.05 },
    { side: "long" as const, entry: 175, lev: 10, mmr: 0.04 },
    { side: "short" as const, entry: 92000, lev: 4, mmr: 0.04 },
    { side: "long" as const, entry: 3250, lev: 3, mmr: 0.045 },
    { side: "short" as const, entry: 175, lev: 8, mmr: 0.06 },
    { side: "long" as const, entry: 50, lev: 1.5, mmr: 0.05 },
  ];
  for (const c of cases) {
    it(`${c.side} entry=${c.entry} L=${c.lev} m=${c.mmr}`, () => {
      const closed = liquidationPrice(c.side, 100, c.entry, c.lev, c.mmr);
      const numeric = liquidationPriceNumeric(c.side, 100, c.entry, c.lev, c.mmr);
      expect(approx(closed, numeric, 1e-4)).toBe(true);
    });
  }

  it("long liq price moves closer to mark as leverage rises", () => {
    expect(liquidationPrice("long", 100, 100, 10, 0.05)).toBeGreaterThan(liquidationPrice("long", 100, 100, 2, 0.05));
  });

  it("short liq price moves closer to mark as leverage rises", () => {
    expect(liquidationPrice("short", 100, 100, 10, 0.05)).toBeLessThan(liquidationPrice("short", 100, 100, 2, 0.05));
  });

  it("1x long never liquidates above zero (liq = 0 at L=1)", () => {
    const p = liquidationPrice("long", 100, 100, 1, 0.05);
    expect(p).toBeCloseTo(0, 6);
  });
});

describe("perps: margin state", () => {
  it("flat position has uPnL 0 and healthFactor = 1/mmr", () => {
    const p = pos({ side: "long", size: 100, entryPrice: 100, leverage: 5, margin: initialMargin(100, 100, 5) });
    const s = marginState(p, 100, 0.05);
    expect(s.unrealizedPnl).toBeCloseTo(0, 8);
    // equity = 2000, maint = 0.05*100*100 = 500 → HF = 4
    expect(s.healthFactor).toBeCloseTo(4, 8);
  });

  it("health factor crosses 1.0 exactly at the closed-form liq price", () => {
    const p = pos({ side: "long", size: 100, entryPrice: 100, leverage: 5, margin: initialMargin(100, 100, 5) });
    const liq = liquidationPrice("long", 100, 100, 5, 0.05);
    const s = marginState(p, liq, 0.05);
    expect(s.healthFactor).toBeCloseTo(1, 6);
  });

  it("long uPnL positive above entry; short below", () => {
    expect(unrealizedPnl("long", 10, 100, 110)).toBeCloseTo(100);
    expect(unrealizedPnl("short", 10, 100, 90)).toBeCloseTo(100);
    expect(unrealizedPnl("long", 10, 100, 90)).toBeCloseTo(-100);
  });

  it("positionRiskRow funding signs: long pays positive funding", () => {
    const long = positionRiskRow(pos({ side: "long" }), 100, 0.05, 0.0002);
    const short = positionRiskRow(pos({ side: "short" }), 100, 0.05, 0.0002);
    expect(long.fundingDaily).toBeLessThan(0);
    expect(short.fundingDaily).toBeGreaterThan(0);
    // notional 10000 * 0.0002 * 3 = 6 USDC/day
    expect(Math.abs(long.fundingDaily)).toBeCloseTo(6, 8);
    expect(fundingBurn([long, short])).toBeCloseTo(0, 8);
  });

  it("liq distance is positive when safe and shrinks as leverage rises", () => {
    const safe = positionRiskRow(pos({ side: "long", entryPrice: 100, leverage: 5 }), 100, 0.05, 0);
    const near = positionRiskRow(pos({ side: "long", entryPrice: 100, leverage: 10 }), 100, 0.05, 0);
    expect(safe.liqDistancePct).toBeGreaterThan(near.liqDistancePct);
    expect(near.liqDistancePct).toBeGreaterThan(0);
  });
});

describe("perps: cross-account venue risk", () => {
  it("cross venue: equity = collateral + ΣuPnL; maintenance = Σ mmr·N", () => {
    const positions = [
      pos({ side: "long", size: 10, entryPrice: 100, leverage: 5 }),
      pos({ side: "short", size: 5, entryPrice: 100, leverage: 10, marketId: "mer-eth" }),
    ];
    const v = venueRisk("Meridian Perps", 500, positions, { "mer-sol": 110, "mer-eth": 90 }, { "mer-sol": 0.05, "mer-eth": 0.05 }, "cross");
    expect(v.unrealizedPnl).toBeCloseTo(10 * 10 + 5 * 10, 8); // +100 + +50
    expect(v.equity).toBeCloseTo(650, 8);
    expect(v.riskEquity).toBeCloseTo(650, 8);
    expect(v.maintenanceRequirement).toBeCloseTo(0.05 * (10 * 110 + 5 * 90), 8);
    expect(v.grossNotional).toBeCloseTo(1100 + 450, 8);
    expect(v.netNotional).toBeCloseTo(1100 - 450, 8);
  });

  it("isolated venue: risk equity = Σ posted margins + uPnL (free collateral excluded)", () => {
    const positions = [
      pos({ side: "long", size: 10, entryPrice: 100, leverage: 5, margin: 200 }),
      pos({ side: "short", size: 5, entryPrice: 100, leverage: 10, marketId: "mer-eth", margin: 100 }),
    ];
    const v = venueRisk("Pulse Perps", 900, positions, { "mer-sol": 110, "mer-eth": 90 }, { "mer-sol": 0.05, "mer-eth": 0.05 }, "isolated");
    expect(v.riskEquity).toBeCloseTo(200 + 100 + 150, 8);
    expect(v.equity).toBeCloseTo(900 + 300 + 150, 8);
    expect(v.margining).toBe("isolated");
  });

  it("health factor < 1 when equity below maintenance", () => {
    const v = venueRisk("V", 0, [pos({ side: "long", size: 10, entryPrice: 100, leverage: 100 })], { "mer-sol": 80 }, { "mer-sol": 0.05 }, "cross");
    // equity = 10*(80-100) = -200; maint = 0.05*800 = 40 → HF = -5
    expect(v.healthFactor).toBeLessThan(1);
  });
});
