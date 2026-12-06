// API route tests — handlers invoked directly (no HTTP server needed).

import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";

import { GET as healthGET } from "@/app/api/health/route";
import { GET as marketsGET } from "@/app/api/markets/route";
import { GET as portfolioGET } from "@/app/api/portfolio/route";
import { GET as lpGET } from "@/app/api/lp/route";
import { GET as protocolGET } from "@/app/api/protocol/route";
import { GET as cascadeGET } from "@/app/api/protocol/cascade/route";
import { GET as alertsGET } from "@/app/api/alerts/route";
import { GET as walletGET } from "@/app/api/solana/wallet/route";

function req(url: string): NextRequest {
  return new NextRequest(new Request(url));
}

const json = async (res: Response) => (await res.json()) as Record<string, unknown>;

describe("GET /api/health", () => {
  it("returns engine tick, pyth and rpc status", async () => {
    const res = await healthGET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.engine).toBeDefined();
    expect(body.pyth).toBeDefined();
    expect(body.solanaRpc).toBeDefined();
    expect(Number(body.generatedAt)).toBeGreaterThan(0);
  });
});

describe("GET /api/markets", () => {
  it("lists 9 perp and 8 prediction markets", async () => {
    const res = await marketsGET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect((body.perp as unknown[]).length).toBe(9);
    expect((body.prediction as unknown[]).length).toBe(8);
    const first = (body.perp as Array<Record<string, unknown>>)[0];
    expect(Number(first.price)).toBeGreaterThan(0);
  });
});

describe("GET /api/portfolio", () => {
  it("returns equity, rows, stress grid and alerts", async () => {
    const res = await portfolioGET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(Number(body.equity)).toBeGreaterThan(0);
    expect((body.perpRows as unknown[]).length).toBe(5);
    expect((body.predictionRows as unknown[]).length).toBe(3);
    expect((body.stressGrid as unknown[]).length).toBe(30);
    expect(Array.isArray(body.alerts)).toBe(true);
  });
});

describe("GET /api/lp", () => {
  it("returns inventory, hedges and totals", async () => {
    const res = await lpGET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect((body.inventory as unknown[]).length).toBe(6);
    expect(body.totals).toBeDefined();
    expect(Array.isArray(body.hedges)).toBe(true);
    expect((body.recentFills as unknown[]).length).toBeGreaterThan(0);
  });
});

describe("GET /api/protocol", () => {
  it("default shock -10 works", async () => {
    const res = await protocolGET(req("http://localhost/api/protocol"));
    expect(res.status).toBe(200);
    const body = await json(res);
    const cascade = body.cascade as Record<string, unknown>;
    expect(cascade.base).toBe("SOL");
    expect(Number(cascade.shockPct)).toBe(-10);
    expect((body.topAtRisk as unknown[]).length).toBeGreaterThan(0);
  });

  it("custom shock and validation", async () => {
    const ok = await protocolGET(req("http://localhost/api/protocol?shock=-25"));
    expect(ok.status).toBe(200);
    const okBody = await json(ok);
    expect(Number((okBody.cascade as Record<string, unknown>).shockPct)).toBe(-25);
    const bad = await protocolGET(req("http://localhost/api/protocol?shock=999"));
    expect(bad.status).toBe(400);
    const bad2 = await protocolGET(req("http://localhost/api/protocol?shock=abc"));
    expect(bad2.status).toBe(400);
  });
});

describe("GET /api/protocol/cascade", () => {
  it("returns cascade-only payload", async () => {
    const res = await cascadeGET(req("http://localhost/api/protocol/cascade?shock=-15"));
    expect(res.status).toBe(200);
    const body = await json(res);
    const cascade = body.cascade as Record<string, unknown>;
    expect(Number(cascade.shockPct)).toBe(-15);
    expect(Array.isArray(body.grid)).toBe(true);
  });
});

describe("GET /api/alerts", () => {
  it("returns an alerts array", async () => {
    const res = await alertsGET();
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(Array.isArray(body.alerts)).toBe(true);
  });
});

describe("GET /api/solana/wallet", () => {
  it("400 on missing address", async () => {
    const res = await walletGET(req("http://localhost/api/solana/wallet"));
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error).toBe("address query parameter is required");
  });

  it("400 on invalid address", async () => {
    const res = await walletGET(req("http://localhost/api/solana/wallet?address=definitely-not-valid"));
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error).toBe("invalid Solana address");
  });

  it("real RPC read for a known program account (live network)", async () => {
    const res = await walletGET(req("http://localhost/api/solana/wallet?address=JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"));
    // Network-dependent: accepts either success or a clean 502, never a crash.
    if (res.status === 200) {
      const body = await json(res);
      expect(Number(body.solBalance)).toBeGreaterThan(0);
      expect(Number(body.slot)).toBeGreaterThan(0);
      expect(Array.isArray(body.tokenAccounts)).toBe(true);
    } else {
      expect(res.status).toBe(502);
      const body = await json(res);
      expect(body.error).toBe("rpc_unavailable");
    }
  });
});
