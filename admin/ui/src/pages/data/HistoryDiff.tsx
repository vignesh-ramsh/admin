import { useMemo } from "react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { plainValue } from "../../lib/format";
import { TypeBadge } from "./cells";

/* One changed field of an audit entry, drawn like a GitHub diff: a header with the field and its +/- counts, then
   numbered lines, removed ones on red and added ones on green, with the part that changed inside a line marked
   darker. A value that did not exist before (a new row, or an empty field) is all additions; one that was cleared
   is all removals. Long runs of unchanged lines in a multi-line value are folded. */

const CONTEXT = 3;
const MAX_CELLS = 4_000_000; // beyond this (about 2000 x 2000 lines) the two values are shown as replaced, not compared

type Kind = " " | "+" | "-" | "…";
interface Line {
  kind: Kind;
  oldNo?: number;
  newNo?: number;
  text: string;
  /** [start, end) of the part of `text` that differs from its pair on the other side. */
  mark?: [number, number];
  /** For a folded run: how many unchanged lines it hides. */
  skipped?: number;
}

/** The lines of a value as the diff compares them; null when there is no value at all. */
function linesOf(f: SchemaField, v: unknown): string[] | null {
  if (v === null || v === undefined || v === "") return null;
  if (v === "****") return ["****"]; // a hidden field: never the value, before or after
  let value = v;
  if ((f.type === "JSON" || f.type === "MULTIFILE") && typeof value === "string") {
    try { value = JSON.parse(value); } catch { /* shown as the text it is */ }
  }
  const text = typeof value === "object" ? JSON.stringify(value, null, 2) : plainValue(f, value);
  return text.split("\n");
}

/** A line-by-line comparison (longest common subsequence) with numbers, unchanged runs folded, and the changed
 *  middle of each paired -/+ line marked. */
function diffLines(a: string[], b: string[]): Line[] {
  const m = a.length;
  const n = b.length;
  const raw: Line[] = [];
  if (m * n > MAX_CELLS) {
    a.forEach((text, i) => raw.push({ kind: "-", oldNo: i + 1, text }));
    b.forEach((text, j) => raw.push({ kind: "+", newNo: j + 1, text }));
  } else {
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) { raw.push({ kind: " ", oldNo: i + 1, newNo: j + 1, text: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { raw.push({ kind: "-", oldNo: i + 1, text: a[i] }); i++; }
      else { raw.push({ kind: "+", newNo: j + 1, text: b[j] }); j++; }
    }
    while (i < m) { raw.push({ kind: "-", oldNo: i + 1, text: a[i] }); i++; }
    while (j < n) { raw.push({ kind: "+", newNo: j + 1, text: b[j] }); j++; }
  }

  // Mark what changed inside a line: the removed lines of a run, paired in order with the added lines that follow.
  for (let k = 0; k < raw.length; ) {
    if (raw[k].kind !== "-") { k++; continue; }
    let e = k;
    while (e < raw.length && raw[e].kind === "-") e++;
    let f = e;
    while (f < raw.length && raw[f].kind === "+") f++;
    for (let p = 0; p < Math.min(e - k, f - e); p++) {
      const x = raw[k + p];
      const y = raw[e + p];
      let start = 0;
      while (start < x.text.length && start < y.text.length && x.text[start] === y.text[start]) start++;
      let endX = x.text.length;
      let endY = y.text.length;
      while (endX > start && endY > start && x.text[endX - 1] === y.text[endY - 1]) { endX--; endY--; }
      // a whole-line change needs no mark: the line colour already says it
      if (start > 0 || endX < x.text.length) {
        if (endX > start) x.mark = [start, endX];
        if (endY > start) y.mark = [start, endY];
      }
    }
    k = f;
  }

  // Fold long runs of unchanged lines.
  const keep = raw.map((l, k) => l.kind !== " " || raw.slice(Math.max(0, k - CONTEXT), k + CONTEXT + 1).some((x) => x.kind !== " "));
  const out: Line[] = [];
  raw.forEach((l, k) => {
    if (keep[k]) { out.push(l); return; }
    const last = out[out.length - 1];
    if (last?.kind === "…") last.skipped = (last.skipped ?? 0) + 1;
    else out.push({ kind: "…", text: "", skipped: 1 });
  });
  return out;
}

const ROW: Record<"+" | "-", { row: string; gutter: string; sign: string; mark: string; label: string }> = {
  "-": { row: "bg-danger/10", gutter: "bg-danger/20 text-danger/80", sign: "text-danger", mark: "bg-danger/30", label: "Removed" },
  "+": { row: "bg-success/10", gutter: "bg-success/20 text-success/80", sign: "text-success", mark: "bg-success/30", label: "Added" },
};

function Text({ line }: { line: Line }) {
  if (line.text === "") return <>&nbsp;</>;
  if (!line.mark || line.kind === " " || line.kind === "…") return <>{line.text}</>;
  const [s, e] = line.mark;
  return (
    <>
      {line.text.slice(0, s)}
      <mark className={cn("rounded-[3px] text-inherit", ROW[line.kind].mark)}>{line.text.slice(s, e)}</mark>
      {line.text.slice(e)}
    </>
  );
}

export function FieldDiff({ field, before, after }: { field: SchemaField; before: unknown; after: unknown }) {
  const lines = useMemo(() => {
    const a = linesOf(field, before);
    const b = linesOf(field, after);
    if (!a && !b) return null;
    return diffLines(a ?? [], b ?? []);
  }, [field, before, after]);
  if (!lines) return null;
  const added = lines.filter((l) => l.kind === "+").length;
  const removed = lines.filter((l) => l.kind === "-").length;
  const num = "w-9 min-w-9 select-none px-1.5 text-right align-top text-[11px] tnum";
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex items-center gap-2 border-b border-border bg-sunken px-3 py-1.5 text-[12px]">
        <TypeBadge type={field.type} />
        <span className="min-w-0 truncate font-mono font-medium text-text">{field.name}</span>
        <span className="ml-auto flex shrink-0 items-center gap-2 font-mono text-[11.5px] tnum">
          {added > 0 && <span className="text-success">+{added}</span>}
          {removed > 0 && <span className="text-danger">−{removed}</span>}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-[12px] leading-[1.6]">
          <tbody>
            {lines.map((l, i) =>
              l.kind === "…" ? (
                <tr key={i} className="bg-sunken text-text-faint">
                  <td colSpan={4} className="select-none px-3 py-0.5 text-[11.5px]">⋯ {l.skipped} unchanged line{l.skipped === 1 ? "" : "s"}</td>
                </tr>
              ) : (
                <tr key={i} className={l.kind === " " ? undefined : ROW[l.kind].row}>
                  <td className={cn(num, l.kind === " " ? "text-text-faint" : ROW[l.kind].gutter)}>{l.oldNo}</td>
                  <td className={cn(num, l.kind === " " ? "text-text-faint" : ROW[l.kind].gutter)}>{l.newNo}</td>
                  <td className={cn("w-5 select-none text-center align-top", l.kind !== " " && ROW[l.kind].sign)} aria-label={l.kind === " " ? undefined : ROW[l.kind].label}>{l.kind === " " ? "" : l.kind === "-" ? "−" : "+"}</td>
                  <td className="whitespace-pre-wrap break-words py-px pr-3 align-top text-text"><Text line={l} /></td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
