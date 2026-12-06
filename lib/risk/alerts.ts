// Alert rule engine — pure functions over risk snapshots.

import type { Alert, LPFill, PredictionMarket, PredictionPosition } from "@/lib/types";
import type { PortfolioSnapshot } from "@/lib/risk/portfolio";
import type { LPInventoryRow } from "@/lib/risk/lp";
import type { CascadeResult, InsuranceState, OiStats, OracleHealth } from "@/lib/risk/protocol";

export interface TraderAlertContext {
  snapshot: PortfolioSnapshot;
  equityThresholds?: { healthCritical: number; healthWarn: number };
}

export function traderAlerts(ctx: TraderAlertContext, nowMs: number): Alert[] {
  const out: Alert[] = [];
  const hc = ctx.equityThresholds?.healthCritical ?? 1.1;
  const hw = ctx.equityThresholds?.healthWarn ?? 1.5;
  const s = ctx.snapshot;

  if (s.healthFactor < hc) {
    out.push({
      id: "tr-health-critical",
      scope: "trader",
      severity: "critical",
      title: "Liquidation imminent",
      detail: `Portfolio health factor ${s.healthFactor.toFixed(2)} — below the ${hc} critical threshold.`,
      metric: "health",
      value: s.healthFactor.toFixed(2),
      at: nowMs,
    });
  } else if (s.healthFactor < hw) {
    out.push({
      id: "tr-health-warn",
      scope: "trader",
      severity: "warn",
      title: "Health factor low",
      detail: `Portfolio health factor ${s.healthFactor.toFixed(2)} — consider de-risking.`,
      metric: "health",
      value: s.healthFactor.toFixed(2),
      at: nowMs,
    });
  }

  for (const r of s.perpRows) {
    if (r.liqDistancePct !== Number.POSITIVE_INFINITY && r.liqDistancePct < 5) {
      out.push({
        id: `tr-liq-dist-${r.position.id}`,
        scope: "trader",
        severity: "critical",
        title: `${r.position.symbol} near liquidation`,
        detail: `Mark is only ${r.liqDistancePct.toFixed(2)}% from the liquidation price.`,
        metric: "liqDistance",
        value: `${r.liqDistancePct.toFixed(2)}%`,
        at: nowMs,
      });
    }
  }

  if (s.equity > 0 && Math.abs(s.fundingDaily) / s.equity > 0.005) {
    out.push({
      id: "tr-funding-burn",
      scope: "trader",
      severity: "warn",
      title: "Funding burn above threshold",
      detail: `Projected daily funding ${(s.fundingDaily < 0 ? "cost" : "income")} ${Math.abs(s.fundingDaily).toFixed(0)} USDC is ${(100 * Math.abs(s.fundingDaily) / s.equity).toFixed(2)}% of equity.`,
      metric: "funding",
      value: `${s.fundingDaily.toFixed(0)} USDC/day`,
      at: nowMs,
    });
  }

  if (s.worstStress && s.worstStress.portfolioPnl < -0.35 * s.equity) {
    out.push({
      id: "tr-stress-worst",
      scope: "trader",
      severity: "warn",
      title: "Stress scenario severe",
      detail: `A ${s.worstStress.shockPct}% move in ${s.worstStress.base} would cost ${Math.abs(s.worstStress.portfolioPnl).toFixed(0)} USDC (${((100 * Math.abs(s.worstStress.portfolioPnl)) / Math.max(s.equity, 1)).toFixed(0)}% of equity).`,
      metric: "stress",
      value: `${s.worstStress.shockPct}% ${s.worstStress.base}`,
      at: nowMs,
    });
  }

  return out;
}

export function lpAlerts(rows: LPInventoryRow[], nowMs: number): Alert[] {
  const out: Alert[] = [];
  for (const r of rows) {
    if (r.kind === "perp" && Math.abs(r.skew) > 0.6 && r.grossInventory > 0) {
      out.push({
        id: `lp-skew-${r.marketId}`,
        scope: "lp",
        severity: "warn",
        title: `Inventory skewed on ${r.symbol}`,
        detail: `Skew ${(r.skew * 100).toFixed(0)}% ${r.skew > 0 ? "long" : "short"} — hedge suggested.`,
        metric: "skew",
        value: `${(r.skew * 100).toFixed(0)}%`,
        at: nowMs,
      });
    }
    if (r.markoutUsd < -0.02 * Math.max(r.exposureUsd, 1) && r.fillCount >= 3) {
      out.push({
        id: `lp-markout-${r.marketId}`,
        scope: "lp",
        severity: "warn",
        title: `Adverse selection on ${r.symbol}`,
        detail: `Markouts ${r.markoutUsd.toFixed(0)} USDC against inventory over ${r.fillCount} fills.`,
        metric: "markout",
        value: `${r.markoutUsd.toFixed(0)} USDC`,
        at: nowMs,
      });
    }
  }
  return out;
}

export function protocolAlerts(
  oracle: OracleHealth[],
  cascade: CascadeResult,
  oi: OiStats,
  insurance: InsuranceState,
  depegPrice: number | null,
  nowMs: number,
): Alert[] {
  const out: Alert[] = [];
  for (const o of oracle) {
    if (o.stale) {
      out.push({
        id: `proto-stale-${o.base}`,
        scope: "protocol",
        severity: "warn",
        title: `${o.base} oracle stale`,
        detail: `Last publish ${o.ageSeconds?.toFixed(0)}s ago.`,
        metric: "oracleAge",
        value: `${o.ageSeconds?.toFixed(0)}s`,
        at: nowMs,
      });
    }
    if (o.confPct !== undefined && o.confPct > 1) {
      out.push({
        id: `proto-conf-${o.base}`,
        scope: "protocol",
        severity: "warn",
        title: `${o.base} confidence wide`,
        detail: `Confidence interval ${o.confPct.toFixed(2)}% of price.`,
        metric: "conf",
        value: `${o.confPct.toFixed(2)}%`,
        at: nowMs,
      });
    }
  }
  if (depegPrice !== null && Math.abs(depegPrice - 1) > 0.005) {
    out.push({
      id: "proto-depeg",
      scope: "protocol",
      severity: "critical",
      title: "Stablecoin depeg watch",
      detail: `Stable trading at ${depegPrice.toFixed(4)} — outside 0.5% band.`,
      metric: "depeg",
      value: depegPrice.toFixed(4),
      at: nowMs,
    });
  }
  const pctLiquidated = cascade.oiBefore > 0 ? (100 * cascade.totalLiquidatedNotional) / cascade.oiBefore : 0;
  if (pctLiquidated > 5) {
    out.push({
      id: "proto-cascade",
      scope: "protocol",
      severity: "warn",
      title: "Cascade risk elevated",
      detail: `A 10% shock liquidates ${pctLiquidated.toFixed(1)}% of OI (×${cascade.cascadeMultiplier.toFixed(1)} amplification).`,
      metric: "cascade",
      value: `${pctLiquidated.toFixed(1)}% of OI`,
      at: nowMs,
    });
  }
  if (insurance.coverageRatio < 2) {
    out.push({
      id: "proto-insurance",
      scope: "protocol",
      severity: "critical",
      title: "Insurance fund thin",
      detail: `Coverage ${insurance.coverageRatio.toFixed(1)}× worst-case cascade loss.`,
      metric: "insurance",
      value: `${insurance.coverageRatio.toFixed(1)}×`,
      at: nowMs,
    });
  }
  return out;
}

export function resolutionRiskAlerts(
  rows: { position: PredictionPosition; market: PredictionMarket; hoursToResolution: number; marketValue: number }[],
  equity: number,
  nowMs: number,
): Alert[] {
  const out: Alert[] = [];
  for (const r of rows) {
    if (r.hoursToResolution < 48 && equity > 0 && (100 * r.marketValue) / equity > 15) {
      out.push({
        id: `tr-resolution-${r.position.id}`,
        scope: "trader",
        severity: "warn",
        title: "Resolution risk",
        detail: `"${r.market.question.slice(0, 48)}…" resolves in ${r.hoursToResolution.toFixed(0)}h with ${(100 * r.marketValue / equity).toFixed(0)}% of equity at stake.`,
        metric: "resolution",
        value: `${r.hoursToResolution.toFixed(0)}h`,
        at: nowMs,
      });
    }
  }
  return out;
}
