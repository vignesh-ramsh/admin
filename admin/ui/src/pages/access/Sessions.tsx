import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { CircleAlert, Clock, Loader2, LogOut, Monitor, Terminal } from "lucide-react";
import { sessions as sessionsApi } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { Session } from "@/api/types";
import { formatDateTime, plural } from "../../lib/format";
import { useDebounced } from "../../lib/hooks";
import { clientOf, sessionState, useInvalidateAccess, type SessionState } from "../../data/users";
import { focusStore } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Button } from "../../ui/Button";
import { SearchInput, Select, Switch } from "../../ui/Inputs";
import { useToast } from "../../ui/Toast";
import { BulkRunDialog, useBulkRun } from "./BulkRun";
import { BulkBar, BulkConfirm, Confirm, DataTable, EmptyState, FilterPills, Mono, PageFrame, Status, Toolbar, rel, type Col, PurgeButton, InfiniteFooter } from "../kit";
import { PruneDialog, UserCell, useIsMe } from "./common";

type Filter = "active" | "online" | "expired" | "revoked" | "all";
const TONE: Record<SessionState, "success" | "neutral" | "danger"> = { active: "success", expired: "neutral", revoked: "danger" };
const ONLINE_MS = 5 * 60_000;
const online = (s: Session) => sessionState(s) === "active" && !!s.last_seen_at && Date.now() - new Date(s.last_seen_at).getTime() < ONLINE_MS;
const personOf = (s: Session) => ({ email: s.user_email ?? s.user, full_name: s.user_name });

export function SessionsPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const { go } = useWorkspace();
  const isMe = useIsMe();
  const invalidate = useInvalidateAccess();
  const [state, setState] = useState<Filter>("active");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const search = useDebounced(q, 300);
  const [group, setGroup] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<null | "prune" | { ids: string[]; who: string; email?: string; own?: boolean }>(null);
  const [busy, setBusy] = useState(false);
  const [askEnd, setAskEnd] = useState(false);
  const bulk = useBulkRun();

  const counts = useQuery({ queryKey: keys.sessionCounts, queryFn: sessionsApi.counts, staleTime: 10_000 });
  const request = { q: search.trim(), state: state === "all" ? undefined : state, sessionType: type || undefined };
  const list = useInfiniteQuery({
    queryKey: keys.sessions(request),
    queryFn: ({ pageParam }) => sessionsApi.list({ ...request, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => (list.data?.pages ?? []).flatMap((p) => p.rows), [list.data]);
  const total = list.data?.pages[0]?.total ?? null;
  const c = counts.data?.counts;
  const ended = c ? c.expired + c.revoked : 0;
  const filtered = request.q !== "" || state !== "active" || type !== "";

  // A selection survives only while its rows are still listed and still live.
  useEffect(() => {
    setSelected((s) => {
      const live = new Set(rows.filter((r) => sessionState(r) === "active").map((r) => r.id));
      const next = new Set([...s].filter((id) => live.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [rows]);

  const revoke = async (ids: string[], who?: string) => {
    setBusy(true);
    const results = await Promise.allSettled(ids.map((id) => sessionsApi.revoke(id)));
    setBusy(false);
    invalidate();
    setSelected(new Set());
    setConfirm(null);
    const done = results.filter((r) => r.status === "fulfilled").length;
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (!done) return toast.error("Could not end the sessions", failed ? actionError(failed.reason) : undefined);
    toast.success(`${plural(done, "session")} ended`, failed ? `${ids.length - done} could not be ended: ${actionError(failed.reason)}` : who);
  };
  const signOutEverywhere = async (email: string, who: string) => {
    setBusy(true);
    try {
      const r = await sessionsApi.clearFor(email);
      invalidate();
      setConfirm(null);
      toast.success(`${who} signed out`, `${plural(r.revoked, "session")} ended.`);
    } catch (e) {
      toast.error(`Could not sign ${who} out`, actionError(e));
    } finally {
      setBusy(false);
    }
  };
  /** Ends every live session the filter matches, a chunk at a time, with progress. */
  const endAll = () => {
    void bulk.start({
      title: `End ${plural(total ?? 0, "session")}`,
      total: total ?? 0,
      step: (after) => sessionsApi.endByFilter({ q: request.q, state: request.state, sessionType: request.sessionType, after }),
      onFinish: (s) => {
        invalidate();
        setSelected(new Set());
        if (s.phase === "failed") toast.error("Ending sessions stopped", s.error);
      },
    });
  };
  // "All matching" is offered only while the list shows live sessions alone, so its count is what would be ended.
  const matching = state === "active" || state === "online" ? total : null;
  const ask = (ids: string[], who: string, mine: boolean) => (mine ? setConfirm({ ids, who, own: true }) : void revoke(ids, who));

  const cols: Col<Session>[] = [
    { key: "user", header: "User", cell: (s) => <button type="button" className="text-left" onClick={() => { focusStore.set({ kind: "user", id: s.user }); go("users"); }}><UserCell u={personOf(s)} /></button> },
    { key: "client", header: "Client", cell: (s) => { const cl = clientOf(s.user_agent); return <span className="flex items-center gap-1.5 text-text-muted" title={s.user_agent ?? undefined}>{cl.browser ? <Monitor size={14} /> : <Terminal size={14} />}{cl.label}<span className="text-[12px] text-text-faint">· {s.session_type}</span></span>; } },
    { key: "ip", header: "IP address", cell: (s) => <Mono>{s.ip_address ?? "—"}</Mono>, hide: "md" },
    { key: "seen", header: "Last seen", cell: (s) => online(s) ? <Status tone="success" pulse>Online now</Status> : <span className="text-text-muted" title={s.last_seen_at ? formatDateTime(s.last_seen_at) : undefined}>{rel(s.last_seen_at)}</span> },
    { key: "expires", header: "Ends", cell: (s) => { const st = sessionState(s); return <span className={st === "active" ? "text-text-muted" : "text-text-faint"} title={formatDateTime(s.revoked_at ?? s.expires_at)}>{st === "revoked" ? `revoked ${rel(s.revoked_at)}` : rel(s.expires_at)}</span>; }, hide: "lg" },
    { key: "state", header: "State", cell: (s) => <Status tone={TONE[sessionState(s)]}><span className="capitalize">{sessionState(s)}</span></Status>, hide: "md" },
    { key: "act", header: <span className="sr-only">Actions</span>, align: "right", cell: (s) => sessionState(s) === "active" ? <Button size="xs" variant="ghost" disabled={busy} icon={<LogOut size={13} />} onClick={() => ask([s.id], s.user_email ?? "session", isMe({ email: s.user_email ?? "" }))}>End</Button> : null },
  ];

  const emptyState = (
    <EmptyState icon={<Clock size={20} />} title={filtered ? "No sessions match" : "Nobody is signed in"}>
      {filtered ? "Change the filters to see other sessions." : "Sessions appear here while people are signed in."}
    </EmptyState>
  );
  const table = (items: Session[]) => (
    <DataTable
      label="Sessions"
      rows={items}
      cols={group ? cols.filter((x) => x.key !== "user") : cols}
      rowKey={(s) => s.id}
      selected={selected}
      onSelected={setSelected}
      selectable={(s) => sessionState(s) === "active"}
      empty={emptyState}
      card={(s) => (
        <span className="flex flex-col gap-1.5">
          <span className="flex items-center justify-between gap-2"><UserCell u={personOf(s)} /><Status tone={TONE[sessionState(s)]}><span className="capitalize">{online(s) ? "online" : sessionState(s)}</span></Status></span>
          <span className="flex items-center gap-2 text-[12.5px] text-text-faint">{clientOf(s.user_agent).browser ? <Monitor size={13} /> : <Terminal size={13} />}<Mono>{s.ip_address ?? "—"}</Mono><span className="ml-auto">seen {rel(s.last_seen_at)}</span></span>
        </span>
      )}
    />
  );

  const groups = useMemo(() => {
    if (!group) return [];
    const m = new Map<string, Session[]>();
    for (const s of rows) { if (!m.has(s.user)) m.set(s.user, []); m.get(s.user)!.push(s); }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [rows, group]);

  const selectedRows = rows.filter((r) => selected.has(r.id));

  return (
    <PageFrame
      title="Sessions"
      description="Every signed-in browser and API client. End one when a laptop goes missing; it stops working on its next request."
      actions={<PurgeButton label="Clear ended" count={ended} disabled={!ended} onClick={() => setConfirm("prune")} />}
    >
      <Toolbar right={<label className="flex items-center gap-2 text-[13px] text-text-muted">Group by user <Switch size="sm" checked={group} onChange={setGroup} label="Group by user" /></label>} search={<SearchInput value={q} onChange={setQ} placeholder="User or IP address…" className="w-44 sm:w-64" />} pills={<FilterPills label="State" value={state} onChange={(v) => { setState(v); setSelected(new Set()); }} items={[
          { value: "active", label: "Active", count: c?.active, tone: "success" },
          { value: "online", label: "Online now", count: c?.online, tone: "success" },
          { value: "expired", label: "Expired", count: c?.expired },
          { value: "revoked", label: "Revoked", count: c?.revoked, tone: "danger" },
          { value: "all", label: "All", count: c ? c.active + c.expired + c.revoked : undefined },
        ]} />} filters={<><Select value={type} onChange={(e) => setType(e.target.value)} aria-label="Session type" className="!w-auto">
          <option value="">Any type</option><option value="Fixed">Fixed</option><option value="Extended">Extended</option>
        </Select>{total !== null && <span className="tnum text-[13px] text-text-faint max-sm:hidden">{plural(total, "session")}</span>}</>} active={type ? 1 : 0} onClear={() => setType("")} rightOnPhone />

      {list.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the sessions" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the sessions…</p>
      ) : (
        <>
          {group && rows.length ? (
            <div className="flex flex-col gap-5">
              {groups.map(([userId, items]) => {
                const live = items.filter((s) => sessionState(s) === "active");
                const first = items[0];
                const who = first.user_name || first.user_email || "this user";
                return (
                  <section key={userId} className="flex flex-col gap-2">
                    <div className="flex items-center gap-3">
                      <UserCell u={personOf(first)} sub={plural(items.length, "session")} />
                      {live.length > 0 && first.user_email && <Button size="xs" variant="danger-ghost" className="ml-auto" icon={<LogOut size={13} />} onClick={() => setConfirm({ ids: live.map((s) => s.id), who, email: first.user_email!, own: isMe({ email: first.user_email! }) })}>Sign out everywhere</Button>}
                    </div>
                    {table(items)}
                  </section>
                );
              })}
            </div>
          ) : table(rows)}
          <InfiniteFooter query={list} count={rows.length} total={total} />
        </>
      )}

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="xs" variant="danger-ghost" disabled={busy} icon={<LogOut size={13} />} onClick={() => setAskEnd(true)}>End sessions</Button>
      </BulkBar>
      {askEnd && (
        <BulkConfirm
          verb="End"
          noun="session"
          count={selected.size}
          matching={matching}
          icon={<LogOut size={16} />}
          danger
          busy={busy}
          onConfirm={(every) => { setAskEnd(false); if (every) endAll(); else void revoke([...selected], plural(selected.size, "session")); }}
          onClose={() => setAskEnd(false)}
        >
          <p>Each session stops working on its next request. Passwords and access keys are untouched.</p>
          {selectedRows.some((s) => isMe({ email: s.user_email ?? "" })) && <p className="font-medium text-warning">One of the sessions you selected may be the one you are using. If it is, you will be signed out. Ending all matching sessions leaves your own alone.</p>}
        </BulkConfirm>
      )}
      {bulk.state && <BulkRunDialog state={bulk.state} unit="sessions" skipWords={{ yourself: "yours" }} onStop={bulk.stop} onClose={bulk.close} />}
      {confirm === "prune" && (
        <PruneDialog noun="session" prune={sessionsApi.prune} onDone={invalidate} onClose={() => setConfirm(null)}>
          <p>Deletes the records of sessions that have already ended ({c?.expired ?? 0} expired, {c?.revoked ?? 0} revoked). Nobody is signed out — they have already stopped working.</p>
        </PruneDialog>
      )}
      {confirm && typeof confirm === "object" && (
        <Confirm title={confirm.email ? `Sign ${confirm.who} out everywhere?` : `End ${plural(confirm.ids.length, "session")}?`} icon={<LogOut size={16} />} confirm={busy ? "Working…" : confirm.email ? `End ${plural(confirm.ids.length, "session")}` : "End sessions"} danger onConfirm={() => (confirm.email ? void signOutEverywhere(confirm.email, confirm.who) : void revoke(confirm.ids, confirm.who))} onClose={() => setConfirm(null)}>
          <p>Each session stops working on its next request. Their password and access keys are untouched — reset the password from Users if the account itself is at risk.</p>
          {confirm.own && <p className="font-medium text-warning">One of these may be the session you are using right now. If it is, you will be signed out.</p>}
        </Confirm>
      )}
    </PageFrame>
  );
}
