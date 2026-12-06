import { describe, it, expect, vi, afterEach } from "vitest";
import { selectTokenRow, fetchJupiterPrices, type JupTokenRow } from "@/lib/engine/jupiter";
import { fetchLivePrices } from "@/lib/engine/price-feed";
import { snapshot, getEngine, priceMap, applyLivePoints } from "@/lib/engine/market-engine";
import { stalenessLimitFor, oracleHealth } from "@/lib/risk/protocol";

// NOTE: price-feed reads PYTH_API_KEY at call time; tests below stub env to
// force the pyth-first path where needed.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function row(partial: Partial<JupTokenRow>): JupTokenRow {
  return { id: "mint", symbol: "SOL", usdPrice: 100, liquidity: 1_000, isVerified: true, stats24h: { priceChange: 0 }, ...partial };
}

describe("jupiter client: token selection", () => {
  it("picks the deepest verified pool whose symbol exactly matches", () => {
    const rows = [
      row({ symbol: "SOL", liquidity: 100 }),
      row({ symbol: "JitoSOL", liquidity: 999_999 }),
      row({ symbol: "SOL", liquidity: 500_000 }),
    ];
    expect(selectTokenRow(rows, "SOL")?.row.liquidity).toBe(500_000);
  });

  it("rejects unverified and non-matching symbols", () => {
    const rows = [
      row({ symbol: "SOL", isVerified: false, liquidity: 999_999 }),
      row({ symbol: "mSOL", liquidity: 999_999 }),
    ];
    expect(selectTokenRow(rows, "SOL")).toBeNull();
  });

  it("BTC accepts WBTC/cbBTC wrappers", () => {
    const rows = [
      row({ symbol: "WBTC", liquidity: 21_000_000, usdPrice: 43_809 }),
      row({ symbol: "CBBTC", liquidity: 17_000_000, usdPrice: 43_371 }),
    ];
    expect(selectTokenRow(rows, "BTC")?.symbol).toBe("WBTC");
    expect(selectTokenRow(rows, "ETH")).toBeNull();
  });
});

describe("jupiter client: fetch parsing", () => {
  function stubFetchByQuery(byQuery: Record<string, JupTokenRow[]>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const q = new URL(String(url)).searchParams.get("query") ?? "";
        const rows = byQuery[q];
        if (!rows) return new Response("[]", { status: 200 });
        return new Response(JSON.stringify(rows), { status: 200 });
      }),
    );
  }

  it("returns live points with real 24h change math", async () => {
    stubFetchByQuery({
      SOL: [row({ symbol: "SOL", usdPrice: 55.9, liquidity: 690_000_000, stats24h: { priceChange: -11.1 } })],
      BTC: [row({ symbol: "WBTC", usdPrice: 43_809.24, liquidity: 21_000_000, stats24h: { priceChange: -11.4 } })],
      ETH: [row({ symbol: "ETH", usdPrice: 1_317.07, liquidity: 12_700_000, stats24h: { priceChange: -13.0 } })],
    });
    const res = await fetchJupiterPrices(1000);
    expect(res.status).toBe("live");
    expect(res.points).toHaveLength(3);
    const sol = res.points!.find((p) => p.base === "SOL")!;
    expect(sol.source).toBe("jupiter");
    expect(sol.price).toBeCloseTo(55.9, 6);
    expect(sol.prevPrice).toBeCloseTo(55.9 / (1 - 0.111), 6); // price 24h ago was higher
    const btc = res.points!.find((p) => p.base === "BTC")!;
    expect(btc.prevPrice).toBeCloseTo(43_809.24 / (1 - 0.114), 6);
  });

  it("degrades when coverage is partial", async () => {
    stubFetchByQuery({
      SOL: [row({ symbol: "SOL" })],
      BTC: [],
      ETH: [row({ symbol: "ETH" })],
    });
    const res = await fetchJupiterPrices(1000);
    expect(res.status).toBe("unavailable");
    expect(res.detail).toContain("BTC");
  });

  it("degrades on network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network unreachable");
      }),
    );
    const res = await fetchJupiterPrices(1000);
    expect(res.status).toBe("unavailable");
    expect(res.detail).toContain("network unreachable");
  });
});

describe("price provider chain", () => {
  function stubJupiterOnly(ok: boolean) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (!ok) throw new Error("down");
        return new Response(JSON.stringify({ parsed: [] }), { status: 200 }); // shape irrelevant
      }),
    );
  }

  it("skips Pyth without an API key and uses Jupiter", async () => {
    // jupiter search returns nothing usable -> both unavailable, chain sim
    stubJupiterOnly(false);
    const res = await fetchLivePrices(500);
    expect(res.source).toBe("sim");
    expect(res.attempts[0].provider).toBe("pyth");
    expect(res.attempts[0].status).toBe("skipped");
    expect(res.attempts[0].detail).toContain("PYTH_API_KEY");
    expect(res.attempts[1].provider).toBe("jupiter");
    expect(res.attempts[1].status).toBe("unavailable");
  });

  it("tries Pyth first when PYTH_API_KEY is set, then falls back to Jupiter", async () => {
    vi.stubEnv("PYTH_API_KEY", "test-key-123");
    const urls: string[] = [];
    const headersSeen: (Record<string, string> | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        const u = String(url);
        urls.push(u);
        headersSeen.push(init?.headers as Record<string, string> | undefined);
        if (u.includes("hermes") || u.includes("dourolabs")) {
          return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }); // pyth down
        }
        // jupiter token search: answer each query
        const q = new URL(u).searchParams.get("query") ?? "";
        const prices: Record<string, JupTokenRow[]> = {
          SOL: [row({ symbol: "SOL", usdPrice: 55.9 })],
          BTC: [row({ symbol: "WBTC", usdPrice: 43_809 })],
          ETH: [row({ symbol: "ETH", usdPrice: 1_317 })],
        };
        return new Response(JSON.stringify(prices[q] ?? []), { status: 200 });
      }),
    );
    const res = await fetchLivePrices(1000);
    expect(urls[0]).toContain("hermes");
    expect(headersSeen[0]?.Authorization).toBe("Bearer test-key-123");
    expect(res.status).toBe("live");
    expect(res.source).toBe("jupiter"); // pyth failed -> jupiter served the prices
    expect(res.attempts[0].status).toBe("unavailable");
    expect(res.attempts[1].status).toBe("live");
  });

  it("pyth client targets the dourolabs gateway with bearer auth when a key is set", async () => {
    vi.resetModules();
    vi.stubEnv("PYTH_API_KEY", "test-key-123");
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response("unauthorized", { status: 401 });
      }),
    );
    const { fetchPythPrices } = await import("@/lib/engine/pyth");
    const res = await fetchPythPrices(500);
    expect(res.status).toBe("unavailable");
    expect(calls[0].url).toContain("pyth.dourolabs.app/hermes");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer test-key-123");
    vi.resetModules();
  });
});

describe("engine live-price behavior", () => {
  it("holds live prints (no random walk) and keeps provenance when the feed drops", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    const state = getEngine();
    // Simulate a previously-live asset with no price history reseeding needed.
    state.assets.SOL.price = 100;
    state.assets.SOL.source = "jupiter";
    state.assets.SOL.publishedAt = Date.now();
    state.liveSeeded.SOL = true;
    const before = priceMap(state);
    const after = snapshot(Date.now() + 4_000);
    // SOL held at the live print; other (sim) assets keep walking gently.
    expect(after.assets.SOL.price).toBe(before.SOL);
    expect(after.assets.SOL.source).toBe("jupiter"); // provenance retained despite feed loss
    // feed status degraded but recorded
    expect(["unavailable"]).toContain(after.priceFeed.status);
  });

  it("reseeds 24h history on the first live print so the 24h change is real", () => {
    const state = getEngine();
    state.now = Date.now();
    state.liveSeeded.SOL = false; // simulate the very first live print of this process
    const livePrice = 60;
    const price24hAgo = 66; // -9.09% real change
    applyLivePoints(state, "jupiter", [{ base: "SOL", price: livePrice, prevPrice: price24hAgo, dailyVol: 0, source: "jupiter" }]);
    expect(state.assets.SOL.price).toBe(livePrice);
    expect(state.assets.SOL.source).toBe("jupiter");
    expect(state.liveSeeded.SOL).toBe(true);
    const hist = state.priceHistory.SOL;
    expect(hist.length).toBeGreaterThanOrEqual(288);
    expect(hist[0].p).toBeCloseTo(price24hAgo, 5); // chart starts at the real price 24h ago
    expect(hist[287].p).toBeCloseTo(livePrice, 5); // reseeded segment ends on the live print
    // the dashboard's changePct24h is computed exactly this way in risk-service
    // (normalized by the CURRENT price: (60-66)/60 = -10%, vs Jupiter's own
    // -9.09% which normalizes by the past price — same real move, different base)
    const changePct24h = ((livePrice - hist[0].p) / livePrice) * 100;
    expect(changePct24h).toBeCloseTo(-10, 1);
    // OI history was rebuilt without a seam
    expect(state.oiHistory.length).toBeGreaterThanOrEqual(288);
  });

  it("does not reseed history again on subsequent live prints", () => {
    const state = getEngine();
    state.now = Date.now();
    applyLivePoints(state, "jupiter", [{ base: "SOL", price: 60, prevPrice: 66, dailyVol: 0, source: "jupiter" }]);
    const first = state.priceHistory.SOL.map((x) => x.p);
    applyLivePoints(state, "jupiter", [{ base: "SOL", price: 61, prevPrice: 60, dailyVol: 0, source: "jupiter" }]);
    expect(state.priceHistory.SOL.map((x) => x.p)).toEqual(first); // chart untouched
    expect(state.assets.SOL.price).toBe(61);
  });

  it("oracle staleness budgets differ per provider", () => {
    expect(stalenessLimitFor("pyth")).toBe(30);
    expect(stalenessLimitFor("jupiter")).toBe(180);
    expect(stalenessLimitFor("sim")).toBe(120);
    const fresh = oracleHealth({ base: "SOL", price: 55.9, prevPrice: 55.9, dailyVol: 0, source: "jupiter", publishedAt: Date.now() - 60_000 }, Date.now(), stalenessLimitFor("jupiter"));
    expect(fresh.stale).toBe(false);
    const stale = oracleHealth({ base: "SOL", price: 55.9, prevPrice: 55.9, dailyVol: 0, source: "jupiter", publishedAt: Date.now() - 240_000 }, Date.now(), stalenessLimitFor("jupiter"));
    expect(stale.stale).toBe(true);
  });
});
