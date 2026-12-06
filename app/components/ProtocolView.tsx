"use client";

// Protocol tab: open interest, cascade simulator, oracle health, insurance fund.

import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MarketsResponse, ProtocolResponse } from "@/lib/api-types";
import { fmtNum, fmtPct, fmtPrice, fmtUsd } from "@/lib/format";
import { Badge, Card, Kpi, SourceBadge } from "@/app/components/ui";

function OiChart({ data }: { data: ProtocolResponse }) {
  const points = useMemo(
    () =>
      data.oiHistory.map((h) => ({
        t: h.t,
        long: h.long / 1e6,
        short: -h.short / 1e6,
        total: h.total / 1e6,
      })),
    [data.oiHistory],
  );
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="gLong" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34d399" stopOpacity={0.45} />
              <stop offset="100%" stopColor="#34d399" stopOpacity={0.05} />
            </linearGradient>
            <linearGradient id="gShort" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#fb7185" stopOpacity={0.45} />
              <stop offset="100%" stopColor="#fb7185" stopOpacity={0.05} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
            tick={{ fill: "#64748b", fontSize: 10 }}
            stroke="#334155"
          />
          <YAxis tick={{ fill: "#64748b", fontSize: 10 }} stroke="#334155" tickFormatter={(v: number) => `$${v}M`} width={52} />
          <Tooltip
            contentStyle={{ background: "#0f172a", border: "1px solid #334155", borderRadius: 6, fontSize: 11 }}
            labelFormatter={(t) => new Date(Number(t)).toLocaleTimeString("en-US")}
            formatter={((value: unknown, name: unknown) => [`$${Number(value).toFixed(2)}M`, name === "long" ? "Long OI" : "Short OI"]) as never}
          />
          <ReferenceLine y={0} stroke="#475569" />
          <Area dataKey="long" stroke="#34d399" strokeWidth={1.5} fill="url(#gLong)" />
          <Area dataKey="short" stroke="#fb7185" strokeWidth={1.5} fill="url(#gShort)" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function CascadePanel({ data, shock, setShock }: { data: ProtocolResponse; shock: number; setShock: (v: number) => void }) {
  const c = data.cascade;
  const grid = data.cascadeGrid;
  return (
    <Card
      title="Liquidation cascade simulator"
      subtitle={`Shock ${c.base} ${shock}% → iteratively liquidate underwater accounts, flows re-shock price`}
      right={<Badge tone={c.totalLiquidatedNotional > data.oi.totalOiUsd * 0.05 ? "amber" : "slate"}>×{c.cascadeMultiplier.toFixed(1)} amplification</Badge>}
    >
      <div className="mb-4 flex items-center gap-3">
        <input
          type="range"
          min={-40}
          max={40}
          step={1}
          value={shock}
          onChange={(e) => setShock(Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-700 accent-emerald-500"
        />
        <span className={`tabular w-16 text-right text-sm font-bold ${shock < 0 ? "text-rose-400" : "text-emerald-400"}`}>{shock > 0 ? `+${shock}%` : `${shock}%`}</span>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Liquidated notional" value={fmtUsd(c.totalLiquidatedNotional)} tone={c.totalLiquidatedNotional > 0 ? "bad" : "neutral"} sub={`${c.totalLiquidatedAccounts} accounts`} />
        <Kpi label="% of OI cleared" value={`${c.oiBefore > 0 ? ((100 * c.totalLiquidatedNotional) / c.oiBefore).toFixed(1) : "0"}%`} tone="warn" />
        <Kpi label="Price path" value={`$${fmtPrice(c.initialPrice)} → $${fmtPrice(c.finalPrice)}`} sub={`${c.rounds.length} cascade rounds`} />
        <Kpi label="Fees to insurance" value={fmtUsd(c.totalFeeToInsurance)} tone="accent" sub={`OI ${fmtUsd(c.oiBefore)} → ${fmtUsd(c.oiAfter)}`} />
      </div>

      {c.rounds.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-1.5">Round</th>
                <th className="py-1.5 text-right">Price</th>
                <th className="py-1.5 text-right">Accounts</th>
                <th className="py-1.5 text-right">Notional</th>
                <th className="py-1.5 text-right">Fee to insurance</th>
              </tr>
            </thead>
            <tbody>
              {c.rounds.map((r) => (
                <tr key={r.round} className="border-t border-slate-800/70">
                  <td className="py-1.5 font-semibold text-slate-300">#{r.round}</td>
                  <td className="tabular py-1.5 text-right text-slate-200">${fmtPrice(r.price)}</td>
                  <td className="tabular py-1.5 text-right text-rose-300">{r.liquidatedAccounts}</td>
                  <td className="tabular py-1.5 text-right text-slate-300">{fmtUsd(r.liquidatedNotional)}</td>
                  <td className="tabular py-1.5 text-right text-cyan-300">{fmtUsd(r.feeToInsurance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {c.rounds.length === 0 && <p className="mt-3 text-xs text-slate-500">No accounts go underwater at this shock level — book survives.</p>}

      <div className="mt-4 h-40">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={grid} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="shockPct" tick={{ fill: "#64748b", fontSize: 10 }} stroke="#334155" tickFormatter={(v: number) => `${v}%`} />
            <YAxis tick={{ fill: "#64748b", fontSize: 10 }} stroke="#334155" tickFormatter={(v: number) => `$${(v / 1e6).toFixed(1)}M`} width={52} />
            <Tooltip
              contentStyle={{ background: "#0f172a", border: "1px solid #334155", borderRadius: 6, fontSize: 11 }}
              formatter={((value: unknown, name: unknown) => (name === "notional" ? [fmtUsd(Number(value)), "Liquidated"] : [String(value), "Accounts"])) as never}
            />
            <Bar dataKey="notional" fill="#f43f5e" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

export function ProtocolView({ data, markets }: { data: ProtocolResponse | null; markets: MarketsResponse | null }) {
  const [shock, setShock] = useState(-10);
  if (!data) return <div className="py-24 text-center text-sm text-slate-500">Loading protocol risk…</div>;
  const oi = data.oi;
  const ins = data.insurance;
  const coveragePct = Math.min(100, ins.coverageRatio * 25); // 4x = full bar

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Open interest" value={fmtUsd(oi.totalOiUsd)} sub={`long ${fmtUsd(oi.longOiUsd)}`} />
        <Kpi label="Long / short OI" value={oi.longShortRatio.toFixed(2)} tone={oi.longShortRatio > 1.3 ? "warn" : "neutral"} sub={`short ${fmtUsd(oi.shortOiUsd)}`} />
        <Kpi label="Avg funding (8h)" value={`${(oi.avgFunding * 100).toFixed(3)}%`} tone={oi.avgFunding > 0.0003 ? "warn" : "neutral"} sub="OI-weighted across venues" />
        <Kpi label="Stablecoin price" value={data.stablePrice.toFixed(4)} tone={Math.abs(data.stablePrice - 1) > 0.005 ? "bad" : "good"} sub="depeg band ±0.5%" />
        <Kpi
          label="Insurance fund"
          value={fmtUsd(ins.balance)}
          tone={ins.coverageRatio < 2 ? "bad" : ins.coverageRatio < 4 ? "warn" : "good"}
          sub={`covers worst cascade ${ins.coverageRatio.toFixed(1)}×`}
        />
        <Kpi label="Survivable shock" value={`${ins.survivableShockPct}%`} tone="accent" sub="before fund depletion" />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          title="Open interest — long vs short"
          subtitle="Across all simulated perp venues (24h seeded history + live)"
          className="xl:col-span-2"
          right={<Badge tone={oi.longShortRatio > 1.3 ? "amber" : "cyan"}>{oi.longShortRatio > 1.3 ? "long-skewed" : "balanced"}</Badge>}
        >
          <OiChart data={data} />
        </Card>

        <Card title="Oracle health" subtitle="Price feed quality — provider, staleness & confidence" right={<SourceBadge status={data.oracle[0]?.source ?? "sim"} label={data.oracle[0]?.source === "jupiter" ? "JUP" : data.oracle[0]?.source === "pyth" ? "PYTH" : "SIM"} />}>
          <ul className="space-y-2">
            {data.oracle.map((o) => (
              <li key={o.base} className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/60 px-3 py-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    {o.base} <Badge tone={o.source === "pyth" || o.source === "jupiter" ? "green" : "amber"}>{o.source === "jupiter" ? "live·jupiter" : o.source === "pyth" ? "live·pyth" : "sim"}</Badge>
                  </div>
                  <div className="tabular mt-0.5 text-[10px] text-slate-500">
                    ${fmtPrice(o.price)} · conf {o.confPct !== undefined ? `${o.confPct.toFixed(3)}%` : "n/a"} · age {o.ageSeconds !== undefined ? `${o.ageSeconds.toFixed(0)}s` : "live-stream"}
                  </div>
                </div>
                <Badge tone={o.stale ? "red" : "green"}>{o.stale ? "STALE" : "FRESH"}</Badge>
              </li>
            ))}
            <li className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/60 px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-slate-200">USDC (sim)</div>
                <div className="tabular mt-0.5 text-[10px] text-slate-500">depeg monitor · band 0.995–1.005</div>
              </div>
              <span className={`tabular text-sm font-bold ${Math.abs(data.stablePrice - 1) > 0.005 ? "text-rose-400" : "text-emerald-400"}`}>{data.stablePrice.toFixed(4)}</span>
            </li>
          </ul>
          <div className="mt-3">
            <div className="mb-1 flex justify-between text-[10px] text-slate-500">
              <span>insurance coverage vs worst cascade</span>
              <span className="tabular">{ins.coverageRatio.toFixed(1)}×</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div className={`h-full rounded-full ${ins.coverageRatio < 2 ? "bg-rose-500" : ins.coverageRatio < 4 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${coveragePct}%` }} />
            </div>
            <p className="tabular mt-1 text-[10px] text-slate-600">
              fund {fmtUsd(ins.balance)} · worst modeled loss {fmtUsd(ins.worstCascadeLoss)}
            </p>
          </div>
        </Card>
      </div>

      <CascadePanel data={data} shock={shock} setShock={setShock} />

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Accounts closest to liquidation" subtitle="Ranked by health factor at current marks (simulated book)" className="xl:col-span-2">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2">Account</th>
                  <th className="py-2">Venue</th>
                  <th className="py-2">Market</th>
                  <th className="py-2">Side</th>
                  <th className="py-2 text-right">Size</th>
                  <th className="py-2 text-right">Notional</th>
                  <th className="py-2 text-right">Equity</th>
                  <th className="py-2 text-right">Health</th>
                </tr>
              </thead>
              <tbody>
                {data.topAtRisk.map((a) => (
                  <tr key={a.id} className="border-t border-slate-800/70">
                    <td className="tabular py-2 text-slate-400">{a.id}</td>
                    <td className="py-2 text-slate-400">{a.venue}</td>
                    <td className="py-2 font-semibold text-slate-200">{a.base}-PERP</td>
                    <td className="py-2">
                      <Badge tone={a.side === "long" ? "green" : "red"}>{a.side}</Badge>
                    </td>
                    <td className="tabular py-2 text-right text-slate-300">{fmtNum(a.size, a.size < 10 ? 3 : 0)}</td>
                    <td className="tabular py-2 text-right text-slate-300">{fmtUsd(a.notional)}</td>
                    <td className="tabular py-2 text-right text-slate-300">{fmtUsd(a.equity)}</td>
                    <td className={`tabular py-2 text-right font-bold ${a.healthFactor < 1.1 ? "text-rose-400" : a.healthFactor < 1.5 ? "text-amber-400" : "text-slate-300"}`}>
                      {Number.isFinite(a.healthFactor) ? a.healthFactor.toFixed(2) : "∞"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Protocol alerts" subtitle="Oracle, depeg, cascade and insurance rules">
          <ul className="space-y-2">
            {data.alerts.length === 0 && <li className="py-4 text-center text-xs text-slate-500">All protocol metrics within thresholds.</li>}
            {data.alerts.map((a) => (
              <li key={a.id} className="flex items-start gap-2 rounded border border-slate-800 bg-slate-950/60 px-3 py-2">
                <span className={`mt-1 inline-block h-2 w-2 shrink-0 rounded-full ${a.severity === "critical" ? "bg-rose-400" : a.severity === "warn" ? "bg-amber-400" : "bg-sky-400"}`} />
                <div>
                  <div className={`text-xs font-semibold ${a.severity === "critical" ? "text-rose-300" : a.severity === "warn" ? "text-amber-300" : "text-sky-300"}`}>{a.title}</div>
                  <div className="text-[11px] text-slate-500">{a.detail}</div>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[10px] text-slate-600">Account book: 240 simulated accounts · liquidation fee bleeds to insurance fund · impact model k·notional/depth</p>
        </Card>
      </div>
    </div>
  );
}
