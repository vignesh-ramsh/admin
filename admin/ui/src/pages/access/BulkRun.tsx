import { useCallback, useRef, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { actionError } from "@/api/errors";
import { formatNumber } from "../../lib/format";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Meter } from "../kit";

/* A bulk action over every row a list's filter matches, run as chunks the page drives itself: ask for a chunk, show
   how far it got, ask for the next, until the server's cursor runs out. The server evaluates the filter on each chunk,
   so a row added or changed meanwhile is handled correctly; the page only needs to stay open. Stop leaves what is done
   done and says so. */

export interface BulkChunk {
  changed: number;
  skipped: Record<string, number>;
  next_cursor: string | null;
  first_error?: string | null;
  [extra: string]: unknown;
}

export interface BulkRunState {
  title: string;
  total: number;
  done: number;
  changed: number;
  skipped: Record<string, number>;
  phase: "running" | "done" | "stopped" | "failed";
  error?: string;
  firstError?: string;
}

/** Why a row was passed over, in words. Pages give their own wording by key; these are the shared ones. */
const SKIP_WORDS: Record<string, string> = {
  yourself: "you",
  superuser: "Superusers",
  already: "already that way",
  no_sessions: "had no live sessions",
  failed: "refused",
};

export function useBulkRun() {
  const [state, setState] = useState<BulkRunState | null>(null);
  const stop = useRef(false);

  const start = useCallback(async (opts: { title: string; total: number; step: (after: string | null) => Promise<BulkChunk>; onFinish: (s: BulkRunState) => void }) => {
    stop.current = false;
    let s: BulkRunState = { title: opts.title, total: opts.total, done: 0, changed: 0, skipped: {}, phase: "running" };
    setState(s);
    let after: string | null = null;
    try {
      for (;;) {
        const r = await opts.step(after);
        const skippedNow = Object.values(r.skipped).reduce((n, v) => n + v, 0);
        const skipped = { ...s.skipped };
        for (const [k, v] of Object.entries(r.skipped)) if (v) skipped[k] = (skipped[k] ?? 0) + v;
        s = { ...s, done: s.done + r.changed + skippedNow, changed: s.changed + r.changed, skipped, firstError: s.firstError ?? r.first_error ?? undefined };
        after = r.next_cursor;
        if (!after) { s = { ...s, phase: "done" }; break; }
        if (stop.current) { s = { ...s, phase: "stopped" }; break; }
        setState(s);
      }
    } catch (e) {
      s = { ...s, phase: "failed", error: actionError(e) };
    }
    setState(s);
    opts.onFinish(s);
  }, []);

  return { state, start, stop: () => { stop.current = true; }, close: () => setState(null) };
}

export function BulkRunDialog({ state, unit, skipWords, onStop, onClose }: { state: BulkRunState; unit: string; skipWords?: Record<string, string>; onStop: () => void; onClose: () => void }) {
  const running = state.phase === "running";
  const words = { ...SKIP_WORDS, ...skipWords };
  const skipped = Object.entries(state.skipped).filter(([, n]) => n > 0);
  const total = Math.max(state.total, state.done);
  const headline: ReactNode = running ? `${formatNumber(state.done)} of ${formatNumber(total)} ${unit}` : state.phase === "done" ? "Finished" : state.phase === "stopped" ? "Stopped" : "Stopped by an error";
  return (
    <Dialog
      title={state.title}
      onClose={running ? () => undefined : onClose}
      size="sm"
      icon={state.phase === "failed" ? <CircleAlert size={16} /> : state.phase === "done" ? <CircleCheck size={16} /> : undefined}
      footer={running ? <Button variant="secondary" onClick={onStop}>Stop</Button> : <Button variant="primary" onClick={onClose}>Close</Button>}
    >
      <div className="flex flex-col gap-3 text-[13px]">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-medium tnum">{headline}</span>
          {!running && <span className="tnum text-text-muted">{formatNumber(state.done)} of {formatNumber(total)} {unit} looked at</span>}
        </div>
        <Meter value={total ? state.done / total : 0} tone={state.phase === "failed" ? "danger" : state.phase === "done" ? "success" : "accent"} />
        <p className="text-text-muted"><span className="font-medium text-text tnum">{formatNumber(state.changed)}</span> changed{skipped.length > 0 && <>, passed over: {skipped.map(([k, n]) => `${formatNumber(n)} ${words[k] ?? k}`).join(", ")}</>}.</p>
        {running && <p className="text-text-faint">Keep this page open until it finishes. Stop leaves what is already done as it is.</p>}
        {state.phase === "stopped" && <p className="text-text-muted">Stopped early: the {unit} after this point were not touched.</p>}
        {state.error && <p className="text-danger">{state.error}</p>}
        {state.firstError && <p className="text-text-faint">First refusal: {state.firstError}</p>}
      </div>
    </Dialog>
  );
}
