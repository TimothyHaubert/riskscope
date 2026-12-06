"use client";

import { useCallback, useEffect, useState } from "react";
import type { HealthResponse, LpResponse, MarketsResponse, PortfolioResponse, ProtocolResponse } from "@/lib/api-types";
import type { Alert } from "@/lib/types";
import { HeaderBar } from "@/app/components/HeaderBar";
import { TraderView } from "@/app/components/TraderView";
import { LpView } from "@/app/components/LpView";
import { ProtocolView } from "@/app/components/ProtocolView";
import { fmtPrice } from "@/lib/format";
import { Badge } from "@/app/components/ui";

type TabKey = "trader" | "lp" | "protocol";

const TABS: { key: TabKey; label: string; hint: string }[] = [
  { key: "trader", label: "Trader", hint: "liquidation, funding & stress" },
  { key: "lp", label: "LP / Market Maker", hint: "inventory skew & markouts" },
  { key: "protocol", label: "Protocol", hint: "OI, cascades & oracle health" },
];

const POLL_MS = 3000;

function usePolling<T>(url: string): T | null {
  const [data, setData] = useState<T | null>(null);
  const tick = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return;
      setData((await res.json()) as T);
    } catch {
      // keep last good data on transient errors
    }
  }, [url]);
  useEffect(() => {
    void tick();
    const id = setInterval(() => void tick(), POLL_MS);
    return () => clearInterval(id);
  }, [tick]);
  return data;
}

function MarketStrip({ markets }: { markets: MarketsResponse | null }) {
  if (!markets) return null;
  return (
    <div className="flex gap-2 overflow-x-auto pb-1">
      {markets.perp.map((m) => (
        <div key={m.id} className="flex shrink-0 items-center gap-2 rounded border border-slate-800 bg-slate-900/60 px-2.5 py-1.5">
          <span className="text-[11px] font-bold text-slate-200">{m.symbol}</span>
          <span className="tabular text-[11px] text-slate-400">${fmtPrice(m.price)}</span>
          <span className={`tabular text-[10px] ${m.changePct24h >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {m.changePct24h >= 0 ? "▲" : "▼"}
            {Math.abs(m.changePct24h).toFixed(1)}%
          </span>
          <span className="tabular text-[10px] text-slate-500">f {(m.fundingRate * 100).toFixed(3)}%</span>
        </div>
      ))}
      {markets.prediction.map((m) => (
        <div key={m.id} className="flex shrink-0 items-center gap-2 rounded border border-violet-900/60 bg-violet-950/20 px-2.5 py-1.5">
          <span className="max-w-[220px] truncate text-[11px] text-slate-300" title={m.question}>
            {m.question}
          </span>
          <span className="tabular text-[11px] font-bold text-violet-300">{(m.yesPrice * 100).toFixed(0)}% YES</span>
          <span className={`tabular text-[10px] ${m.changePct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {m.changePct >= 0 ? "▲" : "▼"}
            {Math.abs(m.changePct).toFixed(1)}pp
          </span>
        </div>
      ))}
    </div>
  );
}

export default function Home() {
  const [tab, setTab] = useState<TabKey>("trader");
  const health = usePolling<HealthResponse>("/api/health");
  const markets = usePolling<MarketsResponse>("/api/markets");
  const portfolio = usePolling<PortfolioResponse>("/api/portfolio");
  const lp = usePolling<LpResponse>("/api/lp");
  const protocol = usePolling<ProtocolResponse>("/api/protocol");
  const alerts = usePolling<{ alerts: Alert[] }>("/api/alerts");

  return (
    <div className="flex min-h-screen flex-col">
      <HeaderBar health={health} markets={markets} alerts={alerts?.alerts ?? [...(portfolio?.alerts ?? []), ...(lp?.alerts ?? []), ...(protocol?.alerts ?? [])]} />

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-4">
        <MarketStrip markets={markets} />

        <nav className="mt-4 flex gap-1 border-b border-slate-800">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`-mb-px border-b-2 px-4 py-2.5 text-left transition-colors ${
                tab === t.key ? "border-emerald-500 text-emerald-400" : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <div className="text-sm font-semibold">{t.label}</div>
              <div className="text-[10px] text-slate-500">{t.hint}</div>
            </button>
          ))}
          <div className="ml-auto hidden items-center pb-2 sm:flex">
            <Badge tone="slate">read-only risk analytics · no keys, no execution</Badge>
          </div>
        </nav>

        <div className="mt-4">
          {tab === "trader" && <TraderView data={portfolio} />}
          {tab === "lp" && <LpView data={lp} />}
          {tab === "protocol" && <ProtocolView data={protocol} markets={markets} />}
        </div>
      </main>

      <footer className="border-t border-slate-800 px-4 py-3">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            RiskScope — built for the Solana <span className="text-slate-400">Perps &amp; Prediction Markets</span> hackathon (Infrastructure · risk dashboards)
          </span>
          <span>
            Venue, portfolio and account data is <span className="text-amber-400">simulated</span> for the demo; prices stream live from Jupiter / Pyth, wallet audits hit real Solana RPC. Not
            financial advice.
          </span>
        </div>
      </footer>
    </div>
  );
}
