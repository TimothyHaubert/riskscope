import { describe, it, expect } from "vitest";
import { lpAlerts, resolutionRiskAlerts, traderAlerts } from "@/lib/risk/alerts";
import type { Alert, PredictionMarket, PredictionPosition } from "@/lib/types";
import type { LPInventoryRow } from "@/lib/risk/lp";
import type { PortfolioSnapshot } from "@/lib/risk/portfolio";

const NOW = 1_800_000_000_000;

function fakeSnapshot(overrides: Partial<PortfolioSnapshot>): PortfolioSnapshot {
  return {
    equity: 10_000,
    collateral: 10_000,
    riskEquity: 10_000,
    unrealizedPnl: 0,
    grossExposure: 10_000,
    netExposure: 0,
    maintenanceRequirement: 4_000,
    healthFactor: 2.5,
    fundingDaily: 0,
    var95: 500,
    var99: 800,
    portfolioVolDaily: 0.03,
    venues: [],
    perpRows: [],
    predictionRows: [],
    worstStress: null,
    ...overrides,
  };
}

describe("alerts: trader rules", () => {
  it("no alerts for a healthy portfolio", () => {
    const alerts = traderAlerts({ snapshot: fakeSnapshot({}) }, NOW);
    expect(alerts).toHaveLength(0);
  });

  it("critical alert when health below 1.1", () => {
    const alerts = traderAlerts({ snapshot: fakeSnapshot({ healthFactor: 1.05 }) }, NOW);
    const critical = alerts.find((a) => a.id === "tr-health-critical");
    expect(critical?.severity).toBe("critical");
  });

  it("warn alert when health between 1.1 and 1.5", () => {
    const alerts = traderAlerts({ snapshot: fakeSnapshot({ healthFactor: 1.3 }) }, NOW);
    expect(alerts.find((a) => a.id === "tr-health-warn")).toBeDefined();
    expect(alerts.find((a) => a.id === "tr-health-critical")).toBeUndefined();
  });

  it("position near liquidation triggers critical", () => {
    const snap = fakeSnapshot({
      perpRows: [
        {
          position: { id: "x", venue: "v", marketId: "m", symbol: "SOL-PERP", base: "SOL", side: "long", size: 1, entryPrice: 100, leverage: 5, margin: 20, mode: "isolated" },
          notional: 100,
          unrealizedPnl: 0,
          initialMargin: 20,
          maintenanceMargin: 5,
          equity: 20,
          healthFactor: 4,
          liquidationPrice: 95,
          markPrice: 96,
          liqDistancePct: 1.04,
          fundingPerInterval: 0,
          fundingDaily: 0,
        },
      ],
    });
    const alerts = traderAlerts({ snapshot: snap }, NOW);
    expect(alerts.find((a) => a.id === "tr-liq-dist-x")).toBeDefined();
    expect(alerts.find((a) => a.id === "tr-liq-dist-x")?.severity).toBe("critical");
  });

  it("funding burn alert when daily funding > 0.5% of equity", () => {
    const alerts = traderAlerts({ snapshot: fakeSnapshot({ fundingDaily: -60 }) }, NOW); // 0.6% of 10k
    expect(alerts.find((a) => a.id === "tr-funding-burn")).toBeDefined();
    const none = traderAlerts({ snapshot: fakeSnapshot({ fundingDaily: -30 }) }, NOW);
    expect(none.find((a) => a.id === "tr-funding-burn")).toBeUndefined();
  });

  it("stress alert when worst scenario exceeds 35% of equity", () => {
    const alerts = traderAlerts(
      { snapshot: fakeSnapshot({ worstStress: { base: "SOL", shockPct: -30, portfolioPnl: -4000, equityAfter: 6000, healthAfter: 1.5, liquidating: false } }) },
      NOW,
    );
    expect(alerts.find((a) => a.id === "tr-stress-worst")).toBeDefined();
  });
});

describe("alerts: lp rules", () => {
  function row(overrides: Partial<LPInventoryRow>): LPInventoryRow {
    return {
      marketId: "m1",
      symbol: "SOL-PERP",
      kind: "perp",
      base: "SOL",
      netDelta: 0,
      grossInventory: 100,
      skew: 0,
      exposureUsd: 10_000,
      markoutUsd: 0,
      fillCount: 0,
      ...overrides,
    };
  }

  it("skew above 60% with inventory triggers warn", () => {
    const alerts = lpAlerts([row({ skew: 0.8 })], NOW);
    expect(alerts.find((a) => a.id === "lp-skew-m1")).toBeDefined();
  });

  it("adverse markout triggers warn after enough fills", () => {
    const alerts = lpAlerts([row({ markoutUsd: -300, fillCount: 5 })], NOW);
    expect(alerts.find((a) => a.id === "lp-markout-m1")).toBeDefined();
    const quiet = lpAlerts([row({ markoutUsd: -300, fillCount: 1 })], NOW);
    expect(quiet.find((a) => a.id === "lp-markout-m1")).toBeUndefined();
  });
});

describe("alerts: resolution risk", () => {
  const market: PredictionMarket = {
    id: "fc-1",
    venue: "Forecast Markets",
    question: "Will something happen by Friday?",
    category: "Crypto",
    yesPrice: 0.5,
    prevYesPrice: 0.5,
    volume: 1000,
    liquidity: 1000,
    resolutionAt: NOW + 24 * 3_600_000,
    dailyVol: 0.05,
    spotLinked: null,
  };
  const position: PredictionPosition = { id: "p", marketId: "fc-1", question: "q", side: "YES", shares: 4_000, avgPrice: 0.4 };

  it("large near-dated position triggers warn", () => {
    const rows = [{ position, market, hoursToResolution: 24, marketValue: 2_000 }];
    const alerts = resolutionRiskAlerts(rows, 10_000, NOW);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].severity).toBe("warn");
  });

  it("small position does not trigger", () => {
    const rows = [{ position: { ...position, shares: 100 }, market, hoursToResolution: 24, marketValue: 50 }];
    expect(resolutionRiskAlerts(rows, 10_000, NOW)).toHaveLength(0);
  });

  it("far-dated position does not trigger", () => {
    const rows = [{ position, market: { ...market, resolutionAt: NOW + 500 * 3_600_000 }, hoursToResolution: 500, marketValue: 2_000 }];
    expect(resolutionRiskAlerts(rows, 10_000, NOW)).toHaveLength(0);
  });
});

describe("alerts: shape", () => {
  it("every alert has a non-empty title and a valid metric", () => {
    const alerts: Alert[] = [
      ...traderAlerts({ snapshot: fakeSnapshot({ healthFactor: 1.05, fundingDaily: -60 }) }, NOW),
      ...lpAlerts([{ marketId: "m1", symbol: "SOL-PERP", kind: "perp", base: "SOL", netDelta: 10, grossInventory: 10, skew: 0.9, exposureUsd: 1000, markoutUsd: -100, fillCount: 5 }], NOW),
    ];
    for (const a of alerts) {
      expect(a.title.length).toBeGreaterThan(3);
      expect(a.detail.length).toBeGreaterThan(3);
      expect(a.at).toBe(NOW);
    }
  });
});
