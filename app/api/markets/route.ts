import { NextResponse } from "next/server";
import { snapshot } from "@/lib/engine/market-engine";
import { marketsPayload } from "@/lib/risk-service";
import type { SourceStatus } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const state = snapshot(Date.now());
  const source: SourceStatus = {
    pyth: state.priceFeed.pyth,
    jupiter: state.priceFeed.jupiter,
    priceSource: state.priceFeed.source,
    solanaRpc: { status: "live", endpoint: "see /api/health" },
    engineTick: state.tick,
    generatedAt: Date.now(),
  };
  return NextResponse.json(marketsPayload(state, Date.now(), source));
}
