import { useMemo, useState } from "react";
import { Clock, Eraser, LogOut, Monitor, Terminal } from "lucide-react";
import { formatDateTime, plural } from "../../lib/format";
import { NOW } from "../../lib/format";
import { displayName, focusStore, revokeSessions, sessionsStore, sessionState, usersStore, type SessionRec, type SessionState } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { SearchInput, Select, Switch } from "../../ui/Inputs";
import { useToast } from "../../ui/Toast";
import { BulkBar, Confirm, DataTable, EmptyState, FilterPills, Mono, PageFrame, Status, Toolbar, rel, type Col } from "../kit";
import { UserCell } from "./common";

const TONE: Record<SessionState, "success" | "neutral" | "danger"> = { active: "success", expired: "neutral", revoked: "danger" };
const online = (s: SessionRec) => sessionState(s) === "active" && !!s.last_seen_at && NOW.getTime() - new Date(s.last_seen_at).getTime() < 5 * 60000;

export function SessionsPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const { go } = useWorkspace();
  const sessions = sessionsStore.use();
  const users = usersStore.use();
  const [state, setState] = useState<SessionState | "all">("active");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [group, setGroup] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<null | "prune" | { ids: string[]; who: string }>(null);
  const userOf = (s: SessionRec) => users.find((u) => u.id === s.user);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return sessions.filter((s) => (state === "all" || sessionState(s) === state) && (!type || s.session_type === type) && (!t || `${s.email} ${displayName(userOf(s))} ${s.ip_address}`.toLowerCase().includes(t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, users, state, type, q]);
  const n = (st: SessionState) => sessions.filter((s) => sessionState(s) === st).length;
  const stale = sessions.filter((s) => sessionState(s) !== "active");

  const revoke = (ids: string[], who?: string) => {
    const before = sessionsStore.get();
    revokeSessions(ids);
    setSelected(new Set());
    setConfirm(null);
    toast.success(`${plural(ids.length, "session")} revoked`, who, { label: "Undo", run: () => sessionsStore.set(before) });
  };

  const cols: Col<SessionRec>[] = [
    { key: "user", header: "User", cell: (s) => <button type="button" className="text-left" onClick={() => { focusStore.set({ kind: "user", id: s.user }); go("users"); }}><UserCell u={userOf(s)} sub={s.email} /></button>, sort: (a, b) => a.email.localeCompare(b.email) },
    { key: "type", header: "Client", cell: (s) => <span className="flex items-center gap-1.5 text-text-muted">{s.session_type === "api" ? <Terminal size={14} /> : <Monitor size={14} />}{s.session_type === "api" ? "API" : "Browser"}{s.current && <Badge tone="accent">this browser</Badge>}</span> },
    { key: "ip", header: "IP address", cell: (s) => <Mono>{s.ip_address}</Mono>, hide: "md" },
    { key: "seen", header: "Last seen", cell: (s) => online(s) ? <Status tone="success" pulse>Online now</Status> : <span className="text-text-muted" title={s.last_seen_at ? formatDateTime(s.last_seen_at) : undefined}>{rel(s.last_seen_at)}</span>, sort: (a, b) => (a.last_seen_at ?? "").localeCompare(b.last_seen_at ?? "") },
    { key: "expires", header: "Ends", cell: (s) => { const st = sessionState(s); return <span className={st === "active" ? "text-text-muted" : "text-text-faint"} title={formatDateTime(s.expires_at)}>{st === "revoked" ? `revoked ${rel(s.revoked_at)}` : rel(s.expires_at)}</span>; }, sort: (a, b) => a.expires_at.localeCompare(b.expires_at), hide: "lg" },
    { key: "state", header: "State", cell: (s) => <Status tone={TONE[sessionState(s)]}><span className="capitalize">{sessionState(s)}</span></Status>, hide: "md" },
    { key: "act", header: <span className="sr-only">Actions</span>, align: "right", cell: (s) => sessionState(s) === "active" && !s.current ? <Button size="xs" variant="ghost" icon={<LogOut size={13} />} onClick={() => revoke([s.id], s.email)}>Revoke</Button> : null },
  ];

  const groups = useMemo(() => {
    if (!group) return [];
    const m = new Map<string, SessionRec[]>();
    for (const s of rows) { if (!m.has(s.user)) m.set(s.user, []); m.get(s.user)!.push(s); }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [rows, group]);

  const table = (list: SessionRec[]) => (
    <DataTable
      label="Sessions"
      rows={list}
      cols={group ? cols.filter((c) => c.key !== "user") : cols}
      rowKey={(s) => s.id}
      selected={selected}
      onSelected={(s) => setSelected(new Set([...s].filter((id) => { const x = sessions.find((y) => y.id === id); return x && sessionState(x) === "active" && !x.current; })))}
      defaultSort={{ key: "seen", desc: true }}
      empty={<EmptyState icon={<Clock size={20} />} title={state === "active" ? "Nobody is signed in" : "No sessions match"}>Change the filters to see expired or revoked sessions.</EmptyState>}
      card={(s) => (
        <span className="flex flex-col gap-1.5">
          <span className="flex items-center justify-between gap-2"><UserCell u={userOf(s)} sub={s.email} /><Status tone={TONE[sessionState(s)]}><span className="capitalize">{online(s) ? "online" : sessionState(s)}</span></Status></span>
          <span className="flex items-center gap-2 text-[12.5px] text-text-faint">{s.session_type === "api" ? <Terminal size={13} /> : <Monitor size={13} />}<Mono>{s.ip_address}</Mono><span className="ml-auto">seen {rel(s.last_seen_at)}</span></span>
        </span>
      )}
    />
  );

  return (
    <PageFrame
      title="Sessions"
      description="Every signed-in browser and API client. Revoke one when a laptop goes missing; it ends on its next request."
      actions={<Button icon={<Eraser size={14} />} disabled={!stale.length} onClick={() => setConfirm("prune")}>Clear {stale.length} ended</Button>}
    >
      <Toolbar right={<label className="flex items-center gap-2 text-[13px] text-text-muted">Group by user <Switch size="sm" checked={group} onChange={setGroup} label="Group by user" /></label>}>
        <SearchInput value={q} onChange={setQ} placeholder="User or IP address…" className="w-full sm:w-64" />
        <FilterPills label="State" value={state} onChange={setState} items={[{ value: "active", label: "Active", count: n("active"), tone: "success" }, { value: "expired", label: "Expired", count: n("expired") }, { value: "revoked", label: "Revoked", count: n("revoked"), tone: "danger" }, { value: "all", label: "All", count: sessions.length }]} />
        <Select value={type} onChange={(e) => setType(e.target.value)} aria-label="Client" className="!w-auto">
          <option value="">Any client</option><option value="browser">Browser</option><option value="api">API</option>
        </Select>
      </Toolbar>

      {group ? (
        <div className="flex flex-col gap-5">
          {groups.map(([uid, list]) => {
            const u = users.find((x) => x.id === uid);
            const live = list.filter((s) => sessionState(s) === "active" && !s.current);
            return (
              <section key={uid} className="flex flex-col gap-2">
                <div className="flex items-center gap-3">
                  <UserCell u={u} sub={`${plural(list.length, "session")}${u?.max_sessions ? ` · limit ${u.max_sessions}` : ""}`} />
                  {live.length > 0 && <Button size="xs" variant="danger-ghost" className="ml-auto" icon={<LogOut size={13} />} onClick={() => setConfirm({ ids: live.map((s) => s.id), who: displayName(u) })}>Sign out everywhere</Button>}
                </div>
                {table(list)}
              </section>
            );
          })}
          {!groups.length && table([])}
        </div>
      ) : table(rows)}

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="xs" variant="danger-ghost" icon={<LogOut size={13} />} onClick={() => revoke([...selected])}>Revoke {selected.size}</Button>
      </BulkBar>
      {confirm === "prune" && (
        <Confirm title={`Clear ${plural(stale.length, "ended session")}?`} icon={<Eraser size={16} />} confirm="Clear" onConfirm={() => { sessionsStore.set((ss) => ss.filter((s) => sessionState(s) === "active")); setConfirm(null); toast.success(`${plural(stale.length, "session")} cleared`); }} onClose={() => setConfirm(null)}>
          <p>Deletes the records of {n("expired")} expired and {n("revoked")} revoked sessions. Nobody is signed out — they've already ended. authn.prune_sessions does this nightly for sessions older than a week.</p>
        </Confirm>
      )}
      {confirm && typeof confirm === "object" && (
        <Confirm title={`Sign ${confirm.who} out everywhere?`} icon={<LogOut size={16} />} confirm={`Revoke ${plural(confirm.ids.length, "session")}`} danger onConfirm={() => revoke(confirm.ids, confirm.who)} onClose={() => setConfirm(null)}>
          <p>Each session ends on its next request. Their password and access keys are untouched — reset the password from Users if the account itself is at risk.</p>
        </Confirm>
      )}
    </PageFrame>
  );
}
