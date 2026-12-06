import { NextResponse } from "next/server";
import { snapshot } from "@/lib/engine/market-engine";
import { RPC_ENDPOINT } from "@/lib/engine/solana";

export const dynamic = "force-dynamic";

const rpcCache: { at: number; latencyMs?: number; version?: string; detail?: string } = { at: 0 };

async function probeRpc(): Promise<{ latencyMs?: number; version?: string; detail?: string }> {
  if (Date.now() - rpcCache.at < 15_000 && rpcCache.at > 0) {
    return { latencyMs: rpcCache.latencyMs, version: rpcCache.version, detail: rpcCache.detail };
  }
  const started = Date.now();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(RPC_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getVersion" }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const json = (await res.json()) as { result?: { "solana-core": string } };
    const out = { latencyMs: Date.now() - started, version: json.result?.["solana-core"] };
    Object.assign(rpcCache, { at: Date.now(), latencyMs: out.latencyMs, version: out.version, detail: undefined });
    return out;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    Object.assign(rpcCache, { at: Date.now(), latencyMs: undefined, version: undefined, detail: detail.slice(0, 120) });
    return { detail };
  }
}

export async function GET() {
  const state = snapshot(Date.now());
  const rpc = await probeRpc();
  return NextResponse.json({
    engine: { tick: state.tick, now: state.now, assets: Object.fromEntries(Object.entries(state.assets).map(([b, a]) => [b, { price: a.price, source: a.source }])) },
    prices: state.priceFeed,
    pyth: state.priceFeed.pyth,
    solanaRpc: { endpoint: RPC_ENDPOINT, status: rpc.version ? "live" : "unavailable", latencyMs: rpc.latencyMs, version: rpc.version, detail: rpc.detail },
    generatedAt: Date.now(),
  });
}
