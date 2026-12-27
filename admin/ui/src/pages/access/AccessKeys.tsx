import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, CircleAlert, Copy, Eye, EyeOff, KeyRound, Loader2, Plus, RefreshCw, Shield, Trash2 } from "lucide-react";
import { accessKeys as keysApi, users as usersApi } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { AccessKey, User } from "@/api/types";
import { useAuth } from "../../auth/AuthContext";
import { cn } from "../../lib/cn";
import { formatDateTime, plural } from "../../lib/format";
import { copyText, isEditableTarget, useDebounced } from "../../lib/hooks";
import { KEY_TONE, SUPERUSER, keyState, loginOf, nameOf, rolesOf, useInvalidateAccess, useRoleList, type KeyState } from "../../data/users";
import { focusStore } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Button } from "../../ui/Button";
import { Checkbox, Field, Input, SearchInput } from "../../ui/Inputs";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Segmented } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { Confirm, DataTable, EmptyState, FilterPills, KV, Mono, PageFrame, Section, SheetFrame, Status, Toolbar, rel, type Col, PurgeButton, InfiniteFooter } from "../kit";
import { ChipsInput, PruneDialog, RolePills, UserCell } from "./common";

const LABEL: Record<KeyState, string> = { active: "Active", expiring: "Expiring soon", expired: "Expired", revoked: "Revoked" };
type Filter = "live" | "expiring" | "ended" | "all";
const STATE_OF: Record<Filter, string | undefined> = { live: "active", expiring: "expiring", ended: "expired,revoked", all: undefined };
const DAY = 86_400_000;
const ownerOf = (k: AccessKey) => ({ username: k.user_username, email: k.user_email ?? k.user, full_name: k.user_name });
const titleOf = (k: Pick<AccessKey, "label" | "key_prefix">) => k.label || `${k.key_prefix}…`;

export function AccessKeysPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const [filter, setFilter] = useState<Filter>("live");
  const [q, setQ] = useState("");
  const search = useDebounced(q, 300);
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "create" | "prune" | { revoke: AccessKey } | { rotate: AccessKey }>(null);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      if (e.key.toLowerCase() === "n") { e.preventDefault(); setDialog("create"); }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  const counts = useQuery({ queryKey: keys.keyCounts, queryFn: keysApi.counts, staleTime: 10_000 });
  const request = { q: search.trim(), state: STATE_OF[filter] };
  const list = useInfiniteQuery({
    queryKey: keys.accessKeys(request),
    queryFn: ({ pageParam }) => keysApi.list({ ...request, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => (list.data?.pages ?? []).flatMap((p) => p.rows), [list.data]);
  const total = list.data?.pages[0]?.total ?? null;
  const c = counts.data?.counts;
  const ended = c ? c.expired + c.revoked : 0;
  const filtered = request.q !== "" || filter !== "live";
  const openKey = rows.find((k) => k.id === open);

  const cols: Col<AccessKey>[] = [
    { key: "label", header: "Key", cell: (k) => <span className="flex min-w-0 items-center gap-2.5"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sunken text-text-faint"><KeyRound size={15} /></span><span className="min-w-0"><span className="block truncate font-medium">{k.label || "Unnamed key"}</span><span className="font-mono text-[12px] text-text-faint">{k.key_prefix}…</span></span></span> },
    { key: "owner", header: "Owner", cell: (k) => <UserCell u={ownerOf(k)} />, hide: "lg" },
    { key: "scopes", header: "Scopes", cell: (k) => <RolePills roles={k.scopes ?? []} />, hide: "md" },
    { key: "used", header: "Last used", cell: (k) => <span className={k.last_used_at ? "text-text-muted" : "text-text-faint"}>{rel(k.last_used_at)}</span> },
    { key: "expires", header: "Expires", cell: (k) => <Expiry k={k} />, hide: "md" },
    { key: "state", header: "Status", cell: (k) => <Status tone={KEY_TONE[keyState(k)]}>{LABEL[keyState(k)]}</Status> },
  ];

  return (
    <PageFrame
      title="Access keys"
      description="Long-lived credentials for scripts, CI and integrations. A key acts as its owner, limited to its scopes, and can never carry Superuser."
      actions={<>
        <PurgeButton label="Clear ended" count={ended} disabled={!ended} onClick={() => setDialog("prune")} />
        <Button variant="primary" icon={<Plus size={15} />} kbd="N" onClick={() => setDialog("create")}>Create key</Button>
      </>}
    >
      <Toolbar right={total === null ? undefined : plural(total, "key")} search={<SearchInput value={q} onChange={setQ} placeholder="Label, prefix or owner…" className="w-44 sm:w-72" />} pills={<FilterPills label="Status" value={filter} onChange={setFilter} items={[
          { value: "live", label: "In use", count: c?.active, tone: "success" },
          { value: "expiring", label: "Expiring soon", count: c?.expiring, tone: "warning" },
          { value: "ended", label: "Expired or revoked", count: c ? ended : undefined },
          { value: "all", label: "All", count: c ? c.active + ended : undefined },
        ]} />} />

      {list.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the access keys" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the access keys…</p>
      ) : (
        <>
          <DataTable
            label="Access keys"
            rows={rows}
            cols={cols}
            rowKey={(k) => k.id}
            onOpen={(k) => setOpen(k.id)}
            active={open}
            rowClassName={(k) => (["revoked", "expired"].includes(keyState(k)) ? "opacity-70" : undefined)}
            empty={filtered
              ? <EmptyState icon={<KeyRound size={20} />} title={filter === "expiring" && !request.q ? "Nothing expires in the next 7 days" : "No keys match"} action={<Button onClick={() => { setQ(""); setFilter("live"); }}>Clear filters</Button>}>Try another word, or look at a different status.</EmptyState>
              : <EmptyState icon={<KeyRound size={20} />} title="No access keys yet" action={<Button variant="primary" icon={<Plus size={14} />} onClick={() => setDialog("create")}>Create key</Button>}>Keys you create show up here with when they were last used.</EmptyState>}
            card={(k) => (
              <span className="flex flex-col gap-1.5">
                <span className="flex items-center justify-between gap-2"><span className="min-w-0"><span className="block truncate font-medium">{k.label || "Unnamed key"}</span><span className="font-mono text-[12px] text-text-faint">{k.key_prefix}…</span></span><Status tone={KEY_TONE[keyState(k)]}>{LABEL[keyState(k)]}</Status></span>
                <span className="flex items-center justify-between gap-2 text-[12.5px] text-text-faint"><span>{nameOf(ownerOf(k))}</span><span>used {rel(k.last_used_at, "never")}</span></span>
              </span>
            )}
          />
          <InfiniteFooter query={list} count={rows.length} total={total} />
        </>
      )}

      {openKey && (
        <Sheet label={`Key ${titleOf(openKey)}`} onClose={() => setOpen(null)} width={520}>
          <KeySheet k={openKey} onClose={() => setOpen(null)} onRevoke={() => setDialog({ revoke: openKey })} onRotate={() => setDialog({ rotate: openKey })} />
        </Sheet>
      )}
      {dialog === "create" && <CreateKeyDialog onClose={() => setDialog(null)} onCreated={setOpen} />}
      {dialog && typeof dialog === "object" && "rotate" in dialog && <CreateKeyDialog rotate={dialog.rotate} onClose={() => setDialog(null)} onCreated={setOpen} />}
      {dialog === "prune" && (
        <PruneDialog noun="key" prune={keysApi.prune} onDone={invalidate} onClose={() => setDialog(null)}>
          <p>Deletes the records of keys that are already expired or revoked ({c?.expired ?? 0} expired, {c?.revoked ?? 0} revoked). None of them can sign anything in today, so nothing stops working.</p>
        </PruneDialog>
      )}
      {dialog && typeof dialog === "object" && "revoke" in dialog && (
        <RevokeDialog k={dialog.revoke} onRotate={() => setDialog({ rotate: dialog.revoke })} onClose={() => setDialog(null)} onRevoked={() => { setDialog(null); toast.success("Key revoked", "Requests using it are refused from now on."); }} />
      )}
    </PageFrame>
  );
}

function RevokeDialog({ k, onRotate, onClose, onRevoked }: { k: AccessKey; onRotate: () => void; onClose: () => void; onRevoked: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const recent = !!k.last_used_at && Date.now() - new Date(k.last_used_at).getTime() < DAY;
  const run = async () => {
    try {
      await keysApi.revoke(k.key_prefix);
      invalidate();
      onRevoked();
    } catch (e) {
      toast.error("Could not revoke the key", actionError(e));
    }
  };
  return (
    <Confirm title={`Revoke “${titleOf(k)}”?`} icon={<Trash2 size={16} className="text-danger" />} confirm="Revoke key" danger typeToConfirm={recent ? titleOf(k) : undefined} onConfirm={() => void run()} onClose={onClose}>
      <p>Anything still using <Mono>{k.key_prefix}…</Mono> starts getting refused immediately. {k.last_used_at ? <>It was last used <strong className="text-text">{rel(k.last_used_at)}</strong>.</> : "It has never been used."}</p>
      <p>Need a replacement first? <button type="button" className="font-medium text-accent-700 underline dark:text-accent-300" onClick={onRotate}>Rotate it instead</button>.</p>
    </Confirm>
  );
}

function Expiry({ k }: { k: AccessKey }) {
  if (k.revoked_at) return <span className="text-text-faint">—</span>;
  if (!k.expires_at) return <span className="flex items-center gap-1 text-warning" title="Keys without an expiry are easy to forget"><AlertTriangle size={13} /> Never</span>;
  const st = keyState(k);
  return <span className={cn(st === "expiring" ? "font-medium text-warning" : st === "expired" ? "text-text-faint" : "text-text-muted")} title={formatDateTime(k.expires_at)}>{rel(k.expires_at)}</span>;
}

function KeySheet({ k, onClose, onRevoke, onRotate }: { k: AccessKey; onClose: () => void; onRevoke: () => void; onRotate: () => void }) {
  const { go } = useWorkspace();
  const roles = useRoleList();
  const owner = useQuery({ queryKey: keys.keyOwner(k.user), queryFn: () => usersApi.get(k.user), staleTime: 15_000 });
  const st = keyState(k);
  const scopes = k.scopes ?? [];
  const held = owner.data ? rolesOf(owner.data) : null;
  const lost = held ? scopes.filter((s) => !held.includes(s)) : [];
  const live = st === "active" || st === "expiring";
  return (
    <SheetFrame
      title={titleOf(k)}
      leading={<span className="flex h-10 w-10 items-center justify-center rounded-lg bg-sunken text-text-muted"><KeyRound size={18} /></span>}
      subtitle={<span className="flex items-center gap-2"><Mono>{k.key_prefix}…</Mono><Status tone={KEY_TONE[st]}>{LABEL[st]}</Status></span>}
      onClose={onClose}
      footer={live ? <><Button variant="danger-ghost" icon={<Trash2 size={14} />} onClick={onRevoke}>Revoke</Button><span className="flex-1" /><Button variant="primary" icon={<RefreshCw size={14} />} onClick={onRotate}>Rotate</Button></> : undefined}
    >
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {st === "expiring" && <p className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> Expires {rel(k.expires_at)}. Rotate it now so whatever uses it doesn't break.</p>}
        {lost.length > 0 && live && <p className="flex items-start gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {nameOf(owner.data)} no longer holds {lost.join(", ")}, so this key can't use {lost.length === 1 ? "it" : "them"}.</p>}
        <Section title="Owner"><button type="button" className="text-left" onClick={() => { focusStore.set({ kind: "user", id: k.user }); go("users"); }}><UserCell u={ownerOf(k)} /></button></Section>
        <Section title="Scopes" description="The key can do what these roles allow — nothing the owner can't.">
          {scopes.length === 0 ? <p className="text-[13px] text-text-faint">No scopes, so it can do nothing.</p> : (
            <span className="flex flex-wrap gap-1.5">{scopes.map((s) => <button key={s} type="button" onClick={() => { const r = roles.data?.rows.find((x) => x.name === s); if (r) { focusStore.set({ kind: "role", id: r.id }); go("roles"); } }} className="rounded-md"><RolePills roles={[s]} /></button>)}</span>
          )}
        </Section>
        <AllowedIps key={k.id} k={k} editable={live} />
        <KV items={[
          ["Created by", k.created_by ?? "Unknown"],
          ["Expires", k.expires_at ? `${rel(k.expires_at)} · ${formatDateTime(k.expires_at)}` : "Never"],
          ["Last used", k.last_used_at ? `${rel(k.last_used_at)} · ${formatDateTime(k.last_used_at)}` : "Never"],
          ...(k.revoked_at ? [["Revoked", `${rel(k.revoked_at)} · ${formatDateTime(k.revoked_at)}`] as [string, string]] : []),
          ["Prefix", <Mono>{k.key_prefix}</Mono>],
        ]} />
        <p className="rounded-lg bg-sunken px-3 py-2.5 text-[12.5px] text-text-muted">Only the first 12 characters are stored. If the full key is lost, rotate it — there's no way to see it again.</p>
      </div>
    </SheetFrame>
  );
}

const IPS_HINT = "Requests from anywhere else are refused. A list here replaces the owner's; left empty, the owner's applies. Press Enter after each.";

function AllowedIps({ k, editable }: { k: AccessKey; editable: boolean }) {
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const saved = k.allowed_ips ?? [];
  const [ips, setIps] = useState(saved);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = ips.join() !== saved.join();
  const save = async () => {
    setBusy(true);
    try {
      await keysApi.setAllowedIps(k.key_prefix, ips);
      invalidate();
      toast.success("Allowed IPs saved", ips.length ? "They apply from the next request." : "The owner's list applies again.");
    } catch (e) {
      toast.error("Could not save the allowed IPs", actionError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Allowed IPs" description={editable ? IPS_HINT : undefined}>
      {!editable ? <p className="font-mono text-[13px] text-text-muted">{saved.length ? saved.join(", ") : "No list of its own"}</p> : (
        <div className="flex flex-col items-start gap-2">
          <div className="self-stretch"><ChipsInput value={ips} onChange={setIps} onPending={setPending} placeholder="10.0.0.0/8, 203.0.113.7…" /></div>
          {dirty && <Button size="sm" variant="primary" disabled={busy || pending} onClick={() => void save()}>{busy ? "Saving…" : "Save IPs"}</Button>}
        </div>
      )}
    </Section>
  );
}

const EXPIRY = [{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "1 year" }, { value: "never", label: "Never" }] as const;

/** Who the key will act as: the signed-in administrator to begin with, anyone active after a search. */
function OwnerPicker({ value, onChange, disabled }: { value: User | null; onChange: (u: User) => void; disabled?: boolean }) {
  const [changing, setChanging] = useState(false);
  const [q, setQ] = useState("");
  const search = useDebounced(q, 250);
  const found = useQuery({ queryKey: keys.users({ picker: search.trim() }), queryFn: () => usersApi.list({ q: search, status: "Active", limit: 6 }), enabled: changing && search.trim().length > 0 });
  if (value && !changing) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border-strong px-2.5 py-1.5">
        <span className="min-w-0 flex-1"><UserCell u={value} /></span>
        {!disabled && <Button size="xs" variant="ghost" onClick={() => setChanging(true)}>Change</Button>}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, username or email…" />
      <ul className="max-h-48 overflow-y-auto rounded-lg border border-border">
        {found.isError ? <li className="px-3 py-2 text-[13px] text-text-faint">{loadError(found.error)}</li>
          : !search.trim() ? <li className="px-3 py-2 text-[13px] text-text-faint">Type to find someone.</li>
          : found.isPending ? <li className="px-3 py-2 text-[13px] text-text-faint">Searching…</li>
          : found.data.rows.length === 0 ? <li className="px-3 py-2 text-[13px] text-text-faint">Nobody active matches.</li>
          : found.data.rows.map((u) => <li key={u.id}><button type="button" className="w-full px-2.5 py-1.5 text-left hover:bg-hover" onClick={() => { onChange(u); setChanging(false); setQ(""); }}><UserCell u={u} /></button></li>)}
      </ul>
      {value && <Button size="xs" variant="ghost" className="self-start" onClick={() => { setChanging(false); setQ(""); }}>Keep {nameOf(value)}</Button>}
    </div>
  );
}

function CreateKeyDialog({ rotate, onClose, onCreated }: { rotate?: AccessKey; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const auth = useAuth();
  const me = auth.username || auth.email || "";
  const [label, setLabel] = useState(rotate?.label ?? "");
  const [picked, setPicked] = useState<User | null>(null);
  const [scopes, setScopes] = useState<string[] | null>(null); // null until the owner is known (a rotation starts from the old scopes)
  const [expiry, setExpiry] = useState<string>(rotate ? (rotate.expires_at ? "90" : "never") : "90");
  const [ips, setIps] = useState<string[]>(rotate?.allowed_ips ?? []); // a replacement keeps the old key's list
  const [ipsPending, setIpsPending] = useState(false); // typed but not accepted: creating now would leave it out
  const [revokeOld, setRevokeOld] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ raw: string; prefix: string; id: string; owner: User; scopes: string[]; expiresAt: string | null; oldRevoked: boolean | null } | null>(null);
  const [show, setShow] = useState(false);
  const [stored, setStored] = useState(false);

  // The starting owner: the key's own owner when rotating, otherwise whoever is signed in.
  const start = useQuery({
    queryKey: rotate ? keys.keyOwner(rotate.user) : ["key-default-owner", me],
    queryFn: async () => (rotate ? usersApi.get(rotate.user) : (await usersApi.list({ q: me, limit: 20 })).rows.find((u) => loginOf(u) === me) ?? null),
    staleTime: 15_000,
  });
  const owner = picked ?? start.data ?? null;
  const grantable = owner ? rolesOf(owner).filter((r) => r !== SUPERUSER) : [];
  const chosen = scopes ?? (rotate ? (rotate.scopes ?? []).filter((s) => grantable.includes(s)) : []);
  const ok = !!label.trim() && chosen.length > 0 && !!owner && !ipsPending && !busy;

  const create = async () => {
    if (!ok || !owner) return;
    setBusy(true);
    setError(null);
    try {
      const r = await keysApi.create({ login: loginOf(owner), scopes: chosen, label: label.trim(), expiresInDays: expiry === "never" ? null : Number(expiry), allowedIps: ips });
      let oldRevoked: boolean | null = null;
      if (rotate && revokeOld) {
        try { await keysApi.revoke(rotate.key_prefix); oldRevoked = true; } catch (e) { oldRevoked = false; toast.error(`The new key exists, but ${rotate.key_prefix}… could not be revoked`, actionError(e)); }
      }
      invalidate();
      setMade({ raw: r.key, prefix: r.key_prefix, id: r.id, owner, scopes: chosen, expiresAt: expiry === "never" ? null : new Date(Date.now() + Number(expiry) * DAY).toISOString(), oldRevoked });
    } catch (e) {
      setError(actionError(e));
    } finally {
      setBusy(false);
    }
  };

  if (made) {
    const finish = () => { onClose(); onCreated(made.id); };
    return (
      <Dialog title="Copy your new key now" icon={<KeyRound size={16} />} onClose={() => stored && finish()} size="md"
        footer={<><span className="mr-auto flex items-center gap-2 text-[13px]"><Checkbox checked={stored} onChange={setStored} label="Stored" /> I've stored it somewhere safe</span><Button variant="primary" disabled={!stored} onClick={finish}>Done</Button></>}>
        <div className="flex flex-col gap-4">
          <p className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> This is the only time the full key is shown. After you close this, only its prefix <span className="font-mono">{made.prefix}</span> is kept.</p>
          <div className="flex items-center gap-1 rounded-lg border border-border-strong bg-sunken p-1 pl-3">
            <code className="min-w-0 flex-1 truncate font-mono text-[13px]">{show ? made.raw : `${made.prefix}${"•".repeat(31)}`}</code>
            <Button size="sm" variant="ghost" icon={show ? <EyeOff size={14} /> : <Eye size={14} />} onClick={() => setShow((v) => !v)}>{show ? "Hide" : "Show"}</Button>
            <Button size="sm" variant="primary" icon={<Copy size={14} />} onClick={() => copyText(made.raw).then(() => { toast.success("Key copied"); setStored(true); })}>Copy</Button>
          </div>
          <KV items={[["Owner", nameOf(made.owner)], ["Scopes", <RolePills roles={made.scopes} max={4} />], ["Expires", made.expiresAt ? rel(made.expiresAt) : "Never"], ...(rotate && made.oldRevoked !== null ? [["Old key", made.oldRevoked ? <span className="flex items-center gap-1 text-success"><Check size={13} /> {rotate.key_prefix}… revoked</span> : <span className="text-danger">{rotate.key_prefix}… is still active — revoke it from its page</span>] as [string, React.ReactNode]] : rotate ? [["Old key", `${rotate.key_prefix}… still works — revoke it once you've switched`] as [string, string]] : [])]} />
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={rotate ? `Rotate “${titleOf(rotate)}”` : "Create an access key"} description={rotate ? "A new key with the same owner, scopes and allowed IPs. You'll copy it once." : undefined} icon={rotate ? <RefreshCw size={16} /> : <KeyRound size={16} />} onClose={onClose} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={() => void create()}>{busy ? "Creating…" : rotate ? "Create replacement" : "Create key"}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Field label="Label" htmlFor="k-label" hint="What uses it, so you know what breaks if you revoke it."><Input id="k-label" autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Nightly ETL" /></Field>
        <Field label="Owner" hint="The key acts as this person.">
          {start.isError ? <p className="text-[13px] text-text-muted">{loadError(start.error)}</p>
            : start.isPending && !picked ? <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading…</p>
            : <OwnerPicker value={owner} disabled={!!rotate} onChange={(u) => { setPicked(u); setScopes([]); }} />}
        </Field>
        <Field label="Scopes" hint={grantable.length ? "Pick the fewest roles it needs. Only roles the owner holds can be granted." : undefined}>
          {!owner ? <p className="text-[13px] text-text-faint">Pick an owner first.</p> : grantable.length === 0 ? <p className="rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted">{nameOf(owner)} holds no role a key may carry{rolesOf(owner).includes(SUPERUSER) ? " — Superuser is never allowed on a key" : ""}. Give them a role first.</p> : (
            <div className="flex flex-wrap gap-1.5">
              {grantable.map((r) => {
                const on = chosen.includes(r);
                return <button key={r} type="button" aria-pressed={on} onClick={() => setScopes(on ? chosen.filter((x) => x !== r) : [...chosen, r])} className={cn("flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] max-sm:h-10", on ? "border-accent-500 bg-selected font-medium" : "border-border text-text-muted hover:bg-hover")}>{on && <Check size={13} />}{r}</button>;
              })}
              {rolesOf(owner).includes(SUPERUSER) && <span className="flex h-8 items-center gap-1.5 rounded-full border border-dashed border-border px-3 text-[13px] text-text-faint" title="Never allowed on an access key"><Shield size={12} /> Superuser</span>}
            </div>
          )}
        </Field>
        <Field label="Allowed IPs" hint={IPS_HINT}>
          <ChipsInput value={ips} onChange={setIps} onPending={setIpsPending} placeholder="Optional: 10.0.0.0/8, 203.0.113.7…" />
        </Field>
        <Field label="Expires" error={error}>
          <div className="flex flex-col gap-1.5">
            <Segmented label="Expires" value={expiry} onChange={setExpiry} items={EXPIRY.map((x) => ({ value: x.value, label: x.label }))} />
            <span className="text-[12px] text-text-faint">{expiry === "never" ? "Keys that never expire are the ones that leak. Prefer a date and rotate." : `On ${formatDateTime(new Date(Date.now() + Number(expiry) * DAY).toISOString()).split(",")[0]}. It shows under Expiring soon for its last week.`}</span>
          </div>
        </Field>
        {rotate && <label className="flex items-center gap-2.5 text-[13px]"><Checkbox checked={revokeOld} onChange={setRevokeOld} label="Revoke old" /> Revoke <Mono>{rotate.key_prefix}…</Mono> as soon as the new one exists</label>}
      </form>
    </Dialog>
  );
}
