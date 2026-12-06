// Live price provider chain. Pyth Hermes (paid API key, optional) is tried
// first because it carries signed oracle confidence intervals; Jupiter's free
// Solana DEX aggregation is the keyless default; the seeded simulation is the
// final fallback so the dashboard always renders a coherent world.

import type { PricePoint } from "@/lib/types";
import { fetchPythPrices } from "@/lib/engine/pyth";
import { fetchJupiterPrices } from "@/lib/engine/jupiter";

export type PriceSource = "pyth" | "jupiter" | "sim";

export interface ProviderStatus {
  status: "live" | "unavailable" | "skipped";
  latencyMs?: number;
  detail?: string;
}

export interface LiveAttempt extends ProviderStatus {
  provider: "pyth" | "jupiter";
}

export interface LiveFetchResult {
  status: "live" | "unavailable";
  source: PriceSource;
  points?: PricePoint[];
  latencyMs?: number;
  detail?: string;
  attempts: LiveAttempt[];
}

export function pythConfigured(): boolean {
  return Boolean(process.env.PYTH_API_KEY);
}

export async function fetchLivePrices(timeoutMs = 3000): Promise<LiveFetchResult> {
  const attempts: LiveAttempt[] = [];

  if (pythConfigured()) {
    const pyth = await fetchPythPrices(timeoutMs);
    attempts.push({ provider: "pyth", status: pyth.status, latencyMs: pyth.latencyMs, detail: pyth.detail });
    if (pyth.status === "live" && pyth.points?.length) {
      return { status: "live", source: "pyth", points: pyth.points, latencyMs: pyth.latencyMs, attempts };
    }
  } else {
    attempts.push({ provider: "pyth", status: "skipped", detail: "PYTH_API_KEY not set (Hermes now requires a paid plan)" });
  }

  const jupiter = await fetchJupiterPrices(timeoutMs);
  attempts.push({ provider: "jupiter", status: jupiter.status, latencyMs: jupiter.latencyMs, detail: jupiter.detail });
  if (jupiter.status === "live" && jupiter.points?.length) {
    return { status: "live", source: "jupiter", points: jupiter.points, latencyMs: jupiter.latencyMs, attempts };
  }

  const detail = attempts
    .filter((a) => a.detail)
    .map((a) => `${a.provider}: ${a.detail}`)
    .join("; ");
  return { status: "unavailable", source: "sim", detail: detail.slice(0, 200), attempts };
}
