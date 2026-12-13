import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { settings } from "@/api/endpoints";
import { keys } from "@/api/query";
import type { SettingApplies, SettingEntry } from "@/api/types";
import { formatBytes, formatNumber, plural } from "../lib/format";

/* What the Settings page knows about a setting beyond what the server sends: the group its key belongs to, the
   value in effect, and how to say a number the human way. The server stores every value as text. */

export function useSettings() {
  return useQuery({ queryKey: keys.settings, queryFn: settings.list, staleTime: 15_000 });
}

export function useInvalidateSettings() {
  const qc = useQueryClient();
  return useCallback(() => qc.invalidateQueries({ queryKey: keys.settings }), [qc]);
}

export type SettingType = "str" | "int" | "float" | "bool";
export const typeOf = (s: Pick<SettingEntry, "type">): SettingType => s.type ?? "str";
export const groupOf = (key: string) => key.split("_")[0];

const TRUE = new Set(["true", "1", "yes", "on"]);
/** A value in one spelling per meaning, so "1" and "true" compare equal. */
export const norm = (s: Pick<SettingEntry, "type">, raw: string) => (typeOf(s) === "bool" ? (TRUE.has(raw.trim().toLowerCase()) ? "true" : "false") : raw.trim());
export const defaultText = (s: SettingEntry) => (s.default === null || s.default === undefined ? "" : String(s.default));
/** The default as a person reads it; a key the code never gave one has none. */
export const defaultLabel = (s: SettingEntry) => (s.default === null || s.default === undefined ? "none" : show(s, defaultText(s)));
/** The value in force: what was set, else the default from the code. */
export const effective = (s: SettingEntry) => (s.value !== null ? s.value : defaultText(s));
/** Set to something other than the default. */
export const isChanged = (s: SettingEntry) => s.value !== null && norm(s, s.value) !== norm(s, defaultText(s));

const UNITS: [RegExp, string][] = [[/_bytes$/, "bytes"], [/_mb$/, "MB"], [/_(seconds|secs)$/, "seconds"], [/_ms$/, "ms"], [/_minutes$/, "minutes"], [/_hours$/, "hours"], [/_days$/, "days"]];
/** The unit a key's name ends in, if it says one (`filer_purge_after_days`). */
export const unitOf = (key: string) => UNITS.find(([re]) => re.test(key))?.[1];

/** "26214400 bytes" is honest but unreadable: the same number the human way, when that helps. */
export function friendly(s: SettingEntry, raw: string): string | null {
  const n = Number(raw);
  if (raw.trim() === "" || Number.isNaN(n) || (typeOf(s) !== "int" && typeOf(s) !== "float")) return null;
  const unit = unitOf(s.key);
  if (unit === "bytes") return formatBytes(n);
  if (unit === "ms" && n >= 1000) return `${formatNumber(n / 1000)} seconds`;
  if (unit === "seconds" && n >= 120) return n >= 7200 ? `${formatNumber(Math.round((n / 3600) * 10) / 10)} hours` : `${formatNumber(Math.round((n / 60) * 10) / 10)} minutes`;
  if (unit === "hours" && n >= 48) return `${formatNumber(Math.round((n / 24) * 10) / 10)} days`;
  if (unit === "minutes" && n >= 120) return `${formatNumber(Math.round((n / 60) * 10) / 10)} hours`;
  return null;
}

export function show(s: SettingEntry, raw: string): string {
  if (typeOf(s) === "bool") return norm(s, raw) === "true" ? "On" : "Off";
  if (raw === "") return "(empty)";
  const n = Number(raw);
  if ((typeOf(s) === "int" || typeOf(s) === "float") && !Number.isNaN(n)) {
    const unit = unitOf(s.key);
    return `${formatNumber(n)}${unit && unit !== "bytes" ? ` ${unit}` : unit === "bytes" ? " bytes" : ""}`;
  }
  return raw;
}

/** A client-side look at what is typed; the server has the last word and its reason is shown. */
export function problem(s: Pick<SettingEntry, "type">, v: string): string | null {
  const t = typeOf(s);
  if (t === "int") return /^-?\d+$/.test(v.trim()) ? null : "A whole number.";
  if (t === "float") return v.trim() !== "" && !Number.isNaN(Number(v)) ? null : "A number.";
  return null;
}

export const cliSet = (key: string, v = "<value>") => `arc settings set ${key} ${/\s/.test(v) ? JSON.stringify(v) : v}`;

/* When a saved change is used: the server's `applies` label. A server older than the labels sends none, and then the
   page says nothing about it rather than guess. */
export const APPLIES: Record<SettingApplies, { badge: string; label: string; hint: string }> = {
  live: { badge: "live", label: "Right away", hint: "Every running process uses a saved change within a second." },
  restart: {
    badge: "restart",
    label: "After a restart",
    hint: "Read once, when ARC starts. A saved change is used after a restart (arc restart on the server); until then the running processes keep the value they started with.",
  },
  deploy: {
    badge: "deploy",
    label: "At the next deploy",
    hint: "Read by arc deploy, which writes it into the server's configuration. A saved change is used the next time it runs.",
  },
};
export const appliesOf = (s: Pick<SettingEntry, "applies">): SettingApplies | null => (s.applies && s.applies in APPLIES ? s.applies : null);
export const isWaiting = (s: Pick<SettingEntry, "waiting">) => (s.waiting?.length ?? 0) > 0;

/** "3 processes (1 gateway, 2 lineup)" */
export function processesText(ps: { role: string }[]): string {
  const counts = new Map<string, number>();
  for (const p of ps) counts.set(p.role, (counts.get(p.role) ?? 0) + 1);
  const parts = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([role, n]) => `${n} ${role}`);
  return `${plural(ps.length, "process", "processes")} (${parts.join(", ")})`;
}
