import { useCallback } from "react";
import { FileImage, FileSpreadsheet, FileText } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { filer } from "@/api/endpoints";
import { keys } from "@/api/query";
import type { FileStatus, FilerFileRow, FilerSettingEntry } from "@/api/types";
import type { Tone } from "../ui/Badge";

/* What the File Manager's three tabs share: how a file is told apart, what its scan result means, the typed
   filer settings, and one place that knows which cached lists go stale when a file or a setting changes. */

export const SCAN: Record<FileStatus, { tone: Tone; label: string }> = {
  uploading: { tone: "accent", label: "Uploading" },
  pending: { tone: "warning", label: "Scanning" },
  clean: { tone: "success", label: "Clean" },
  infected: { tone: "danger", label: "Infected" },
  skipped: { tone: "neutral", label: "Not scanned" },
  deleted: { tone: "neutral", label: "Deleted" },
};

export type Kind = "image" | "doc" | "sheet";
/** The same split the server counts by (filer_admin_api._KIND_WHERE). */
export const kindOf = (contentType: string): Kind => (/^image\//i.test(contentType) ? "image" : /sheet|excel|csv/i.test(contentType) ? "sheet" : "doc");
export const KIND_ICON = { image: FileImage, doc: FileText, sheet: FileSpreadsheet };
export const KIND_TINT: Record<Kind, string> = { image: "bg-info-bg text-info", doc: "bg-danger-bg text-danger", sheet: "bg-success-bg text-success" };

export const extOf = (name: string) => (name.includes(".") ? (name.split(".").pop() ?? "").toUpperCase().slice(0, 5) : "");
export const servable = (f: Pick<FilerFileRow, "status">) => f.status === "clean" || f.status === "skipped";

/** The link from the server may be relative to the site; a copied or opened link has to be whole. */
export const absoluteUrl = (url: string) => new URL(url, window.location.origin).href;

/* ---- typed settings: the 8 the File Manager shows, out of the filer_* keys the server lists ---- */

export interface FilerForm {
  filer_scan_public: boolean;
  filer_scan_private: boolean;
  filer_clamav_socket: string;
  filer_max_upload_bytes: number;
  filer_allowed_content_types: string[];
  filer_verify_content_type: boolean;
  filer_allow_public_uploads: boolean;
  filer_purge_after_days: number;
}
export const MB = 1024 * 1024;

const asBool = (v: unknown) => v === true || String(v).toLowerCase() === "true";
const asNumber = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);
/** The server splits the list on commas, spaces and line breaks. */
export const splitTypes = (text: string | null | undefined) => (text ?? "").split(/[\s,;]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);

export function formOf(entries: FilerSettingEntry[]): FilerForm {
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const value = (key: string) => byKey.get(key)?.value ?? null;
  const allowed = byKey.get("filer_allowed_content_types");
  return {
    filer_scan_public: asBool(value("filer_scan_public")),
    filer_scan_private: asBool(value("filer_scan_private")),
    filer_clamav_socket: String(value("filer_clamav_socket") ?? ""),
    filer_max_upload_bytes: asNumber(value("filer_max_upload_bytes")),
    // never set means the default list, which the server sends along
    filer_allowed_content_types: splitTypes(allowed?.is_set ? String(allowed.value ?? "") : (allowed?.default ?? "")),
    filer_verify_content_type: asBool(value("filer_verify_content_type")),
    filer_allow_public_uploads: asBool(value("filer_allow_public_uploads")),
    filer_purge_after_days: asNumber(value("filer_purge_after_days")),
  };
}

export function useFilerSettings() {
  const query = useQuery({ queryKey: keys.filerSettings, queryFn: filer.settings, staleTime: 30_000 });
  const form = query.data ? formOf(query.data) : undefined;
  const readOnly = new Set((query.data ?? []).filter((e) => e.read_only).map((e) => e.key));
  return { query, form, readOnly };
}

export function useFileCounts() {
  return useQuery({ queryKey: keys.filerCounts, queryFn: filer.counts, staleTime: 15_000, refetchInterval: 60_000 });
}

/** Marks stale what shows files: the list, the pills and the sidebar badge, and the storages' file counts. */
export function useInvalidateFiles() {
  const qc = useQueryClient();
  return useCallback(() => {
    for (const key of ["filer-files", "filer-counts", "filer-usage", "filer-storages"]) void qc.invalidateQueries({ queryKey: [key] });
  }, [qc]);
}

export function useStorages() {
  return useQuery({ queryKey: keys.filerStorages, queryFn: filer.storages, staleTime: 30_000 });
}
