// Pyth Hermes oracle client — LIVE price feeds with confidence intervals.
// All failures degrade gracefully: callers receive { status, prices?, detail }.

import type { PricePoint } from "@/lib/types";

export const PYTH_FEED_IDS: Record<string, string> = {
  // Canonical Pyth mainnet feed IDs (verified via hermes.pyth.net/v2/price_feeds).
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
};

// Since Pyth's July 2026 Core Upgrade the public Hermes endpoint requires a
// paid data plan: callers authenticate with `Authorization: Bearer <token>`
// against the dourolabs Hermes gateway. Set PYTH_API_KEY to enable; without a
// key the engine falls back to free Jupiter prices.
const HERMES_URL =
  process.env.PYTH_HERMES_URL ?? (process.env.PYTH_API_KEY ? "https://pyth.dourolabs.app/hermes" : "https://hermes.pyth.network");

export interface PythFetchResult {
  status: "live" | "unavailable";
  latencyMs?: number;
  points?: PricePoint[];
  detail?: string;
}

interface HermesLatest {
  binary?: unknown;
  parsed?: Array<{
    price?: { price: string; conf: string; expo: number; publish_time: number };
    ema_price?: { price: string; conf: string; expo: number; publish_time: number };
    id: string;
  }>;
}

function buildUrl(): string {
  const ids = Object.values(PYTH_FEED_IDS).map((id) => `ids[]=${id}`);
  return `${HERMES_URL}/v2/updates/price/latest?${ids.join("&")}`;
}

export async function fetchPythPrices(timeoutMs = 2500): Promise<PythFetchResult> {
  const started = Date.now();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (process.env.PYTH_API_KEY) headers.Authorization = `Bearer ${process.env.PYTH_API_KEY}`;
    const res = await fetch(buildUrl(), { signal: ctrl.signal, headers });
    clearTimeout(timer);
    if (!res.ok) {
      return { status: "unavailable", detail: `HTTP ${res.status}`, latencyMs: Date.now() - started };
    }
    const json = (await res.json()) as HermesLatest;
    const byId = new Map(Object.entries(PYTH_FEED_IDS).map(([base, id]) => [id, base]));
    const points: PricePoint[] = [];
    for (const p of json.parsed ?? []) {
      const base = byId.get(p.id);
      if (!base || !p.price) continue;
      const expo = p.price.expo; // negative
      const price = Number(p.price.price) * Math.pow(10, expo);
      const conf = Number(p.price.conf) * Math.pow(10, expo);
      if (!Number.isFinite(price) || price <= 0) continue;
      points.push({
        base,
        price,
        prevPrice: price,
        dailyVol: 0,
        source: "pyth",
        confidence: conf,
        publishedAt: p.price.publish_time * 1000,
      });
    }
    if (points.length === 0) return { status: "unavailable", detail: "no parsed prices", latencyMs: Date.now() - started };
    return { status: "live", latencyMs: Date.now() - started, points };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { status: "unavailable", detail: detail.slice(0, 120), latencyMs: Date.now() - started };
  }
}
