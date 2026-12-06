"use client";

// Top bar: brand, live prices strip, data-source badges, alert ticker.

import type { HealthResponse, MarketsResponse } from "@/lib/api-types";
import type { Alert } from "@/lib/types";
import { fmtPrice, fmtPct } from "@/lib/format";
import { SourceBadge } from "@/app/components/ui";

export function HeaderBar({ health, markets, alerts }: { health: HealthResponse | null; markets: MarketsResponse | null; alerts: Alert[] }) {
  const prices: { base: string; price: number; change: number; hist: number[] }[] = markets
    ? Object.keys(markets.prices)
        .filter((b) => ["SOL", "BTC", "ETH"].includes(b))
        .map((base) => {
          const m = markets.perp.find((x) => x.base === base);
          return { base, price: markets.prices[base], change: m?.changePct24h ?? 0, hist: [] as number[] };
        })
    : [];

  const tickerItems = alerts.length > 0 ? alerts : [];

  // Price badge reflects the active provider: green when live (PYTH/JUP),
  // amber SIM when the engine never reached a live feed, red when a live feed
  // has dropped and prices are last-known prints.
  const priceBadge = (() => {
    const feed = health?.prices;
    if (feed?.status === "live") return { status: "live", label: feed.source === "pyth" ? "PYTH" : "JUP" };
    const anyLive = Object.values(health?.engine.assets ?? {}).some((a) => a.source !== "sim");
    return anyLive ? { status: "unavailable", label: "PRICES" } : { status: "sim", label: "SIM" };
  })();

  return (
    <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded bg-gradient-to-br from-emerald-500 to-cyan-600 text-sm font-black text-slate-950">RS</div>
          <div>
            <div className="text-sm font-bold tracking-wide text-slate-100">
              RiskScope <span className="font-normal text-slate-500">/ risk terminal</span>
            </div>
            <div className="text-[10px] text-slate-500">Perps + Prediction Markets · Solana</div>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {prices.map((p) => (
            <div key={p.base} className="flex items-baseline gap-2">
              <span className="text-[11px] font-semibold text-slate-400">{p.base}</span>
              <span className="tabular text-sm text-slate-100">${fmtPrice(p.price)}</span>
              <span className={`tabular text-[11px] ${p.change >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{fmtPct(p.change)}</span>
            </div>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <SourceBadge status={health?.solanaRpc.status ?? "off"} label="RPC" />
          <SourceBadge status={priceBadge.status} label={priceBadge.label} />
          <SourceBadge status={health ? "live" : "off"} label="ENGINE" />
          {health && <span className="tabular hidden text-[10px] text-slate-500 sm:inline">tick {health.engine.tick}</span>}
        </div>
      </div>

      {tickerItems.length > 0 && (
        <div className="overflow-hidden border-t border-slate-800/70 bg-slate-900/50">
          <div className="ticker-track py-1.5">
            {[...tickerItems, ...tickerItems].map((a, i) => (
              <span key={`${a.id}-${i}`} className="mx-6 inline-flex items-center gap-2 text-[11px]">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    a.severity === "critical" ? "bg-rose-400" : a.severity === "warn" ? "bg-amber-400" : "bg-sky-400"
                  }`}
                />
                <span className={a.severity === "critical" ? "text-rose-300" : a.severity === "warn" ? "text-amber-300" : "text-sky-300"}>{a.title}</span>
                <span className="text-slate-500">{a.detail}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </header>
  );
}
