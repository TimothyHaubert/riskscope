// Formatting helpers shared by server and client.

export function fmtUsd(v: number, digits = 0): string {
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}$${(abs / 1000).toFixed(1)}k`;
  return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}`;
}

export function fmtNum(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function fmtPct(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return "—";
  return `${v >= 0 ? "" : "-"}${Math.abs(v).toFixed(digits)}%`;
}

export function fmtSignedUsd(v: number, digits = 0): string {
  if (!Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : "-"}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}`;
}

export function fmtPrice(v: number): string {
  if (!Number.isFinite(v)) return "—";
  if (v >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (v >= 10) return v.toFixed(2);
  return v.toFixed(4);
}

export function pnlColor(v: number): string {
  if (!Number.isFinite(v) || Math.abs(v) < 1e-9) return "text-slate-400";
  return v > 0 ? "text-emerald-400" : "text-rose-400";
}

export function healthColor(hf: number): { text: string; bg: string; label: string } {
  if (!Number.isFinite(hf)) return { text: "text-slate-400", bg: "bg-slate-700", label: "NO DEBT" };
  if (hf < 1.1) return { text: "text-rose-400", bg: "bg-rose-500", label: "CRITICAL" };
  if (hf < 1.5) return { text: "text-amber-400", bg: "bg-amber-500", label: "WARN" };
  if (hf < 3) return { text: "text-sky-400", bg: "bg-sky-500", label: "HEALTHY" };
  return { text: "text-emerald-400", bg: "bg-emerald-500", label: "SAFE" };
}

export function timeAgo(ts: number, now: number): string {
  const s = Math.max(0, Math.floor((now - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

export function shortAddr(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 5)}…${addr.slice(-5)}` : addr;
}
