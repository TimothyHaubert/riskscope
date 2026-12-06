import { NextRequest, NextResponse } from "next/server";
import { auditWallet, isValidSolanaAddress, RPC_ENDPOINT } from "@/lib/engine/solana";

export const dynamic = "force-dynamic";

// 30 s in-memory cache per address to be gentle on public RPC.
const cache = new Map<string, { at: number; data: unknown }>();
const TTL = 30_000;

export async function GET(req: NextRequest) {
  const address = req.nextUrl.searchParams.get("address")?.trim() ?? "";
  if (!address) {
    return NextResponse.json({ error: "address query parameter is required" }, { status: 400 });
  }
  if (!isValidSolanaAddress(address)) {
    return NextResponse.json({ error: "invalid Solana address" }, { status: 400 });
  }
  const hit = cache.get(address);
  if (hit && Date.now() - hit.at < TTL) {
    return NextResponse.json({ ...(hit.data as object), cached: true, endpoint: RPC_ENDPOINT, generatedAt: Date.now() });
  }
  try {
    const audit = await auditWallet(address, 8000);
    const body = { ...audit, endpoint: RPC_ENDPOINT, generatedAt: Date.now() };
    cache.set(address, { at: Date.now(), data: body });
    return NextResponse.json(body);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: "rpc_unavailable", detail: detail.slice(0, 200), endpoint: RPC_ENDPOINT, generatedAt: Date.now() },
      { status: 502 },
    );
  }
}
