"use client";

// LP / market-maker tab: inventory skew, adverse selection, hedge suggestions.

import type { LpResponse } from "@/lib/api-types";
import { fmtNum, fmtPct, fmtSignedUsd, fmtUsd, pnlColor } from "@/lib/format";
import { Badge, Card, EmptyState, Kpi, PnlCell } from "@/app/components/ui";

function SkewBar({ skew }: { skew: number }) {
  const pct = Math.min(100, Math.abs(skew) * 100);
  const long = skew >= 0;
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-1.5 w-24 rounded-full bg-slate-800">
        <div className={`absolute h-full rounded-full ${long ? "bg-emerald-500" : "bg-rose-500"}`} style={{ width: `${pct / 2}%`, left: long ? "50%" : `${50 - pct / 2}%` }} />
        <div className="absolute left-1/2 h-3 w-px -translate-y-0.5 bg-slate-600" />
      </div>
      <span className={`tabular text-xs ${long ? "text-emerald-400" : "text-rose-400"}`}>{(skew * 100).toFixed(0)}%</span>
    </div>
  );
}

export function LpView({ data }: { data: LpResponse | null }) {
  if (!data) return <div className="py-24 text-center text-sm text-slate-500">Loading LP risk…</div>;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Gross inventory" value={fmtUsd(data.totals.grossUsd)} sub={`${data.inventory.length} markets quoted`} />
        <Kpi
          label="Markout (adverse sel.)"
          value={fmtSignedUsd(data.totals.markoutUsd)}
          tone={data.totals.markoutUsd >= 0 ? "good" : "bad"}
          sub={`${data.totals.fills} recent fills`}
        />
        <Kpi label="Concentration" value={`${data.concentrationPct.toFixed(0)}%`} tone={data.concentrationPct > 45 ? "warn" : "neutral"} sub="largest market / total" />
        <Kpi label="Hedge suggestions" value={String(data.hedges.length)} tone="accent" sub="delta-neutralizing trades" />
        <Kpi label="Skewed markets" value={String(data.inventory.filter((r) => r.kind === "perp" && Math.abs(r.skew) > 0.6).length)} tone="warn" sub="|skew| > 60%" />
        <Kpi label="Prediction inventory" value={fmtUsd(data.inventory.filter((r) => r.kind === "prediction").reduce((a, r) => a + r.exposureUsd, 0))} tone="accent" sub="probability book" />
      </div>

      <Card
        title="Inventory & skew"
        subtitle="Net delta per market; prediction deltas computed via digital-option delta against the linked spot"
        right={<Badge tone="violet">MM book</Badge>}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2">Market</th>
                <th className="py-2">Type</th>
                <th className="py-2 text-right">Net delta</th>
                <th className="py-2">Skew</th>
                <th className="py-2 text-right">Exposure</th>
                <th className="py-2 text-right">Markout</th>
                <th className="py-2 text-right">Fills</th>
              </tr>
            </thead>
            <tbody>
              {data.inventory.map((r) => (
                <tr key={r.marketId} className="border-t border-slate-800/70">
                  <td className="py-2">
                    <div className="font-semibold text-slate-200">{r.symbol}</div>
                    {r.base && <div className="text-[10px] text-slate-500">linked: {r.base}</div>}
                  </td>
                  <td className="py-2">
                    <Badge tone={r.kind === "perp" ? "cyan" : "violet"}>{r.kind}</Badge>
                  </td>
                  <td className={`tabular py-2 text-right ${pnlColor(r.netDelta)}`}>
                    {fmtNum(r.netDelta, Math.abs(r.netDelta) < 10 ? 3 : 1)} {r.base ?? ""}
                  </td>
                  <td className="py-2">{r.kind === "perp" ? <SkewBar skew={r.skew} /> : <span className="tabular text-xs text-slate-500">{(r.skew * 100).toFixed(0)}% YES</span>}</td>
                  <td className="tabular py-2 text-right text-slate-300">{fmtUsd(r.exposureUsd)}</td>
                  <td className="py-2 text-right">
                    <PnlCell value={r.markoutUsd} />
                  </td>
                  <td className="tabular py-2 text-right text-slate-400">{r.fillCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Hedge suggestions" subtitle="Trade to neutralize aggregated net delta on the deepest venue" className="xl:col-span-2">
          {data.hedges.length === 0 ? (
            <EmptyState text="Book is delta-neutral — no hedges needed." />
          ) : (
            <ul className="grid gap-2 md:grid-cols-2">
              {data.hedges.map((h) => (
                <li key={h.base} className="rounded border border-slate-800 bg-slate-950/60 px-3 py-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">
                      <span className={h.action === "buy" ? "text-emerald-400" : "text-rose-400"}>{h.action.toUpperCase()}</span> {fmtNum(h.sizeBase, 1)} {h.base}
                    </span>
                    <Badge tone={h.action === "buy" ? "green" : "red"}>{fmtUsd(h.estNotionalUsd)}</Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">{h.reason}</p>
                  <p className="mt-1 text-[10px] text-slate-600">venue: {h.venue}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Recent fills" subtitle="Simulated tape flowing into the MM book">
          <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
            {data.recentFills.map((f) => {
              const adverse = (f.side === "long" || f.side === "YES" ? f.priceNow - f.fillPrice : f.fillPrice - f.priceNow) < 0;
              return (
                <div key={f.id} className="flex items-center justify-between rounded border border-slate-800/70 px-2.5 py-1.5 text-[11px]">
                  <div className="flex items-center gap-2">
                    <Badge tone={f.side === "long" || f.side === "YES" ? "green" : "red"}>{f.side}</Badge>
                    <span className="text-slate-300">{f.symbol}</span>
                  </div>
                  <div className="tabular text-right">
                    <div className="text-slate-400">
                      {fmtNum(f.qty, f.qty < 10 ? 3 : 0)} @ {fmtNum(f.fillPrice, f.kind === "prediction" ? 3 : 2)}
                    </div>
                    <div className={adverse ? "text-rose-400" : "text-emerald-400"}>
                      now {fmtNum(f.priceNow, f.kind === "prediction" ? 3 : 2)} {adverse ? "▼" : "▲"}
                    </div>
                  </div>
                </div>
              );
            })}
            {data.recentFills.length === 0 && <EmptyState text="No fills yet." />}
          </div>
        </Card>
      </div>

      <Card title="LP alerts" subtitle="Skew and adverse-selection rules">
        {data.alerts.length === 0 ? (
          <EmptyState text="Inventory within thresholds." />
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {data.alerts.map((a) => (
              <li key={a.id} className="flex items-start gap-2 rounded border border-slate-800 bg-slate-950/60 px-3 py-2">
                <span className={`mt-1 inline-block h-2 w-2 shrink-0 rounded-full ${a.severity === "critical" ? "bg-rose-400" : "bg-amber-400"}`} />
                <div>
                  <div className={`text-xs font-semibold ${a.severity === "critical" ? "text-rose-300" : "text-amber-300"}`}>{a.title}</div>
                  <div className="text-[11px] text-slate-500">{a.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
