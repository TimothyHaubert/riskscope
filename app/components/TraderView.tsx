"use client";

// Trader tab: account risk cockpit across all perp venues + prediction markets.

import { useState } from "react";
import type { PortfolioResponse, WalletResponse } from "@/lib/api-types";
import type { Alert } from "@/lib/types";
import { fmtNum, fmtPct, fmtPrice, fmtSignedUsd, fmtUsd, pnlColor } from "@/lib/format";
import { Badge, Card, EmptyState, HealthBar, Kpi, PnlCell, SourceBadge } from "@/app/components/ui";

function LiquidationBar({ dist }: { dist: number }) {
  if (!Number.isFinite(dist)) return <span className="tabular text-xs text-slate-500">∞</span>;
  const pct = Math.min(100, Math.max(2, (Math.min(dist, 40) / 40) * 100));
  const color = dist < 5 ? "bg-rose-500" : dist < 15 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-800">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`tabular text-xs ${dist < 5 ? "text-rose-400" : dist < 15 ? "text-amber-400" : "text-slate-300"}`}>{fmtPct(dist, 1)}</span>
    </div>
  );
}

function WalletAudit() {
  const [address, setAddress] = useState("");
  const [result, setResult] = useState<WalletResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function lookup() {
    if (!address.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/solana/wallet?address=${encodeURIComponent(address.trim())}`);
      const body = (await res.json()) as WalletResponse;
      if (!res.ok) {
        setError(body.error === "invalid Solana address" ? "Invalid Solana address." : "RPC unavailable — try again shortly.");
        setResult(null);
      } else {
        setResult(body);
      }
    } catch {
      setError("Network error while querying RPC.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card title="On-chain wallet audit" subtitle="Real Solana mainnet RPC read — balances of any address" right={<SourceBadge status={result ? "live" : "sim"} label="RPC" />}>
      <div className="flex gap-2">
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && lookup()}
          placeholder="Paste any Solana address (mainnet)"
          className="tabular w-full rounded border border-slate-700 bg-slate-950/80 px-3 py-2 text-xs text-slate-200 outline-none placeholder:text-slate-600 focus:border-emerald-600"
        />
        <button
          onClick={lookup}
          disabled={loading}
          className="whitespace-nowrap rounded bg-emerald-600 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-500 disabled:opacity-50"
        >
          {loading ? "Reading…" : "Audit"}
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
      {result && (
        <div className="mt-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="tabular text-slate-400">{result.address}</span>
            <Badge tone={result.cached ? "slate" : "green"}>{result.cached ? "cached" : "fresh"}</Badge>
            <span className="tabular text-slate-500">slot {result.slot.toLocaleString()} · {result.latencyMs}ms</span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-slate-500">SOL balance</span>
            <span className="tabular text-base font-semibold text-slate-100">{fmtNum(result.solBalance, 4)} SOL</span>
          </div>
          {result.tokenAccounts.length > 0 ? (
            <div className="max-h-40 overflow-y-auto rounded border border-slate-800">
              <table className="w-full text-left">
                <thead className="bg-slate-900/80 text-[10px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-1.5">Mint</th>
                    <th className="px-3 py-1.5 text-right">Amount</th>
                    <th className="px-3 py-1.5 text-right">Decimals</th>
                  </tr>
                </thead>
                <tbody>
                  {result.tokenAccounts.map((t) => (
                    <tr key={t.mint} className="border-t border-slate-800/70">
                      <td className="tabular px-3 py-1.5 text-slate-400">{t.mint.slice(0, 10)}…{t.mint.slice(-6)}</td>
                      <td className="tabular px-3 py-1.5 text-right text-slate-200">{fmtNum(t.amount, Math.min(6, t.decimals))}</td>
                      <td className="tabular px-3 py-1.5 text-right text-slate-500">{t.decimals}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-slate-500">No SPL token accounts with balances.</p>
          )}
        </div>
      )}
    </Card>
  );
}

function StressHeatmap({ data }: { data: PortfolioResponse }) {
  const bases = Array.from(new Set(data.stressGrid.map((c) => c.base)));
  const shocks = data.stressShocks;
  const worst = Math.min(...data.stressGrid.map((c) => c.portfolioPnl));
  const best = Math.max(...data.stressGrid.map((c) => c.portfolioPnl));
  const intensity = (v: number) => {
    if (v >= 0) return "bg-emerald-950/60 text-emerald-400";
    const t = worst < 0 ? Math.abs(v / worst) : 0;
    if (t > 0.66) return "bg-rose-800/70 text-rose-100";
    if (t > 0.33) return "bg-rose-900/60 text-rose-300";
    return "bg-rose-950/70 text-rose-400";
  };
  void best;
  return (
    <Card title="Stress test grid" subtitle="Portfolio PnL under single-asset price shocks (predictions re-priced via implied-probability shift)">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-slate-500">
              <th className="py-1.5 text-left font-medium">Shock</th>
              {shocks.map((s) => (
                <th key={s} className="px-1 py-1.5 text-right font-medium">{s > 0 ? `+${s}%` : `${s}%`}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bases.map((b) => (
              <tr key={b}>
                <td className="py-1.5 font-semibold text-slate-300">{b}</td>
                {shocks.map((s) => {
                  const cell = data.stressGrid.find((c) => c.base === b && c.shockPct === s);
                  return (
                    <td key={s} className="px-1 py-1">
                      <div
                        className={`tabular rounded px-1.5 py-1 text-right ${cell ? intensity(cell.portfolioPnl) : "text-slate-600"}`}
                        title={cell ? `equity after ${fmtUsd(cell.equityAfter)} · health ${Number.isFinite(cell.healthAfter) ? cell.healthAfter.toFixed(2) : "∞"}${cell.liquidating ? " · LIQUIDATING" : ""}` : ""}
                      >
                        {cell ? fmtSignedUsd(cell.portfolioPnl) : "—"}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.worstStress && (
        <p className="mt-3 text-[11px] text-slate-500">
          Worst scenario: <span className="text-rose-300">{data.worstStress.shockPct}% {data.worstStress.base}</span> →{" "}
          <span className="tabular text-rose-300">{fmtSignedUsd(data.worstStress.portfolioPnl)}</span> (health{" "}
          {Number.isFinite(data.worstStress.healthAfter) ? data.worstStress.healthAfter.toFixed(2) : "∞"})
          {data.worstStress.liquidating && <span className="ml-1 font-semibold text-rose-400">· would liquidate</span>}
        </p>
      )}
    </Card>
  );
}

function AlertsCard({ alerts }: { alerts: Alert[] }) {
  return (
    <Card title="Risk alerts" subtitle="Rule engine over live portfolio state">
      {alerts.length === 0 ? (
        <EmptyState text="No active trader alerts — book is within thresholds." />
      ) : (
        <ul className="space-y-2">
          {alerts.slice(0, 6).map((a) => (
            <li key={a.id} className="flex items-start gap-2 rounded border border-slate-800 bg-slate-950/60 px-3 py-2">
              <span
                className={`mt-1 inline-block h-2 w-2 shrink-0 rounded-full ${
                  a.severity === "critical" ? "bg-rose-400" : a.severity === "warn" ? "bg-amber-400" : "bg-sky-400"
                }`}
              />
              <div>
                <div className={`text-xs font-semibold ${a.severity === "critical" ? "text-rose-300" : a.severity === "warn" ? "text-amber-300" : "text-sky-300"}`}>{a.title}</div>
                <div className="text-[11px] text-slate-500">{a.detail}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function TraderView({ data }: { data: PortfolioResponse | null }) {
  if (!data) return <div className="py-24 text-center text-sm text-slate-500">Loading trader risk…</div>;
  const hf = data.healthFactor;
  const fundingTone = Math.abs(data.fundingDaily) / Math.max(data.equity, 1) > 0.005 ? "warn" : "neutral";

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Account equity" value={fmtUsd(data.equity)} sub={`free collateral ${fmtUsd(data.collateral)}`} />
        <Kpi
          label="Unrealized PnL"
          value={fmtSignedUsd(data.unrealizedPnl)}
          tone={data.unrealizedPnl >= 0 ? "good" : "bad"}
          sub={`risk equity ${fmtUsd(data.riskEquity)}`}
        />
        <Kpi
          label="Portfolio health"
          value={Number.isFinite(hf) ? hf.toFixed(2) : "∞"}
          tone={hf < 1.1 ? "bad" : hf < 1.5 ? "warn" : "good"}
          sub={`maintenance req ${fmtUsd(data.maintenanceRequirement)}`}
        />
        <Kpi label="Gross exposure" value={fmtUsd(data.grossExposure)} sub={`net ${fmtSignedUsd(data.netExposure)}`} />
        <Kpi label="VaR 95 / 99 (1d)" value={`${fmtUsd(data.var95)} / ${fmtUsd(data.var99)}`} tone="accent" sub={`daily vol ${(data.portfolioVolDaily * 100).toFixed(1)}%`} />
        <Kpi
          label="Funding burn / day"
          value={fmtSignedUsd(data.fundingDaily)}
          tone={fundingTone === "warn" ? "warn" : data.fundingDaily >= 0 ? "good" : "bad"}
          sub={data.fundingDaily < 0 ? "net payer across venues" : "net receiver"}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          title="Perpetual positions"
          subtitle={`${data.wallet} · 3 venues · unified margin view`}
          className="xl:col-span-2"
          right={<Badge tone="violet">{data.perpRows.length} positions</Badge>}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2">Market</th>
                  <th className="py-2">Side</th>
                  <th className="py-2 text-right">Size</th>
                  <th className="py-2 text-right">Entry</th>
                  <th className="py-2 text-right">Mark</th>
                  <th className="py-2 text-right">Liq price</th>
                  <th className="py-2 text-right">Liq dist</th>
                  <th className="py-2 text-right">PnL</th>
                  <th className="py-2 text-right">Funding/day</th>
                  <th className="py-2">Health</th>
                </tr>
              </thead>
              <tbody>
                {data.perpRows.map((r) => (
                  <tr key={r.position.id} className="border-t border-slate-800/70">
                    <td className="py-2">
                      <div className="font-semibold text-slate-200">{r.position.symbol}</div>
                      <div className="text-[10px] text-slate-500">
                        {r.position.venue} · {r.position.mode}
                      </div>
                    </td>
                    <td className="py-2">
                      <Badge tone={r.position.side === "long" ? "green" : "red"}>{r.position.side}</Badge>
                      <span className="tabular ml-1.5 text-[10px] text-slate-500">{r.position.leverage}x</span>
                    </td>
                    <td className="tabular py-2 text-right text-slate-300">{fmtNum(r.position.size, r.position.size < 10 ? 3 : 0)}</td>
                    <td className="tabular py-2 text-right text-slate-400">${fmtPrice(r.position.entryPrice)}</td>
                    <td className="tabular py-2 text-right text-slate-200">${fmtPrice(r.markPrice)}</td>
                    <td className="tabular py-2 text-right text-rose-300">{r.liquidationPrice !== null ? `$${fmtPrice(r.liquidationPrice)}` : "—"}</td>
                    <td className="py-2 text-right">
                      <LiquidationBar dist={r.liqDistancePct} />
                    </td>
                    <td className="py-2 text-right">
                      <PnlCell value={r.unrealizedPnl} />
                    </td>
                    <td className="py-2 text-right">
                      <PnlCell value={r.fundingDaily} />
                    </td>
                    <td className="py-2">
                      <HealthBar hf={r.healthFactor} compact />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Venue accounts" subtitle="Margining mode per venue" right={<Badge>3 venues</Badge>}>
          <ul className="space-y-2.5">
            {data.venues.map((v) => (
              <li key={v.venue} className="rounded border border-slate-800 bg-slate-950/60 px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">{v.venue}</span>
                  <Badge tone={v.margining === "cross" ? "cyan" : "violet"}>{v.margining}</Badge>
                </div>
                <div className="tabular mt-1.5 grid grid-cols-3 gap-2 text-[11px] text-slate-400">
                  <div>
                    <div className="text-[9px] uppercase text-slate-600">equity</div>
                    <div className="text-slate-200">{fmtUsd(v.equity)}</div>
                  </div>
                  <div>
                    <div className="text-[9px] uppercase text-slate-600">notional</div>
                    <div className="text-slate-200">{fmtUsd(v.grossNotional)}</div>
                  </div>
                  <div>
                    <div className="text-[9px] uppercase text-slate-600">health</div>
                    <HealthBar hf={v.healthFactor} compact />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          title="Prediction market positions"
          subtitle="Forecast Markets · bounded payoff (max gain / max loss)"
          className="xl:col-span-2"
          right={<Badge tone="violet">{data.predictionRows.length} positions</Badge>}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2">Market</th>
                  <th className="py-2">Side</th>
                  <th className="py-2 text-right">Shares</th>
                  <th className="py-2 text-right">Cost</th>
                  <th className="py-2 text-right">Mark</th>
                  <th className="py-2 text-right">Value</th>
                  <th className="py-2 text-right">PnL</th>
                  <th className="py-2 text-right">Max gain / loss</th>
                  <th className="py-2 text-right">Resolves</th>
                </tr>
              </thead>
              <tbody>
                {data.predictionRows.map((r) => (
                  <tr key={r.position.id} className="border-t border-slate-800/70">
                    <td className="max-w-[240px] py-2">
                      <div className="truncate font-medium text-slate-200" title={r.position.question}>{r.position.question}</div>
                      <div className="text-[10px] text-slate-500">{r.market.category} · ±{fmtUsd(r.probMove1pp)} per 1pp</div>
                    </td>
                    <td className="py-2">
                      <Badge tone={r.position.side === "YES" ? "green" : "red"}>{r.position.side}</Badge>
                    </td>
                    <td className="tabular py-2 text-right text-slate-300">{fmtNum(r.position.shares, 0)}</td>
                    <td className="tabular py-2 text-right text-slate-400">{fmtNum(r.position.avgPrice, 3)}</td>
                    <td className="tabular py-2 text-right text-slate-200">{fmtNum(r.markPrice, 3)}</td>
                    <td className="tabular py-2 text-right text-slate-200">{fmtUsd(r.marketValue)}</td>
                    <td className="py-2 text-right">
                      <PnlCell value={r.unrealizedPnl} />
                    </td>
                    <td className="tabular py-2 text-right">
                      <span className="text-emerald-400">+{fmtUsd(r.maxProfit)}</span>
                      <span className="text-slate-600"> / </span>
                      <span className="text-rose-400">{fmtSignedUsd(r.maxLoss)}</span>
                    </td>
                    <td className="tabular py-2 text-right text-slate-400">
                      {r.hoursToResolution > 48 ? `${Math.round(r.hoursToResolution / 24)}d` : `${Math.round(r.hoursToResolution)}h`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <AlertsCard alerts={data.alerts} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <StressHeatmap data={data} />
        </div>
        <WalletAudit />
      </div>
    </div>
  );
}
