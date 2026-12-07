import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Copy, Eraser, Eye, EyeOff, KeyRound, Plus, RefreshCw, Shield, Trash2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatDateTime, plural } from "../../lib/format";
import { NOW } from "../../lib/format";
import { copyText, isEditableTarget } from "../../lib/hooks";
import { currentUser, displayName, focusStore, keysStore, rolesStore, keyState, mintKey, usersStore, uid, type AccessKeyRec, type KeyState } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Button } from "../../ui/Button";
import { Checkbox, Field, Input, SearchInput, Select } from "../../ui/Inputs";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Segmented } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { Confirm, DataTable, EmptyState, FilterPills, KV, Mono, PageFrame, Section, SheetFrame, Status, Toolbar, rel, type Col } from "../kit";
import { RolePills, UserCell } from "./common";

const TONE: Record<KeyState, "success" | "warning" | "neutral" | "danger"> = { active: "success", expiring: "warning", expired: "neutral", revoked: "danger" };
const LABEL: Record<KeyState, string> = { active: "Active", expiring: "Expiring soon", expired: "Expired", revoked: "Revoked" };
type Filter = "live" | "expiring" | "ended" | "all";

export function AccessKeysPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const keys = keysStore.use();
  const users = usersStore.use();
  const focus = focusStore.use();
  const [filter, setFilter] = useState<Filter>("live");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "create" | "prune" | { revoke: AccessKeyRec } | { rotate: AccessKeyRec }>(null);

  useEffect(() => {
    if (focus?.kind === "key") { setOpen(focus.id); setFilter("all"); focusStore.set(null); }
  }, [focus]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      if (e.key.toLowerCase() === "n") { e.preventDefault(); setDialog("create"); }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  const owner = (k: AccessKeyRec) => users.find((u) => u.id === k.user);
  const ended = keys.filter((k) => keyState(k) === "expired" || keyState(k) === "revoked");
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return keys.filter((k) => {
      const st = keyState(k);
      if (filter === "live" && (st === "expired" || st === "revoked")) return false;
      if (filter === "expiring" && st !== "expiring") return false;
      if (filter === "ended" && st !== "expired" && st !== "revoked") return false;
      return !t || `${k.label} ${k.key_prefix} ${displayName(users.find((u) => u.id === k.user))} ${k.scopes.join(" ")}`.toLowerCase().includes(t);
    });
  }, [keys, users, filter, q]);

  const cols: Col<AccessKeyRec>[] = [
    { key: "label", header: "Key", cell: (k) => <span className="flex min-w-0 items-center gap-2.5"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sunken text-text-faint"><KeyRound size={15} /></span><span className="min-w-0"><span className="block truncate font-medium">{k.label}</span><span className="font-mono text-[12px] text-text-faint">{k.key_prefix}…</span></span></span>, sort: (a, b) => (a.label ?? "").localeCompare(b.label ?? "") },
    { key: "owner", header: "Owner", cell: (k) => <UserCell u={owner(k)} />, hide: "lg", sort: (a, b) => displayName(owner(a)).localeCompare(displayName(owner(b))) },
    { key: "scopes", header: "Scopes", cell: (k) => <RolePills roles={k.scopes} />, hide: "md" },
    { key: "used", header: "Last used", cell: (k) => <span className={k.last_used_at ? "text-text-muted" : "text-text-faint"}>{rel(k.last_used_at)}</span>, sort: (a, b) => (a.last_used_at ?? "").localeCompare(b.last_used_at ?? "") },
    { key: "expires", header: "Expires", cell: (k) => <Expiry k={k} />, sort: (a, b) => (a.expires_at ?? "9").localeCompare(b.expires_at ?? "9"), hide: "md" },
    { key: "state", header: "Status", cell: (k) => <Status tone={TONE[keyState(k)]}>{LABEL[keyState(k)]}</Status> },
  ];
  const openKey = keys.find((k) => k.id === open);
  const count = (f: (s: KeyState) => boolean) => keys.filter((k) => f(keyState(k))).length;

  return (
    <PageFrame
      title="Access keys"
      description="Long-lived credentials for scripts, CI and integrations. A key acts as its owner, limited to its scopes, and can never carry Superuser."
      actions={<>
        <Button icon={<Eraser size={14} />} disabled={!ended.length} onClick={() => setDialog("prune")}>Clear {ended.length} ended</Button>
        <Button variant="primary" icon={<Plus size={15} />} kbd="N" onClick={() => setDialog("create")}>Create key</Button>
      </>}
    >
      <Toolbar right={plural(rows.length, "key")}>
        <SearchInput value={q} onChange={setQ} placeholder="Label, prefix, owner, scope…" className="w-full sm:w-72" />
        <FilterPills label="Status" value={filter} onChange={setFilter} items={[
          { value: "live", label: "In use", count: count((s) => s === "active" || s === "expiring"), tone: "success" },
          { value: "expiring", label: "Expiring soon", count: count((s) => s === "expiring"), tone: "warning" },
          { value: "ended", label: "Expired or revoked", count: ended.length },
          { value: "all", label: "All", count: keys.length },
        ]} />
      </Toolbar>
      <DataTable
        label="Access keys"
        rows={rows}
        cols={cols}
        rowKey={(k) => k.id}
        onOpen={(k) => setOpen(k.id)}
        active={open}
        defaultSort={{ key: "used", desc: true }}
        rowClassName={(k) => (keyState(k) === "revoked" || keyState(k) === "expired" ? "opacity-70" : undefined)}
        empty={<EmptyState icon={<KeyRound size={20} />} title={filter === "expiring" ? "Nothing expires in the next 14 days" : "No keys here"} action={<Button variant="primary" icon={<Plus size={14} />} onClick={() => setDialog("create")}>Create key</Button>}>Keys you create show up here with when they were last used.</EmptyState>}
        card={(k) => (
          <span className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between gap-2"><span className="min-w-0"><span className="block truncate font-medium">{k.label}</span><span className="font-mono text-[12px] text-text-faint">{k.key_prefix}…</span></span><Status tone={TONE[keyState(k)]}>{LABEL[keyState(k)]}</Status></span>
            <span className="flex items-center justify-between gap-2 text-[12.5px] text-text-faint"><span>{displayName(owner(k))}</span><span>used {rel(k.last_used_at, "never")}</span></span>
          </span>
        )}
      />

      {openKey && (
        <Sheet label={`Key ${openKey.label}`} onClose={() => setOpen(null)} width={520}>
          <KeySheet k={openKey} onClose={() => setOpen(null)} onRevoke={() => setDialog({ revoke: openKey })} onRotate={() => setDialog({ rotate: openKey })} />
        </Sheet>
      )}
      {dialog === "create" && <CreateKeyDialog onClose={() => setDialog(null)} onCreated={(k) => setOpen(k.id)} />}
      {dialog && typeof dialog === "object" && "rotate" in dialog && <CreateKeyDialog rotate={dialog.rotate} onClose={() => setDialog(null)} onCreated={(k) => setOpen(k.id)} />}
      {dialog === "prune" && (
        <Confirm title={`Clear ${plural(ended.length, "ended key")}?`} icon={<Eraser size={16} />} confirm="Clear" onConfirm={() => { keysStore.set((ks) => ks.filter((k) => !ended.includes(k))); setDialog(null); toast.success(`${plural(ended.length, "key")} cleared`); }} onClose={() => setDialog(null)}>
          <p>Deletes the records of keys that are already expired or revoked. None of them can authenticate today, so nothing stops working.</p>
        </Confirm>
      )}
      {dialog && typeof dialog === "object" && "revoke" in dialog && (
        <Confirm title={`Revoke “${dialog.revoke.label}”?`} icon={<Trash2 size={16} className="text-danger" />} confirm="Revoke key" danger typeToConfirm={dialog.revoke.last_used_at && NOW.getTime() - new Date(dialog.revoke.last_used_at).getTime() < 86400000 ? dialog.revoke.label ?? undefined : undefined}
          onConfirm={() => { const id = dialog.revoke.id; keysStore.set((ks) => ks.map((k) => (k.id === id ? { ...k, revoked_at: NOW.toISOString() } : k))); setDialog(null); toast.success("Key revoked", "Requests using it are refused from now on."); }} onClose={() => setDialog(null)}>
          <p>Anything still using <Mono>{dialog.revoke.key_prefix}…</Mono> starts getting refused immediately. {dialog.revoke.last_used_at ? <>It was last used <strong className="text-text">{rel(dialog.revoke.last_used_at)}</strong>.</> : "It has never been used."}</p>
          <p>Need a replacement first? <button type="button" className="font-medium text-accent-700 underline dark:text-accent-300" onClick={() => setDialog({ rotate: dialog.revoke })}>Rotate it instead</button>.</p>
        </Confirm>
      )}
    </PageFrame>
  );
}

function Expiry({ k }: { k: AccessKeyRec }) {
  if (k.revoked_at) return <span className="text-text-faint">—</span>;
  if (!k.expires_at) return <span className="flex items-center gap-1 text-warning" title="Keys without an expiry are easy to forget"><AlertTriangle size={13} /> Never</span>;
  const st = keyState(k);
  return <span className={cn(st === "expiring" ? "font-medium text-warning" : st === "expired" ? "text-text-faint" : "text-text-muted")} title={formatDateTime(k.expires_at)}>{rel(k.expires_at)}</span>;
}

function KeySheet({ k, onClose, onRevoke, onRotate }: { k: AccessKeyRec; onClose: () => void; onRevoke: () => void; onRotate: () => void }) {
  const { go } = useWorkspace();
  const users = usersStore.use();
  const owner = users.find((u) => u.id === k.user);
  const st = keyState(k);
  const lost = k.scopes.filter((s) => !owner?.has_roles.includes(s));
  const live = st === "active" || st === "expiring";
  return (
    <SheetFrame
      title={k.label}
      leading={<span className="flex h-10 w-10 items-center justify-center rounded-lg bg-sunken text-text-muted"><KeyRound size={18} /></span>}
      subtitle={<span className="flex items-center gap-2"><Mono>{k.key_prefix}…</Mono><Status tone={TONE[st]}>{LABEL[st]}</Status></span>}
      onClose={onClose}
      footer={live ? <><Button variant="danger-ghost" icon={<Trash2 size={14} />} onClick={onRevoke}>Revoke</Button><span className="flex-1" /><Button variant="primary" icon={<RefreshCw size={14} />} onClick={onRotate}>Rotate</Button></> : undefined}
    >
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {st === "expiring" && <p className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> Expires {rel(k.expires_at)}. Rotate it now so whatever uses it doesn't break.</p>}
        {lost.length > 0 && live && <p className="flex items-start gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {displayName(owner)} no longer holds {lost.join(", ")}, so this key can't use {lost.length === 1 ? "it" : "them"}.</p>}
        <Section title="Owner"><button type="button" className="text-left" onClick={() => { focusStore.set({ kind: "user", id: k.user }); go("users"); }}><UserCell u={owner} /></button></Section>
        <Section title="Scopes" description="The key can do what these roles allow — nothing the owner can't.">
          <span className="flex flex-wrap gap-1.5">{k.scopes.map((s) => <button key={s} type="button" onClick={() => { const r = rolesStore.get().find((x) => x.name === s); if (r) { focusStore.set({ kind: "role", id: r.id }); go("roles"); } }} className="rounded-md"><RolePills roles={[s]} /></button>)}</span>
        </Section>
        <KV items={[
          ["Created", `${rel(k.created_at)} · ${formatDateTime(k.created_at)}`],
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

const EXPIRY = [{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "1 year" }, { value: "never", label: "Never" }] as const;

function CreateKeyDialog({ rotate, onClose, onCreated }: { rotate?: AccessKeyRec; onClose: () => void; onCreated: (k: AccessKeyRec) => void }) {
  const toast = useToast();
  const users = usersStore.use().filter((u) => u.status === "Active");
  const me = currentUser();
  const [label, setLabel] = useState(rotate ? `${rotate.label}` : "");
  const [ownerId, setOwnerId] = useState(rotate?.user ?? me.id);
  const owner = users.find((u) => u.id === ownerId);
  const grantable = (owner?.has_roles ?? []).filter((r) => r !== "Superuser");
  const [scopes, setScopes] = useState<string[]>(rotate ? rotate.scopes.filter((s) => grantable.includes(s)) : []);
  const [expiry, setExpiry] = useState<string>(rotate ? (rotate.expires_at ? "90" : "never") : "90");
  const [revokeOld, setRevokeOld] = useState(true);
  const [made, setMade] = useState<{ key: AccessKeyRec; raw: string } | null>(null);
  const [show, setShow] = useState(false);
  const [stored, setStored] = useState(false);
  const ok = label.trim() && scopes.length > 0;

  const create = () => {
    if (!ok) return;
    const { raw, prefix } = mintKey();
    const key: AccessKeyRec = { id: uid("key"), user: ownerId, key_prefix: prefix, label: label.trim(), scopes, created_at: NOW.toISOString(), expires_at: expiry === "never" ? null : new Date(NOW.getTime() + Number(expiry) * 86400000).toISOString(), last_used_at: null, revoked_at: null };
    keysStore.set((ks) => [key, ...ks.map((k) => (rotate && revokeOld && k.id === rotate.id ? { ...k, revoked_at: NOW.toISOString() } : k))]);
    setMade({ key, raw });
  };

  if (made) {
    const env = `ARC_API_KEY=${made.raw}`;
    return (
      <Dialog title="Copy your new key now" icon={<KeyRound size={16} />} onClose={() => stored && (onClose(), onCreated(made.key))} size="md"
        footer={<><span className="mr-auto flex items-center gap-2 text-[13px]"><Checkbox checked={stored} onChange={setStored} label="Stored" /> I've stored it somewhere safe</span><Button variant="primary" disabled={!stored} onClick={() => { onClose(); onCreated(made.key); }}>Done</Button></>}>
        <div className="flex flex-col gap-4">
          <p className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> This is the only time the full key is shown. After you close this, only its prefix <span className="font-mono">{made.key.key_prefix}</span> is kept.</p>
          <div className="flex items-center gap-1 rounded-lg border border-border-strong bg-sunken p-1 pl-3">
            <code className="min-w-0 flex-1 truncate font-mono text-[13px]">{show ? made.raw : `${made.key.key_prefix}${"•".repeat(31)}`}</code>
            <Button size="sm" variant="ghost" icon={show ? <EyeOff size={14} /> : <Eye size={14} />} onClick={() => setShow((v) => !v)}>{show ? "Hide" : "Show"}</Button>
            <Button size="sm" variant="primary" icon={<Copy size={14} />} onClick={() => copyText(made.raw).then(() => { toast.success("Key copied"); setStored(true); })}>Copy</Button>
          </div>
          <Field label="As an environment variable">
            <div className="flex items-center gap-1 rounded-lg border border-border bg-sunken p-1 pl-3">
              <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-text-muted">ARC_API_KEY={made.key.key_prefix}…</code>
              <Button size="xs" variant="ghost" icon={<Copy size={12} />} onClick={() => copyText(env).then(() => toast.success("Copied .env line"))}>Copy line</Button>
            </div>
          </Field>
          <KV items={[["Owner", displayName(owner)], ["Scopes", <RolePills roles={made.key.scopes} max={4} />], ["Expires", made.key.expires_at ? rel(made.key.expires_at) : "Never"], ...(rotate ? [["Old key", revokeOld ? <span className="flex items-center gap-1 text-success"><Check size={13} /> {rotate.key_prefix}… revoked</span> : `${rotate.key_prefix}… still works — revoke it once you've switched`] as [string, React.ReactNode]] : [])]} />
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={rotate ? `Rotate “${rotate.label}”` : "Create an access key"} description={rotate ? "A new key with the same owner and scopes. You'll copy it once." : undefined} icon={rotate ? <RefreshCw size={16} /> : <KeyRound size={16} />} onClose={onClose} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={create}>{rotate ? "Create replacement" : "Create key"}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Label" htmlFor="k-label" hint="What uses it, so you know what breaks if you revoke it."><Input id="k-label" autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Nightly ETL" /></Field>
          <Field label="Owner" htmlFor="k-owner" hint="The key acts as this person.">
            <Select id="k-owner" value={ownerId} disabled={!!rotate} onChange={(e) => { setOwnerId(e.target.value); setScopes([]); }}>
              {users.map((u) => <option key={u.id} value={u.id}>{displayName(u)}{u.id === me.id ? " (you)" : ""}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Scopes" hint={grantable.length ? "Pick the fewest roles it needs. Only roles the owner holds can be granted." : undefined}>
          {grantable.length === 0 ? <p className="rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted">{displayName(owner)} holds no role a key may carry{owner?.has_roles.includes("Superuser") ? " — Superuser is never allowed on a key" : ""}. Give them a role first.</p> : (
            <div className="flex flex-wrap gap-1.5">
              {grantable.map((r) => {
                const on = scopes.includes(r);
                return <button key={r} type="button" aria-pressed={on} onClick={() => setScopes(on ? scopes.filter((x) => x !== r) : [...scopes, r])} className={cn("flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] max-sm:h-10", on ? "border-accent-500 bg-selected font-medium" : "border-border text-text-muted hover:bg-hover")}>{on && <Check size={13} />}{r}</button>;
              })}
              {owner?.has_roles.includes("Superuser") && <span className="flex h-8 items-center gap-1.5 rounded-full border border-dashed border-border px-3 text-[13px] text-text-faint" title="Never allowed on an access key"><Shield size={12} /> Superuser</span>}
            </div>
          )}
        </Field>
        <Field label="Expires">
          <div className="flex flex-col gap-1.5">
            <Segmented label="Expires" value={expiry} onChange={setExpiry} items={EXPIRY.map((x) => ({ value: x.value, label: x.label }))} />
            <span className="text-[12px] text-text-faint">{expiry === "never" ? "Keys that never expire are the ones that leak. Prefer a date and rotate." : `On ${formatDateTime(new Date(NOW.getTime() + Number(expiry) * 86400000).toISOString()).split(",")[0]}. You'll see it under Expiring soon two weeks before.`}</span>
          </div>
        </Field>
        {rotate && <label className="flex items-center gap-2.5 text-[13px]"><Checkbox checked={revokeOld} onChange={setRevokeOld} label="Revoke old" /> Revoke <Mono>{rotate.key_prefix}…</Mono> as soon as the new one exists</label>}
      </form>
    </Dialog>
  );
}
