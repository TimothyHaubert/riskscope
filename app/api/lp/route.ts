import { NextResponse } from "next/server";
import { snapshot } from "@/lib/engine/market-engine";
import { lpPayload } from "@/lib/risk-service";

export const dynamic = "force-dynamic";

export async function GET() {
  const now = Date.now();
  const state = snapshot(now);
  return NextResponse.json({ ...lpPayload(state, now), generatedAt: now });
}
