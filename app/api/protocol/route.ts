import { NextRequest, NextResponse } from "next/server";
import { snapshot } from "@/lib/engine/market-engine";
import { protocolPayload } from "@/lib/risk-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const now = Date.now();
  const state = snapshot(now);
  const shockRaw = req.nextUrl.searchParams.get("shock");
  let shock = -10;
  if (shockRaw !== null) {
    const v = Number(shockRaw);
    if (!Number.isFinite(v) || v < -50 || v > 50) {
      return NextResponse.json({ error: "shock must be a number between -50 and 50" }, { status: 400 });
    }
    shock = v;
  }
  return NextResponse.json({ ...protocolPayload(state, now, shock), generatedAt: now });
}
