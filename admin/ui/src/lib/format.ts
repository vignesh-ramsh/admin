import type { SchemaField } from "@/api/types";
import { refLabel } from "../data/refs";

/* Fixed "now" kept for the pages still on sample data; real pages use the clock (relativeTime). */
export const NOW = new Date("2026-12-06T10:30:00Z");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Date-only strings are calendar dates: never shift them through UTC. */
export function formatDate(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (!m) return v;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export function formatDateTime(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function relativeTime(v: string): string {
  const d = new Date(v).getTime();
  if (Number.isNaN(d)) return v;
  const s = Math.round((Date.now() - d) / 1000);
  const abs = Math.abs(s);
  const fmt = (n: number, u: string) => `${n} ${u}${n === 1 ? "" : "s"} ${s >= 0 ? "ago" : "from now"}`;
  if (abs < 60) return "just now";
  if (abs < 3600) return fmt(Math.round(abs / 60), "min");
  if (abs < 86400) return fmt(Math.round(abs / 3600), "hour");
  if (abs < 86400 * 30) return fmt(Math.round(abs / 86400), "day");
  if (abs < 86400 * 365) return fmt(Math.round(abs / (86400 * 30)), "month");
  return fmt(Math.round(abs / (86400 * 365)), "year");
}

export function formatNumber(v: number, decimals?: number): string {
  return new Intl.NumberFormat("en", decimals === undefined ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(v);
}

export function formatMoney(v: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);
  } catch {
    return formatNumber(v, 2);
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

/** Plain-text rendering of any value — for copy, tooltips, CSV. */
export function plainValue(f: SchemaField, v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  switch (f.type) {
    case "BOOLEAN": return v ? "Yes" : "No";
    case "DATE": return formatDate(String(v));
    case "DATETIME": return formatDateTime(String(v));
    case "REFERENCE": return refLabel(f, v) ?? "";
    case "JSON": case "MULTIFILE": return JSON.stringify(v);
    case "DECIMAL": return formatNumber(Number(v), f.scale ?? 2);
    case "TABLE": return `${v} rows`;
    default: return String(v);
  }
}

export function shortId(id: unknown): string {
  return String(id ?? "").slice(0, 8);
}

export function initials(name: string): string {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function plural(n: number, word: string, pluralWord = word + "s"): string {
  return `${formatNumber(n)} ${n === 1 ? word : pluralWord}`;
}
