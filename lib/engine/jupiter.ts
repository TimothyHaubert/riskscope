// Jupiter DEX price client — free, keyless LIVE prices aggregated from Solana
// liquidity pools via the public tokens/v2 search endpoint (lite-api.jup.ag).
// Serves as the no-credential price provider behind Pyth (which now requires a
// paid data plan for its Hermes API). All failures degrade gracefully:
// callers receive { status, points?, detail }.

import type { PricePoint } from "@/lib/types";

const SEARCH_URL = process.env.JUP_TOKENS_URL ?? "https://lite-api.jup.ag/tokens/v2/search";

export interface JupTokenRow {
  id?: string;
  symbol?: string;
  name?: string;
  usdPrice?: number;
  liquidity?: number;
  isVerified?: boolean;
  stats24h?: { priceChange?: number };
}

// Per asset: the symbol query for the search endpoint and the accepted token
// symbols. Jupiter indexes WBTC/cbBTC (there is no native "BTC" mint on
// Solana), so BTC accepts those wrappers and picks the deepest pool.
const ASSET_QUERY: Record<string, { query: string; symbols: string[] }> = {
  SOL: { query: "SOL", symbols: ["SOL"] },
  BTC: { query: "BTC", symbols: ["BTC", "WBTC", "CBBTC"] },
  ETH: { query: "ETH", symbols: ["ETH"] },
};

export interface JupiterFetchResult {
  status: "live" | "unavailable";
  latencyMs?: number;
  points?: PricePoint[];
  detail?: string;
}

/** Pick the deepest verified pool whose symbol exactly matches the asset. */
export function selectTokenRow(
  rows: JupTokenRow[],
  base: string,
): { row: JupTokenRow; symbol: string } | null {
  const cfg = ASSET_QUERY[base];
  if (!cfg) return null;
  let best: { row: JupTokenRow; symbol: string } | null = null;
  let bestLiquidity = -1;
  for (const row of rows) {
    if (!row.isVerified) continue;
    const symbol = (row.symbol ?? "").toUpperCase();
    if (!cfg.symbols.includes(symbol)) continue;
    const liquidity = row.liquidity ?? 0;
    if (liquidity > bestLiquidity) {
      bestLiquidity = liquidity;
      best = { row, symbol };
    }
  }
  return best;
}

async function searchTokens(query: string, timeoutMs: number): Promise<JupTokenRow[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${SEARCH_URL}?query=${encodeURIComponent(query)}`, {
      signal: ctrl.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as JupTokenRow[];
    return Array.isArray(json) ? json : [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJupiterPrices(timeoutMs = 3000): Promise<JupiterFetchResult> {
  const started = Date.now();
  try {
    const bases = Object.keys(ASSET_QUERY);
    const points: PricePoint[] = [];
    const problems: string[] = [];
    for (const base of bases) {
      const cfg = ASSET_QUERY[base];
      const rows = await searchTokens(cfg.query, timeoutMs);
      const picked = selectTokenRow(rows, base);
      if (!picked) {
        problems.push(`${base}: no verified pool`);
        continue;
      }
      const price = picked.row.usdPrice ?? NaN;
      if (!Number.isFinite(price) || price <= 0) {
        problems.push(`${base}: bad price`);
        continue;
      }
      // stats24h.priceChange is a percent; derive the price ~24 h ago so the
      // dashboard's 24 h change metric reflects the real market, not the sim.
      const chg = picked.row.stats24h?.priceChange;
      const prev = Number.isFinite(chg) && chg !== undefined ? price / (1 + chg / 100) : price;
      points.push({
        base,
        price,
        prevPrice: prev,
        dailyVol: 0,
        source: "jupiter",
        publishedAt: Date.now(),
      });
    }
    const latencyMs = Date.now() - started;
    if (points.length < bases.length) {
      const detail = `partial coverage: ${problems.join("; ")}`;
      return { status: "unavailable", detail: detail.slice(0, 120), latencyMs, points };
    }
    return { status: "live", latencyMs, points };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { status: "unavailable", detail: detail.slice(0, 120), latencyMs: Date.now() - started };
  }
}
