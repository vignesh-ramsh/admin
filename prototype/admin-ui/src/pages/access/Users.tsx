import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, Check, CheckCircle2, Copy, KeyRound, LockOpen, LogOut, Mail, MoreHorizontal, Plus, Shield, ShieldAlert, UserPlus, Users as UsersIcon } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatDateTime, formatNumber, plural } from "../../lib/format";
import { copyText, isEditableTarget } from "../../lib/hooks";
import { addUser, displayName, focusStore, keysStore, keyState, revokeSessions, rolesStore, sessionsStore, sessionState, settingsStore, updateUser, usersStore, uid, type UserRec, type UserStatus } from "../../data/admin";
import { CURRENT_USER } from "../../data/db";
import { NOW } from "../../lib/format";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { Checkbox, Field, Input, SearchInput, Select, Switch } from "../../ui/Inputs";
import { MenuItem, MenuSep, Popover } from "../../ui/Popover";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Segmented, Tabs } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { Avatar, BulkBar, Confirm, DataTable, EmptyState, FilterPills, KV, Mono, PageFrame, Section, SheetFrame, Status, Toolbar, rel, type Col } from "../kit";
import { ChipsInput, PasswordField, RolePills, STATUS_TONE, UserCell, generatePassword, isMe, strength } from "./common";

type Filter = "all" | UserStatus;

export function UsersPage() {
  usePageCrumb(null, []);
  const users = usersStore.use();
  const sessions = sessionsStore.use();
  const roles = rolesStore.use();
  const focus = focusStore.use();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [role, setRole] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [invite, setInvite] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focus?.kind === "user") {
      setOpen(focus.id);
      focusStore.set(null);
    }
  }, [focus]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key.toLowerCase() === "n") { e.preventDefault(); setInvite(true); }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  const live = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sessions) if (sessionState(s) === "active") m.set(s.user, (m.get(s.user) ?? 0) + 1);
    return m;
  }, [sessions]);
  const defaultMax = Number(settingsStore.get().find((s) => s.key === "authn_max_sessions_per_user")?.value ?? 10);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return users.filter((u) => (filter === "all" || u.status === filter) && (!role || (role === "-" ? !u.has_roles.length : u.has_roles.includes(role))) && (!t || `${u.full_name} ${u.email} ${u.username ?? ""}`.toLowerCase().includes(t)));
  }, [users, q, filter, role]);
  const count = (s: UserStatus) => users.filter((u) => u.status === s).length;

  const cols: Col<UserRec>[] = [
    { key: "name", header: "User", cell: (u) => <UserCell u={u} />, sort: (a, b) => displayName(a).localeCompare(displayName(b)) },
    { key: "roles", header: "Roles", cell: (u) => <RolePills roles={u.has_roles} />, hide: "md" },
    { key: "status", header: "Status", cell: (u) => <span className="flex flex-col"><Status tone={STATUS_TONE[u.status]}>{u.status}</Status>{u.locked_until && <span className="text-[12px] text-text-faint">unlocks {rel(u.locked_until)}</span>}</span>, sort: (a, b) => a.status.localeCompare(b.status) },
    { key: "sessions", header: "Sessions", align: "right", hide: "lg", cell: (u) => { const n = live.get(u.id) ?? 0; const max = u.max_sessions ?? defaultMax; return <span className={cn("tnum", n === 0 ? "text-text-faint" : n >= max ? "font-medium text-warning" : "")}>{n}{u.max_sessions ? <span className="text-text-faint"> / {u.max_sessions}</span> : null}</span>; }, sort: (a, b) => (live.get(a.id) ?? 0) - (live.get(b.id) ?? 0) },
    { key: "login", header: "Last sign-in", cell: (u) => <span className={u.last_login_at ? "text-text-muted" : "text-text-faint"} title={u.last_login_at ? formatDateTime(u.last_login_at) : undefined}>{rel(u.last_login_at)}</span>, sort: (a, b) => (a.last_login_at ?? "").localeCompare(b.last_login_at ?? ""), hide: "md" },
    { key: "created", header: "Added", cell: (u) => <span className="text-text-faint">{rel(u.created_at)}</span>, sort: (a, b) => a.created_at.localeCompare(b.created_at), hide: "xl" },
  ];

  const bulkStatus = (status: UserStatus) => {
    const ids = [...selected].filter((id) => !(status !== "Active" && isMe(users.find((u) => u.id === id)!)));
    const before = usersStore.get();
    ids.forEach((id) => updateUser(id, { status, locked_until: null }));
    setSelected(new Set());
    toast.success(`${plural(ids.length, "user")} ${status === "Active" ? "activated" : "deactivated"}`, ids.length < selected.size ? "You can't deactivate yourself." : undefined, { label: "Undo", run: () => before.filter((u) => ids.includes(u.id)).forEach((u) => updateUser(u.id, { status: u.status, locked_until: u.locked_until })) });
  };
  const bulkRevoke = () => {
    const ids = sessions.filter((s) => selected.has(s.user) && sessionState(s) === "active" && !s.current).map((s) => s.id);
    revokeSessions(ids);
    toast.success(`${plural(ids.length, "session")} revoked`, `Across ${plural(selected.size, "user")}.`);
    setSelected(new Set());
  };

  const openUser = users.find((u) => u.id === open);
  return (
    <PageFrame
      title="Users"
      description="Everyone who can sign in to this console or call the API, the roles they hold and where they're signed in."
      actions={<Button variant="primary" icon={<UserPlus size={15} />} kbd="N" onClick={() => setInvite(true)}>Add user</Button>}
    >
      <Toolbar right={<span className="tnum">{formatNumber(rows.length)} of {users.length}</span>}>
        <SearchInput inputRef={searchRef} value={q} onChange={setQ} placeholder="Search name, email, username…" kbd="/" className="w-full sm:w-72" />
        <FilterPills label="Status" value={filter} onChange={setFilter} items={[{ value: "all", label: "All", count: users.length }, { value: "Active", label: "Active", count: count("Active"), tone: "success" }, { value: "Inactive", label: "Inactive", count: count("Inactive"), tone: "neutral" }, { value: "Locked", label: "Locked", count: count("Locked"), tone: "danger" }]} />
        <Select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role" className="!w-auto">
          <option value="">Any role</option>
          {roles.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
          <option value="-">No role</option>
        </Select>
      </Toolbar>

      <DataTable
        label="Users"
        rows={rows}
        cols={cols}
        rowKey={(u) => u.id}
        onOpen={(u) => setOpen(u.id)}
        active={open}
        selected={selected}
        onSelected={setSelected}
        defaultSort={{ key: "login", desc: true }}
        empty={<EmptyState icon={<UsersIcon size={20} />} title="No users match" action={<Button onClick={() => { setQ(""); setFilter("all"); setRole(""); }}>Clear filters</Button>}>Try another name, or clear the status and role filters.</EmptyState>}
        card={(u) => (
          <span className="flex flex-col gap-2">
            <span className="flex items-center justify-between gap-2"><UserCell u={u} /><Status tone={STATUS_TONE[u.status]}>{u.status}</Status></span>
            <span className="flex items-center justify-between gap-2 text-[12.5px] text-text-faint"><RolePills roles={u.has_roles} /><span>{rel(u.last_login_at)}</span></span>
          </span>
        )}
      />

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="xs" variant="ghost" icon={<CheckCircle2 size={13} />} onClick={() => bulkStatus("Active")}>Activate</Button>
        <Button size="xs" variant="ghost" icon={<Ban size={13} />} onClick={() => bulkStatus("Inactive")}>Deactivate</Button>
        <Button size="xs" variant="danger-ghost" icon={<LogOut size={13} />} onClick={bulkRevoke}>Sign out</Button>
      </BulkBar>

      {openUser && (
        <Sheet label={`User ${displayName(openUser)}`} onClose={() => setOpen(null)} width={580}>
          <UserSheet key={openUser.id} user={openUser} onClose={() => setOpen(null)} />
        </Sheet>
      )}
      {invite && <InviteDialog onClose={() => setInvite(false)} onCreated={(u) => { setInvite(false); setOpen(u.id); }} />}
    </PageFrame>
  );
}

/* ================= user sheet ================= */

type UTab = "profile" | "roles" | "sessions" | "keys";

function UserSheet({ user: u, onClose }: { user: UserRec; onClose: () => void }) {
  const toast = useToast();
  const { go } = useWorkspace();
  const sessions = sessionsStore.use().filter((s) => s.user === u.id);
  const keys = keysStore.use().filter((k) => k.user === u.id);
  const roles = rolesStore.use();
  const [tab, setTab] = useState<UTab>("profile");
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<null | "password" | "deactivate">(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const [form, setForm] = useState({ full_name: u.full_name ?? "", username: u.username ?? "", max_sessions: u.max_sessions?.toString() ?? "", allowed_ips: u.allowed_ips });
  const dirty = form.full_name !== (u.full_name ?? "") || form.username !== (u.username ?? "") || form.max_sessions !== (u.max_sessions?.toString() ?? "") || form.allowed_ips.join() !== u.allowed_ips.join();
  const activeSessions = sessions.filter((s) => sessionState(s) === "active");
  const me = isMe(u);
  const usernameErr = form.username && !/^[a-z0-9._-]{3,40}$/.test(form.username) ? "3–40 lowercase letters, digits, dot, dash or underscore." : null;
  const maxErr = form.max_sessions && !(Number(form.max_sessions) >= 1 && Number.isInteger(Number(form.max_sessions))) ? "A whole number, 1 or more." : null;

  const save = () => {
    if (!dirty || usernameErr || maxErr) return;
    const before = { ...u };
    updateUser(u.id, { full_name: form.full_name.trim() || null, username: form.username || null, max_sessions: form.max_sessions ? Number(form.max_sessions) : null, allowed_ips: form.allowed_ips });
    toast.success("Profile saved", undefined, { label: "Undo", run: () => updateUser(u.id, before) });
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && !document.querySelector("[aria-modal='true']")) { e.preventDefault(); save(); }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  });

  const setStatus = (status: UserStatus) => {
    const before = { status: u.status, locked_until: u.locked_until };
    updateUser(u.id, { status, locked_until: null });
    if (status === "Inactive") revokeSessions(activeSessions.map((s) => s.id));
    toast.success(status === "Active" ? (before.status === "Locked" ? "Unlocked" : "Activated") : "Deactivated", status === "Inactive" && activeSessions.length ? `${plural(activeSessions.length, "session")} revoked.` : undefined, { label: "Undo", run: () => updateUser(u.id, before) });
    setDialog(null);
  };
  const toggleRole = (name: string) => {
    const has = u.has_roles.includes(name);
    const next = has ? u.has_roles.filter((r) => r !== name) : [...u.has_roles, name];
    updateUser(u.id, { has_roles: next });
    toast.success(has ? `Removed ${name}` : `Added ${name}`, displayName(u), { label: "Undo", run: () => updateUser(u.id, { has_roles: u.has_roles }) });
  };

  return (
    <SheetFrame
      title={displayName(u)}
      leading={<Avatar name={displayName(u)} size={42} />}
      subtitle={<span className="flex flex-wrap items-center gap-x-2 gap-y-1"><button type="button" onClick={() => copyText(u.email).then(() => toast.success("Email copied"))} className="hover:text-text">{u.email}</button><Status tone={STATUS_TONE[u.status]}>{u.status}</Status>{me && <Badge tone="accent">you</Badge>}</span>}
      actions={<IconButton ref={menuBtn} label="User actions" icon={<MoreHorizontal size={16} />} onClick={() => setMenu((v) => !v)} />}
      onClose={onClose}
      tabs={<Tabs value={tab} onChange={setTab} items={[{ value: "profile", label: "Profile" }, { value: "roles", label: "Roles", count: u.has_roles.length }, { value: "sessions", label: "Sessions", count: activeSessions.length }, { value: "keys", label: "Access keys", count: keys.filter((k) => keyState(k) !== "revoked" && keyState(k) !== "expired").length }]} />}
      footer={tab === "profile" && (dirty || usernameErr || maxErr) ? <><span className="mr-auto text-[12.5px] text-text-faint">Unsaved changes</span><Button variant="ghost" onClick={() => setForm({ full_name: u.full_name ?? "", username: u.username ?? "", max_sessions: u.max_sessions?.toString() ?? "", allowed_ips: u.allowed_ips })}>Discard</Button><Button variant="primary" kbd="⌘S" disabled={!!usernameErr || !!maxErr} onClick={save}>Save</Button></> : undefined}
    >
      {u.status === "Locked" && (
        <div className="flex items-center gap-3 border-b border-border bg-danger-bg px-5 py-2.5 text-[13px] text-danger">
          <ShieldAlert size={15} className="shrink-0" />
          <span className="flex-1">Locked after too many failed sign-ins. Unlocks {rel(u.locked_until)}.</span>
          <Button size="xs" variant="secondary" icon={<LockOpen size={13} />} onClick={() => setStatus("Active")}>Unlock now</Button>
        </div>
      )}
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {tab === "profile" && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" htmlFor="u-name"><Input id="u-name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
              <Field label="Username" htmlFor="u-username" hint="Optional. Can be used to sign in." error={usernameErr}><Input id="u-username" mono value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })} invalid={!!usernameErr} spellCheck={false} /></Field>
              <Field label="Email" htmlFor="u-email" hint="Their sign-in identity. To change it, add a new user."><Input id="u-email" value={u.email} readOnly className="text-text-muted" /></Field>
              <Field label="Max sessions" htmlFor="u-max" error={maxErr} hint={<>Empty uses the default of {settingsStore.get().find((s) => s.key === "authn_max_sessions_per_user")?.value ?? 10}.</>}><Input id="u-max" inputMode="numeric" value={form.max_sessions} onChange={(e) => setForm({ ...form, max_sessions: e.target.value.replace(/[^\d]/g, "") })} placeholder="Default" invalid={!!maxErr} /></Field>
            </div>
            <Field label="Allowed IPs" hint="Sign-ins from anywhere else are refused. Empty allows any address. Press Enter after each.">
              <ChipsInput value={form.allowed_ips} onChange={(v) => setForm({ ...form, allowed_ips: v })} placeholder="10.0.0.0/8, 203.0.113.7…" />
            </Field>
            <Section title="Account">
              <div className="flex flex-col divide-y divide-border rounded-xl border border-border">
                <div className="flex items-center gap-3 px-3.5 py-3">
                  <div className="flex-1"><p className="text-[13px] font-medium">Can sign in</p><p className="text-[12.5px] text-text-faint">{me ? "You can't deactivate your own account." : "Turning this off signs them out everywhere."}</p></div>
                  <Switch checked={u.status !== "Inactive"} disabled={me} onChange={(v) => (v ? setStatus("Active") : setDialog("deactivate"))} label="Can sign in" />
                </div>
                <div className="flex items-center gap-3 px-3.5 py-3">
                  <div className="flex-1"><p className="text-[13px] font-medium">Password</p><p className="text-[12.5px] text-text-faint">Set a new one for them, then share it securely.</p></div>
                  <Button size="sm" icon={<KeyRound size={13} />} onClick={() => setDialog("password")}>Reset password</Button>
                </div>
              </div>
            </Section>
            <KV items={[["Last sign-in", u.last_login_at ? `${rel(u.last_login_at)} · ${formatDateTime(u.last_login_at)}` : "Never"], ["Added", `${rel(u.created_at)}${u.created_by ? ` by ${u.created_by}` : ""}`], ["User id", <span className="flex items-center gap-1"><Mono>{u.id}</Mono><IconButton size="xs" label="Copy id" icon={<Copy size={12} />} onClick={() => copyText(u.id).then(() => toast.success("Copied user id"))} /></span>]]} />
          </>
        )}
        {tab === "roles" && (
          <Section title="Roles" description="Changes apply immediately. Access keys keep only scopes the owner still holds.">
            <ul className="flex flex-col gap-2">
              {roles.map((r) => {
                const on = u.has_roles.includes(r.name);
                const lock = me && r.name === "Superuser" && on;
                return (
                  <li key={r.id}>
                    <label className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors", on ? "border-accent-500 bg-selected" : "border-border hover:bg-hover", lock && "cursor-not-allowed opacity-80")}>
                      <span className="pt-0.5"><Checkbox checked={on} onChange={() => !lock && toggleRole(r.name)} label={r.name} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[13.5px] font-medium">{r.name === "Superuser" && <Shield size={13} className="text-accent-700 dark:text-accent-300" />}{r.name}</span>
                        <span className="block text-[12.5px] text-text-faint">{lock ? "You can't remove your own Superuser role." : r.name === "Superuser" ? "Everything, including managing other admins. Never allowed on an access key." : r.description ?? "No description"}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </Section>
        )}
        {tab === "sessions" && (
          <Section title={`${plural(activeSessions.length, "active session")}`} description={u.max_sessions ? `Limit ${u.max_sessions}; signing in past it ends the oldest.` : undefined} aside={activeSessions.filter((s) => !s.current).length > 1 && <Button size="sm" variant="danger-ghost" icon={<LogOut size={13} />} onClick={() => { const ids = activeSessions.filter((s) => !s.current).map((s) => s.id); revokeSessions(ids); toast.success(`${plural(ids.length, "session")} revoked`); }}>Sign out everywhere</Button>}>
            {sessions.length === 0 ? <p className="text-[13px] text-text-faint">No sessions on record.</p> : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {sessions.sort((a, b) => (b.last_seen_at ?? "").localeCompare(a.last_seen_at ?? "")).map((s) => {
                  const st = sessionState(s);
                  return (
                    <li key={s.id} className="flex items-center gap-3 px-3.5 py-2.5 text-[13px]">
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2"><span className="font-medium capitalize">{s.session_type === "api" ? "API client" : "Browser"}</span><Mono>{s.ip_address}</Mono>{s.current && <Badge tone="accent">this browser</Badge>}</p>
                        <p className="text-[12.5px] text-text-faint">Last seen {rel(s.last_seen_at)} · {st === "active" ? `expires ${rel(s.expires_at)}` : st === "revoked" ? `revoked ${rel(s.revoked_at)}` : `expired ${rel(s.expires_at)}`}</p>
                      </div>
                      {st === "active" && !s.current ? <Button size="xs" variant="ghost" onClick={() => { revokeSessions([s.id]); toast.success("Session revoked"); }}>Revoke</Button> : <Status tone={st === "active" ? "success" : "neutral"}>{st}</Status>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        )}
        {tab === "keys" && (
          <Section title="Access keys" description="Keys act as this user, limited to their scopes." aside={<Button size="sm" variant="ghost" onClick={() => go("access-keys")}>Manage keys</Button>}>
            {keys.length === 0 ? <p className="text-[13px] text-text-faint">{displayName(u)} has no access keys.</p> : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {keys.map((k) => {
                  const st = keyState(k);
                  return (
                    <li key={k.id}>
                      <button type="button" onClick={() => { focusStore.set({ kind: "key", id: k.id }); go("access-keys"); }} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-[13px] hover:bg-hover">
                        <KeyRound size={14} className="shrink-0 text-text-faint" />
                        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{k.label}</span><span className="font-mono text-[12px] text-text-faint">{k.key_prefix}…</span></span>
                        <RolePills roles={k.scopes} />
                        <Status tone={st === "active" ? "success" : st === "expiring" ? "warning" : "neutral"}>{st}</Status>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        )}
      </div>

      <Popover anchor={menuBtn.current} open={menu} onClose={() => setMenu(false)} placement="bottom-end" width={240} title="User actions" className="p-1">
        <MenuItem icon={<KeyRound size={14} />} onSelect={() => { setMenu(false); setDialog("password"); }}>Reset password…</MenuItem>
        <MenuItem icon={<LogOut size={14} />} disabled={!activeSessions.some((s) => !s.current)} onSelect={() => { setMenu(false); revokeSessions(activeSessions.filter((s) => !s.current).map((s) => s.id)); toast.success("Signed out everywhere"); }}>Sign out everywhere</MenuItem>
        <MenuItem icon={<Copy size={14} />} onSelect={() => { setMenu(false); copyText(u.id).then(() => toast.success("Copied user id")); }}>Copy user id</MenuItem>
        <MenuSep />
        {u.status === "Active" ? <MenuItem icon={<Ban size={14} />} danger disabled={me} onSelect={() => { setMenu(false); setDialog("deactivate"); }}>Deactivate…</MenuItem> : <MenuItem icon={<Check size={14} />} onSelect={() => { setMenu(false); setStatus("Active"); }}>{u.status === "Locked" ? "Unlock" : "Activate"}</MenuItem>}
      </Popover>
      {dialog === "deactivate" && (
        <Confirm title={`Deactivate ${displayName(u)}?`} icon={<Ban size={16} />} confirm="Deactivate" danger onConfirm={() => setStatus("Inactive")} onClose={() => setDialog(null)}>
          <p>They can't sign in until someone activates them again{activeSessions.length ? <>, and their <strong className="text-text">{plural(activeSessions.length, "active session")}</strong> end now</> : ""}. Their access keys stop working while they're inactive.</p>
        </Confirm>
      )}
      {dialog === "password" && <ResetPasswordDialog user={u} activeSessions={activeSessions.filter((s) => !s.current).map((s) => s.id)} onClose={() => setDialog(null)} />}
    </SheetFrame>
  );
}

function ResetPasswordDialog({ user, activeSessions, onClose }: { user: UserRec; activeSessions: string[]; onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState(generatePassword);
  const [signOut, setSignOut] = useState(true);
  const st = strength(pw);
  const done = () => {
    if (signOut) revokeSessions(activeSessions);
    copyText(pw);
    toast.success("Password reset — copied to clipboard", signOut && activeSessions.length ? `${plural(activeSessions.length, "session")} signed out.` : "Share it over a secure channel.");
    onClose();
  };
  return (
    <Dialog title={`Reset password for ${displayName(user)}`} icon={<KeyRound size={16} />} onClose={onClose} size="sm" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={st.tone === "danger"} onClick={done}>Set and copy</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="New password" hint="We generated a strong one. Type over it to choose your own."><PasswordField value={pw} onChange={setPw} autoFocus /></Field>
        <label className="flex items-center gap-2.5 text-[13px]"><Checkbox checked={signOut} onChange={setSignOut} label="Sign out" /> Sign them out of {plural(activeSessions.length, "other session")}</label>
      </div>
    </Dialog>
  );
}

function InviteDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (u: UserRec) => void }) {
  const users = usersStore.use();
  const roles = rolesStore.use();
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>(["Viewer"]);
  const [mode, setMode] = useState<"generate" | "type">("generate");
  const [pw, setPw] = useState(generatePassword);
  const [created, setCreated] = useState<UserRec | null>(null);
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const taken = users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase());
  const emailErr = email && !validEmail ? "Not a valid email address." : taken ? "Someone already uses this email." : null;
  const ok = validEmail && !taken && strength(pw).tone !== "danger";

  const create = () => {
    if (!ok) return;
    const u: UserRec = { id: uid("usr"), email: email.trim().toLowerCase(), username: null, full_name: name.trim() || null, status: "Active", has_roles: picked, max_sessions: null, allowed_ips: [], locked_until: null, last_login_at: null, created_at: NOW.toISOString(), created_by: CURRENT_USER.name };
    addUser(u);
    setCreated(u);
  };
  const details = created ? `Sign in at https://admin.acme.example\nEmail: ${created.email}\nTemporary password: ${pw}` : "";

  if (created) {
    return (
      <Dialog title={`${displayName(created)} can sign in now`} icon={<Check size={16} className="text-success" />} onClose={() => onCreated(created)} size="sm"
        footer={<><Button variant="ghost" icon={<Copy size={14} />} onClick={() => copyText(details).then(() => toast.success("Sign-in details copied"))}>Copy details</Button><Button variant="primary" onClick={() => onCreated(created)}>Done</Button></>}>
        <div className="flex flex-col gap-3 text-[13px]">
          <p className="text-text-muted">Share these over a secure channel. The password is shown only now — ask them to change it after signing in.</p>
          <pre className="whitespace-pre-wrap rounded-lg border border-border bg-sunken p-3 font-mono text-[12.5px]">{details}</pre>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title="Add a user" icon={<UserPlus size={16} />} onClose={onClose} size="md" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={create} icon={<Plus size={14} />}>Add user</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email" htmlFor="i-email" error={emailErr}><Input id="i-email" type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} leading={<Mail size={14} />} invalid={!!emailErr} placeholder="name@acme.example" /></Field>
          <Field label="Full name" htmlFor="i-name"><Input id="i-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional" /></Field>
        </div>
        <Field label="Roles" hint="You can change these any time.">
          <div className="flex flex-wrap gap-1.5">
            {roles.map((r) => {
              const on = picked.includes(r.name);
              return (
                <button key={r.id} type="button" aria-pressed={on} onClick={() => setPicked(on ? picked.filter((x) => x !== r.name) : [...picked, r.name])} className={cn("flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] max-sm:h-10", on ? "border-accent-500 bg-selected font-medium" : "border-border text-text-muted hover:bg-hover")}>
                  {on && <Check size={13} />}{r.name}
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="Password">
          <div className="flex flex-col gap-2">
            <Segmented label="Password" value={mode} onChange={(m) => { setMode(m); setPw(m === "generate" ? generatePassword() : ""); }} items={[{ value: "generate", label: "Generate one" }, { value: "type", label: "Type one" }]} />
            <PasswordField value={pw} onChange={setPw} />
          </div>
        </Field>
        {picked.includes("Superuser") && <p className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning"><ShieldAlert size={14} className="mt-0.5 shrink-0" /> Superuser can do everything, including managing you. Give it to as few people as possible.</p>}
      </form>
    </Dialog>
  );
}
