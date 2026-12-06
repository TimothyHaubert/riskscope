import { NextRequest, NextResponse } from "next/server";
import { snapshot } from "@/lib/engine/market-engine";
import { protocolPayload } from "@/lib/risk-service";

export const dynamic = "force-dynamic";

/** Cascade-only endpoint: /api/protocol/cascade?shock=-15 */
export async function GET(req: NextRequest) {
  const now = Date.now();
  const state = snapshot(now);
  const shockRaw = req.nextUrl.searchParams.get("shock") ?? "-10";
  const shock = Number(shockRaw);
  if (!Number.isFinite(shock) || shock < -50 || shock > 50) {
    return NextResponse.json({ error: "shock must be a number between -50 and 50" }, { status: 400 });
  }
  const payload = protocolPayload(state, now, shock);
  return NextResponse.json({ base: payload.cascade.base, cascade: payload.cascade, grid: payload.cascadeGrid, generatedAt: now });
}
