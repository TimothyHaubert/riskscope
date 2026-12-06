import { NextResponse } from "next/server";
import { snapshot } from "@/lib/engine/market-engine";
import { alertsPayload } from "@/lib/risk-service";

export const dynamic = "force-dynamic";

export async function GET() {
  const now = Date.now();
  const state = snapshot(now);
  return NextResponse.json({ alerts: alertsPayload(state, now), generatedAt: now });
}
