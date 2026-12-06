"use client";

// Shared UI primitives for the RiskScope terminal.

import type { ReactNode } from "react";
import { healthColor, pnlColor } from "@/lib/format";

export function Card({ title, subtitle, right, children, className = "" }: { title?: string; subtitle?: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-slate-800 bg-slate-900/60 backdrop-blur-sm ${className}`}>
      {(title || right) && (
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
          <div>
            {title && <h2 className="text-[13px] font-semibold tracking-wide text-slate-300 uppercase">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Kpi({
  label,
  value,
  sub,
  tone = "neutral",
  className = "",
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "neutral" | "good" | "bad" | "warn" | "accent";
  className?: string;
}) {
  const toneClass =
    tone === "good" ? "text-emerald-400" : tone === "bad" ? "text-rose-400" : tone === "warn" ? "text-amber-400" : tone === "accent" ? "text-cyan-300" : "text-slate-100";
  return (
    <div className={`rounded-lg border border-slate-800 bg-slate-900/60 px-4 py-3 ${className}`}>
      <div className="text-[10px] font-medium uppercase tracking-widest text-slate-500">{label}</div>
      <div className={`tabular mt-1 text-xl font-semibold ${toneClass}`}>{value}</div>
      {sub && <div className="tabular mt-0.5 text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
}

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "green" | "red" | "amber" | "cyan" | "violet" }) {
  const map: Record<string, string> = {
    slate: "border-slate-700 bg-slate-800/70 text-slate-300",
    green: "border-emerald-800 bg-emerald-950/60 text-emerald-400",
    red: "border-rose-900 bg-rose-950/60 text-rose-400",
    amber: "border-amber-900 bg-amber-950/60 text-amber-400",
    cyan: "border-cyan-900 bg-cyan-950/60 text-cyan-300",
    violet: "border-violet-900 bg-violet-950/60 text-violet-300",
  };
  return <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${map[tone]}`}>{children}</span>;
}

export function HealthBar({ hf, compact = false }: { hf: number; compact?: boolean }) {
  const { text, bg, label } = healthColor(hf);
  const pct = Number.isFinite(hf) ? Math.min(100, Math.max(3, (Math.min(hf, 6) / 6) * 100)) : 100;
  return (
    <div className={compact ? "flex items-center gap-2" : ""}>
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-800">
        <div className={`h-full rounded-full ${bg}`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`tabular text-xs font-semibold ${text}`}>{Number.isFinite(hf) ? hf.toFixed(2) : "∞"}</span>
      {!compact && <span className={`text-[10px] ${text}`}>{label}</span>}
    </div>
  );
}

export function PnlCell({ value, digits = 0, suffix = "" }: { value: number; digits?: number; suffix?: string }) {
  return (
    <span className={`tabular ${pnlColor(value)}`}>
      {value >= 0 ? "+" : "-"}${Math.abs(value).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}
      {suffix}
    </span>
  );
}

export function Sparkline({ points, up, width = 72, height = 22 }: { points: number[]; up: boolean; width?: number; height?: number }) {
  if (points.length < 2) return <svg width={width} height={height} />;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = width / (points.length - 1);
  const coords = points.map((p, i) => `${(i * step).toFixed(1)},${(height - ((p - min) / span) * (height - 4) - 2).toFixed(1)}`);
  const color = up ? "#34d399" : "#fb7185";
  return (
    <svg width={width} height={height} className="overflow-visible">
      <polyline points={coords.join(" ")} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function SourceBadge({ status, label }: { status: string; label: string }) {
  const tone = status === "live" ? "green" : status === "sim" ? "amber" : "red";
  return (
    <Badge tone={tone as "green" | "amber" | "red"}>
      <span className={`inline-block h-1.5 w-1.5 rounded-full ${status === "live" ? "bg-emerald-400 live-dot" : status === "sim" ? "bg-amber-400" : "bg-rose-400"}`} />
      {label} {status === "live" ? "LIVE" : status === "sim" ? "SIM" : "OFF"}
    </Badge>
  );
}

export function EmptyState({ text }: { text: string }) {
  return <p className="py-6 text-center text-xs text-slate-500">{text}</p>;
}
