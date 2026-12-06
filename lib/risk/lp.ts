// LP / market-maker risk math — pure functions.

import type { LPFill, MarketMakerAccount, PerpMarket, PredictionMarket } from "@/lib/types";
import { digitalDeltaPerShare } from "@/lib/risk/predictions";

export interface LPInventoryRow {
  marketId: string;
  symbol: string;
  kind: "perp" | "prediction";
  base: string | null;
  /** Perp: long − short base units. Prediction: digital-delta-weighted base units. */
  netDelta: number; // base units
  grossInventory: number;
  skew: number; // (long − short) / (long + short), ∈ [−1, 1]
  exposureUsd: number;
  markoutUsd: number; // recent fills: price move against inventory
  fillCount: number;
}

export interface HedgeSuggestion {
  base: string;
  action: "buy" | "sell";
  sizeBase: number;
  venue: string;
  reason: string;
  estNotionalUsd: number;
}

export function markoutForFill(fill: LPFill): number {
  const dir = fill.side === "long" || fill.side === "YES" ? 1 : -1;
  // Markout positive = market moved in our favor since fill (good); negative = adverse.
  return (fill.priceNow - fill.fillPrice) * dir * fill.qty;
}

export function inventoryRows(
  mmAccounts: MarketMakerAccount[],
  perpMarkets: PerpMarket[],
  predictionMarkets: PredictionMarket[],
  prices: Record<string, number>,
  spots: Record<string, number>,
  fills: LPFill[],
): LPInventoryRow[] {
  const rows: LPInventoryRow[] = [];
  const fillsByMarket = new Map<string, LPFill[]>();
  for (const f of fills) {
    const arr = fillsByMarket.get(f.marketId) ?? [];
    arr.push(f);
    fillsByMarket.set(f.marketId, arr);
  }

  for (const acct of mmAccounts) {
    const markout = (fillsByMarket.get(acct.marketId) ?? []).reduce((a, f) => a + markoutForFill(f), 0);
    const fillCount = (fillsByMarket.get(acct.marketId) ?? []).length;
    if (acct.kind === "perp") {
      const net = acct.longSize - acct.shortSize;
      const gross = acct.longSize + acct.shortSize;
      const price = acct.base ? prices[acct.base] ?? 0 : 0;
      rows.push({
        marketId: acct.marketId,
        symbol: acct.symbol,
        kind: "perp",
        base: acct.base,
        netDelta: net,
        grossInventory: gross,
        skew: gross > 0 ? net / gross : 0,
        exposureUsd: Math.abs(net) * price,
        markoutUsd: markout,
        fillCount,
      });
    } else {
      const m = predictionMarkets.find((x) => x.id === acct.marketId);
      if (!m) continue;
      const yes = acct.yesShares;
      const no = acct.noShares;
      const gross = yes + no;
      const markPrice = m.yesPrice;
      const exposureUsd = gross * markPrice;
      let netDelta = 0;
      if (m.spotLinked && m.strike !== undefined && m.spotLinked && spots[m.spotLinked]) {
        const dYes = digitalDeltaPerShare(m, spots[m.spotLinked], "YES");
        netDelta = yes * dYes - no * dYes; // NO shares carry −delta of YES
      }
      rows.push({
        marketId: acct.marketId,
        symbol: acct.symbol ?? m.question.slice(0, 40),
        kind: "prediction",
        base: m.spotLinked,
        netDelta,
        grossInventory: gross,
        skew: gross > 0 ? (yes - no) / gross : 0,
        exposureUsd,
        markoutUsd: markout,
        fillCount,
      });
    }
  }
  return rows;
}

export function hedgeSuggestions(rows: LPInventoryRow[], perpMarkets: PerpMarket[], prices: Record<string, number>): HedgeSuggestion[] {
  // Aggregate net delta per base asset across all quoted markets.
  const byBase = new Map<string, number>();
  for (const r of rows) {
    if (!r.base || Math.abs(r.netDelta) < 1e-9) continue;
    byBase.set(r.base, (byBase.get(r.base) ?? 0) + r.netDelta);
  }
  const out: HedgeSuggestion[] = [];
  for (const [base, delta] of byBase) {
    const market = perpMarkets
      .filter((m) => m.base === base)
      .sort((a, b) => b.dailyVolume - a.dailyVolume)[0];
    const price = prices[base];
    if (!market || price === undefined || Math.abs(delta) < 1) continue;
    out.push({
      base,
      action: delta > 0 ? "sell" : "buy",
      sizeBase: Math.abs(delta),
      venue: market.venue,
      reason: `Neutralize ${delta > 0 ? "long" : "short"} delta of ${Math.abs(delta).toFixed(1)} ${base} across quoted markets`,
      estNotionalUsd: Math.abs(delta) * price,
    });
  }
  return out.sort((a, b) => b.estNotionalUsd - a.estNotionalUsd);
}

export function concentrationPct(rows: LPInventoryRow[]): number {
  const total = rows.reduce((a, r) => a + r.exposureUsd, 0);
  if (total <= 0) return 0;
  const max = Math.max(...rows.map((r) => r.exposureUsd));
  return (max / total) * 100;
}
