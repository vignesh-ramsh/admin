import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Ban, Check, CheckCircle2, CircleAlert, Copy, KeyRound, Loader2, LockOpen, LogOut, Mail, MoreVertical, Plus, RotateCw, Shield, ShieldAlert, UserPlus, Users as UsersIcon } from "lucide-react";
import { accessKeys as keysApi, sessions as sessionsApi, users as usersApi } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { User, UserStatus } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatDateTime, formatNumber, plural } from "../../lib/format";
import { copyText, isEditableTarget, modalAbove, useDebounced } from "../../lib/hooks";
import { KEY_TONE, keyState, loginOf, nameOf, rolesOf, sessionState, useInvalidateAccess, useRoleList, usernameProblem } from "../../data/users";
import { focusStore } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { Checkbox, Field, Input, SearchInput, Select, Switch } from "../../ui/Inputs";
import { MenuItem, MenuSep, Popover } from "../../ui/Popover";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Segmented, Tabs } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { Avatar, BulkBar, BulkConfirm, Confirm, DataTable, EmptyState, FilterPills, KV, Mono, PageFrame, Section, SheetFrame, Status, Toolbar, rel, type Col, InfiniteFooter } from "../kit";
import { BulkRunDialog, useBulkRun } from "./BulkRun";
import { ChipsInput, PasswordField, RolePills, STATUS_TONE, UserCell, generatePassword, useIsMe } from "./common";

type Filter = "all" | UserStatus;

export function UsersPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const isMe = useIsMe();
  const invalidate = useInvalidateAccess();
  const roles = useRoleList();
  const [q, setQ] = useState("");
  const search = useDebounced(q, 300);
  const [filter, setFilter] = useState<Filter>("all");
  const [role, setRole] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<{ id: string; initial?: User } | null>(null);
  const [invite, setInvite] = useState(false);
  const [busy, setBusy] = useState(false);
  // The bulk action awaiting its "Are you sure": it runs on the ticked users, or on every match if the box is ticked.
  const [confirmAll, setConfirmAll] = useState<"Active" | "Inactive" | "sign_out" | null>(null);
  const bulk = useBulkRun();
  const searchRef = useRef<HTMLInputElement>(null);
  const focus = focusStore.use();

  useEffect(() => {
    if (focus?.kind === "user") {
      setOpen({ id: focus.id });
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

  const counts = useQuery({ queryKey: keys.userCounts, queryFn: usersApi.counts, staleTime: 10_000 });
  const request = { q: search.trim(), status: filter === "all" ? undefined : filter, role: role && role !== "-" ? role : undefined, noRole: role === "-" };
  const list = useInfiniteQuery({
    queryKey: keys.users(request),
    queryFn: ({ pageParam }) => usersApi.list({ ...request, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => (list.data?.pages ?? []).flatMap((p) => p.rows), [list.data]);
  const total = list.data?.pages[0]?.total ?? null;
  const byStatus = counts.data?.counts;
  const everyone = byStatus ? byStatus.Active + byStatus.Inactive + byStatus.Locked + byStatus.Flagged : undefined;
  const filtered = request.q !== "" || filter !== "all" || role !== "";

  const cols: Col<User>[] = [
    { key: "name", header: "User", cell: (u) => <UserCell u={u} /> },
    { key: "roles", header: "Roles", cell: (u) => <RolePills roles={rolesOf(u)} />, hide: "md" },
    { key: "status", header: "Status", cell: (u) => <span className="flex flex-col"><Status tone={STATUS_TONE[u.status]}>{u.status}</Status>{u.locked_until && u.status === "Locked" && <span className="text-[12px] text-text-faint">unlocks {rel(u.locked_until)}</span>}</span> },
    { key: "sessions", header: "Sessions", align: "right", hide: "lg", cell: (u) => <span className={cn("tnum", u.active_sessions === 0 ? "text-text-faint" : u.max_sessions && u.active_sessions >= u.max_sessions ? "font-medium text-warning" : "")}>{u.active_sessions}{u.max_sessions ? <span className="text-text-faint"> / {u.max_sessions}</span> : null}</span> },
    { key: "login", header: "Last sign-in", cell: (u) => <span className={u.last_login_at ? "text-text-muted" : "text-text-faint"} title={u.last_login_at ? formatDateTime(u.last_login_at) : undefined}>{rel(u.last_login_at)}</span>, hide: "md" },
  ];

  const ACTION_WORDS = { Active: "Activate", Inactive: "Deactivate", sign_out: "Sign out" } as const;
  /** The bulk action over every user the filter matches, a chunk at a time, with progress. */
  const runAll = (action: "Active" | "Inactive" | "sign_out") => {
    setConfirmAll(null);
    void bulk.start({
      title: `${ACTION_WORDS[action]} ${plural(total ?? 0, "user")}`,
      total: total ?? 0,
      step: (after) => usersApi.bulkByFilter({ action, q: request.q, status: request.status, role: request.role, noRole: request.noRole, after }),
      onFinish: (s) => {
        invalidate();
        setSelected(new Set());
        if (s.phase === "failed") toast.error(`${ACTION_WORDS[action]} stopped`, s.error);
      },
    });
  };
  // A different filter or search is a different set of users: nothing ticked before still describes the list.
  useEffect(() => { setSelected(new Set()); }, [search, filter, role]);
  const picked = rows.filter((u) => selected.has(u.id));
  const bulkStatus = async (status: UserStatus) => {
    const targets = picked.filter((u) => u.status !== status && !(status !== "Active" && isMe(u)));
    setBusy(true);
    const results = await Promise.allSettled(targets.map((u) => usersApi.setStatus(loginOf(u), status)));
    setBusy(false);
    invalidate();
    setSelected(new Set());
    const done = targets.filter((_, i) => results[i].status === "fulfilled");
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    const skipped = picked.length - targets.length;
    const detail = [failed ? actionError(failed.reason) : null, skipped && status !== "Active" ? "You can't deactivate yourself." : null].filter(Boolean).join(" ") || undefined;
    if (!done.length) return toast.error("Nothing changed", detail);
    toast.success(`${plural(done.length, "user")} ${status === "Active" ? "activated" : "deactivated"}`, detail, {
      label: "Undo",
      run: () => void Promise.allSettled(done.map((u) => usersApi.setStatus(loginOf(u), u.status))).then(invalidate),
    });
  };
  const bulkSignOut = async () => {
    const targets = picked.filter((u) => !isMe(u) && u.active_sessions > 0);
    setBusy(true);
    const results = await Promise.allSettled(targets.map((u) => sessionsApi.clearFor(loginOf(u))));
    setBusy(false);
    invalidate();
    setSelected(new Set());
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    const revoked = results.reduce((n, r) => n + (r.status === "fulfilled" ? r.value.revoked : 0), 0);
    if (failed && !revoked) return toast.error("Could not sign anyone out", actionError(failed.reason));
    toast.success(revoked ? `${plural(revoked, "session")} ended` : "Nobody to sign out", revoked ? `Across ${plural(targets.length, "user")}.` : "They have no live sessions, or it is you.");
  };

  return (
    <PageFrame
      title="Users"
      description="Everyone who can sign in to this console or call the API, the roles they hold and where they're signed in."
      actions={<Button variant="primary" icon={<UserPlus size={15} />} kbd="N" onClick={() => setInvite(true)}>Add user</Button>}
    >
      <Toolbar right={total === null ? undefined : <span className="tnum">{formatNumber(total)}{filtered && everyone !== undefined ? ` of ${formatNumber(everyone)}` : ""}</span>} search={<SearchInput inputRef={searchRef} value={q} onChange={setQ} placeholder="Search name, email, username…" kbd="/" className="w-44 sm:w-72" />} pills={<FilterPills
          label="Status"
          value={filter}
          onChange={(f) => { setFilter(f); setSelected(new Set()); }}
          items={[
            { value: "all", label: "All", count: everyone },
            { value: "Active", label: "Active", count: byStatus?.Active, tone: "success" },
            { value: "Inactive", label: "Inactive", count: byStatus?.Inactive, tone: "neutral" },
            { value: "Locked", label: "Locked", count: byStatus?.Locked, tone: "danger" },
            { value: "Flagged", label: "Flagged", count: byStatus?.Flagged, tone: "danger" },
          ]}
        />} filters={<Select value={role} onChange={(e) => { setRole(e.target.value); setSelected(new Set()); }} aria-label="Role" className="!w-auto">
          <option value="">Any role</option>
          {(roles.data?.rows ?? []).map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
          <option value="-">No role</option>
        </Select>} active={role ? 1 : 0} onClear={() => { setRole(""); setSelected(new Set()); }} />

      {list.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the users" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the users…</p>
      ) : (
        <>
          <DataTable
            label="Users"
            rows={rows}
            cols={cols}
            rowKey={(u) => u.id}
            onOpen={(u) => setOpen({ id: u.id, initial: u })}
            active={open?.id ?? null}
            selected={selected}
            onSelected={setSelected}
            empty={filtered
              ? <EmptyState icon={<UsersIcon size={20} />} title="No users match" action={<Button onClick={() => { setQ(""); setFilter("all"); setRole(""); }}>Clear filters</Button>}>Try another name, or clear the status and role filters.</EmptyState>
              : <EmptyState icon={<UsersIcon size={20} />} title="No users yet" action={<Button variant="primary" icon={<UserPlus size={14} />} onClick={() => setInvite(true)}>Add user</Button>}>Add the first person who can sign in.</EmptyState>}
            card={(u) => (
              <span className="flex flex-col gap-2">
                <span className="flex items-center justify-between gap-2"><UserCell u={u} /><Status tone={STATUS_TONE[u.status]}>{u.status}</Status></span>
                <span className="flex items-center justify-between gap-2 text-[12.5px] text-text-faint"><RolePills roles={rolesOf(u)} /><span>{rel(u.last_login_at)}</span></span>
              </span>
            )}
          />
          <InfiniteFooter query={list} count={rows.length} total={total} />
        </>
      )}

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="xs" variant="ghost" disabled={busy} icon={<CheckCircle2 size={13} />} onClick={() => setConfirmAll("Active")}>Activate</Button>
        <Button size="xs" variant="ghost" disabled={busy} icon={<Ban size={13} />} onClick={() => setConfirmAll("Inactive")}>Deactivate</Button>
        <Button size="xs" variant="danger-ghost" disabled={busy} icon={<LogOut size={13} />} onClick={() => setConfirmAll("sign_out")}>Sign out</Button>
      </BulkBar>
      {confirmAll && (
        <BulkConfirm
          verb={ACTION_WORDS[confirmAll]}
          noun="user"
          count={selected.size}
          matching={total}
          icon={confirmAll === "Active" ? <CheckCircle2 size={16} /> : confirmAll === "Inactive" ? <Ban size={16} /> : <LogOut size={16} />}
          danger={confirmAll !== "Active"}
          busy={busy}
          onConfirm={(every) => { const action = confirmAll; setConfirmAll(null); if (every) runAll(action); else if (action === "sign_out") void bulkSignOut(); else void bulkStatus(action); }}
          onClose={() => setConfirmAll(null)}
        >
          {confirmAll !== "Active" && <p>You and anyone holding the Superuser role are left alone.{confirmAll === "Inactive" && " Their live sessions end."}</p>}
        </BulkConfirm>
      )}
      {bulk.state && <BulkRunDialog state={bulk.state} unit="users" onStop={bulk.stop} onClose={bulk.close} />}

      {open && (
        <Sheet label="User" onClose={() => setOpen(null)} width={580}>
          <UserSheet key={open.id} id={open.id} initial={open.initial} onClose={() => setOpen(null)} />
        </Sheet>
      )}
      {invite && <InviteDialog onClose={() => setInvite(false)} onCreated={(id) => { setInvite(false); setOpen({ id }); }} />}
    </PageFrame>
  );
}

/* ================= user sheet ================= */

type UTab = "profile" | "roles" | "sessions" | "keys";

function UserSheet({ id, initial, onClose }: { id: string; initial?: User; onClose: () => void }) {
  const one = useQuery({ queryKey: keys.user(id), queryFn: () => usersApi.get(id), initialData: initial, staleTime: 5_000 });
  if (!one.data) {
    return (
      <SheetFrame title="User" onClose={onClose}>
        <div className="p-5">
          {one.isError
            ? <EmptyState icon={<CircleAlert size={20} />} title="Could not load this user" action={<Button onClick={() => void one.refetch()}>Try again</Button>}>{loadError(one.error)}</EmptyState>
            : <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading…</p>}
        </div>
      </SheetFrame>
    );
  }
  return <UserDetails user={one.data} onClose={onClose} />;
}

function UserDetails({ user: u, onClose }: { user: User; onClose: () => void }) {
  const toast = useToast();
  const { go } = useWorkspace();
  const isMe = useIsMe();
  const invalidate = useInvalidateAccess();
  const roles = useRoleList();
  const [tab, setTab] = useState<UTab>("profile");
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<null | "password" | "deactivate" | "rotate">(null);
  const [saving, setSaving] = useState(false);
  const [mfaBusy, setMfaBusy] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const baseline = { full_name: u.full_name ?? "", max_sessions: u.max_sessions?.toString() ?? "", allowed_ips: u.allowed_ips ?? [] };
  const [form, setForm] = useState(baseline);
  const dirty = form.full_name !== baseline.full_name || form.max_sessions !== baseline.max_sessions || form.allowed_ips.join() !== baseline.allowed_ips.join();
  const me = isMe(u);
  const mine = rolesOf(u);
  const maxErr = form.max_sessions && !(Number(form.max_sessions) >= 1 && Number.isInteger(Number(form.max_sessions))) ? "A whole number, 1 or more." : null;

  const sessions = useQuery({ queryKey: keys.userSessions(loginOf(u)), queryFn: () => sessionsApi.list({ login: loginOf(u), limit: 50 }), enabled: tab === "sessions" });
  const userKeys = useQuery({ queryKey: keys.userKeys(loginOf(u)), queryFn: () => keysApi.list({ login: loginOf(u), limit: 50 }), enabled: tab === "keys" });
  const liveKeys = (userKeys.data?.rows ?? []).filter((k) => ["active", "expiring"].includes(keyState(k))).length;

  /** Runs a change; on failure says why (when the server explained) and leaves the sheet as it was. */
  const act = async (title: string, fn: () => Promise<unknown>, ok: () => void) => {
    try {
      await fn();
      invalidate();
      ok();
      return true;
    } catch (e) {
      toast.error(title, actionError(e));
      return false;
    }
  };

  const save = async () => {
    if (!dirty || maxErr || saving) return;
    setSaving(true);
    await act("Could not save the profile", () => usersApi.updateProfile(loginOf(u), { full_name: form.full_name.trim(), max_sessions: form.max_sessions ? Number(form.max_sessions) : null, allowed_ips: form.allowed_ips }), () => toast.success("Profile saved"));
    setSaving(false);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && !modalAbove()) { e.preventDefault(); void save(); }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  });

  const setStatus = async (status: UserStatus) => {
    const before = u.status;
    setDialog(null);
    let ended = 0;
    await act(
      status === "Active" ? "Could not activate" : "Could not deactivate",
      async () => { ended = (await usersApi.setStatus(loginOf(u), status)).sessions_revoked; },
      () => toast.success(status === "Active" ? (before === "Locked" ? "Unlocked" : "Activated") : "Deactivated", ended ? `${plural(ended, "session")} ended.` : undefined, { label: "Undo", run: () => void usersApi.setStatus(loginOf(u), before).then(invalidate).catch((e) => toast.error("Could not undo", actionError(e))) }),
    );
  };
  const toggleRole = async (name: string) => {
    const has = mine.includes(name);
    await act(
      has ? `Could not remove ${name}` : `Could not add ${name}`,
      () => (has ? usersApi.removeRole(loginOf(u), name) : usersApi.addRole(loginOf(u), name)),
      () => toast.success(has ? `Removed ${name}` : `Added ${name}`, nameOf(u), { label: "Undo", run: () => void (has ? usersApi.addRole(loginOf(u), name) : usersApi.removeRole(loginOf(u), name)).then(invalidate).catch((e) => toast.error("Could not undo", actionError(e))) }),
    );
  };
  const revokeOne = (sessionId: string) => act("Could not end the session", () => sessionsApi.revoke(sessionId), () => toast.success("Session ended"));
  const signOutEverywhere = () => act("Could not sign them out", () => sessionsApi.clearFor(loginOf(u)), () => toast.success("Signed out everywhere"));
  const toggleMfa = async (enable: boolean) => {
    setMfaBusy(true);
    await act(
      enable ? "Could not require two-factor sign-in" : "Could not turn off two-factor sign-in",
      () => usersApi.setMfaRequired(loginOf(u), enable),
      () => toast.success(enable ? "Two-factor sign-in required" : "Two-factor sign-in no longer required", undefined, {
        label: "Undo",
        run: () => void usersApi.setMfaRequired(loginOf(u), !enable).then(invalidate).catch((e) => toast.error("Could not undo", actionError(e))),
      }),
    );
    setMfaBusy(false);
  };

  const reset = () => setForm(baseline);

  return (
    <SheetFrame
      title={nameOf(u)}
      leading={<Avatar name={nameOf(u)} size={42} />}
      subtitle={<span className="flex flex-wrap items-center gap-x-2 gap-y-1"><button type="button" onClick={() => copyText(u.email).then(() => toast.success("Email copied"))} className="hover:text-text">{u.email}</button><Status tone={STATUS_TONE[u.status]}>{u.status}</Status>{me && <Badge tone="accent">you</Badge>}</span>}
      actions={<IconButton ref={menuBtn} label="User actions" icon={<MoreVertical size={16} />} onClick={() => setMenu((v) => !v)} />}
      onClose={onClose}
      tabs={<Tabs value={tab} onChange={setTab} items={[{ value: "profile", label: "Profile" }, { value: "roles", label: "Roles", count: mine.length }, { value: "sessions", label: "Sessions", count: u.active_sessions }, { value: "keys", label: "Access keys", count: userKeys.isSuccess ? liveKeys : undefined }]} />}
      footer={tab === "profile" && (dirty || maxErr) ? <><span className="mr-auto text-[12.5px] text-text-faint">Unsaved changes</span><Button variant="ghost" onClick={reset}>Discard</Button><Button variant="primary" kbd="⌘S" disabled={!!maxErr || saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</Button></> : undefined}
    >
      {u.status === "Locked" && (
        <div className="flex items-center gap-3 border-b border-border bg-danger-bg px-5 py-2.5 text-[13px] text-danger">
          <ShieldAlert size={15} className="shrink-0" />
          <span className="flex-1">{u.locked_until ? `Locked. Marked to unlock ${rel(u.locked_until)}.` : "Locked."}</span>
          <Button size="xs" variant="secondary" icon={<LockOpen size={13} />} onClick={() => void setStatus("Active")}>Unlock now</Button>
        </div>
      )}
      {u.status === "Flagged" && (
        <div className="flex items-center gap-3 border-b border-border bg-danger-bg px-5 py-2.5 text-[13px] text-danger">
          <AlertTriangle size={15} className="shrink-0" />
          <span className="flex-1">Flagged: a signing key was submitted for sign-in when one was already on file — treated as a possible compromise. Every session was ended automatically.</span>
          <Button size="xs" variant="secondary" icon={<Check size={13} />} onClick={() => void setStatus("Active")}>Mark reviewed</Button>
        </div>
      )}
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {tab === "profile" && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" htmlFor="u-name"><Input id="u-name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
              <Field label="Username" htmlFor="u-username" hint="What they do is recorded under this name. It can't be changed."><Input id="u-username" mono value={u.username ?? ""} readOnly placeholder="Not set yet" className="text-text-muted" /></Field>
              <Field label="Email" htmlFor="u-email" hint="For password resets, and to sign in with. It can't be changed."><Input id="u-email" value={u.email} readOnly className="text-text-muted" /></Field>
              <Field label="Max sessions" htmlFor="u-max" error={maxErr} hint="New users start at 3. Empty means unlimited."><Input id="u-max" inputMode="numeric" value={form.max_sessions} onChange={(e) => setForm({ ...form, max_sessions: e.target.value.replace(/[^\d]/g, "") })} placeholder="Default" invalid={!!maxErr} /></Field>
            </div>
            <Field label="Allowed IPs" hint="Sign-ins and access keys from anywhere else are refused, except keys with their own list. Empty allows any address. Press Enter after each.">
              <ChipsInput value={form.allowed_ips} onChange={(v) => setForm({ ...form, allowed_ips: v })} placeholder="10.0.0.0/8, 203.0.113.7…" />
            </Field>
            <Section title="Account">
              <div className="flex flex-col divide-y divide-border rounded-xl border border-border">
                <div className="flex items-center gap-3 px-3.5 py-3">
                  <div className="flex-1"><p className="text-[13px] font-medium">Can sign in</p><p className="text-[12.5px] text-text-faint">{me ? "You can't deactivate your own account." : "Turning this off signs them out everywhere."}</p></div>
                  <Switch checked={u.status !== "Inactive"} disabled={me} onChange={(v) => (v ? void setStatus("Active") : setDialog("deactivate"))} label="Can sign in" />
                </div>
                <div className="flex items-center gap-3 px-3.5 py-3">
                  <div className="flex-1"><p className="text-[13px] font-medium">Password</p><p className="text-[12.5px] text-text-faint">Set a new one for them, then share it securely. It signs them out everywhere.</p></div>
                  <Button size="sm" icon={<KeyRound size={13} />} onClick={() => setDialog("password")}>Reset password</Button>
                </div>
                <div className="flex items-center gap-3 px-3.5 py-3">
                  <div className="flex-1"><p className="text-[13px] font-medium">Two-factor sign-in</p><p className="text-[12.5px] text-text-faint">{mine.some((r) => roles.data?.rows.find((x) => x.name === r)?.enable_mfa) ? "Already required by a role they hold — this only adds a requirement, never removes one." : "Requires a signing key on top of the password, for this account specifically."}</p></div>
                  <Switch checked={u.enable_mfa} disabled={mfaBusy} onChange={(v) => void toggleMfa(v)} label="Two-factor sign-in" />
                </div>
                <div className="flex items-center gap-3 px-3.5 py-3">
                  <div className="flex-1">
                    <p className="text-[13px] font-medium">Signing key</p>
                    {u.signing_key_fingerprint
                      ? <p className="flex items-center gap-1.5 text-[12.5px] text-text-faint">Enrolled <Mono className="text-text-muted">{u.signing_key_fingerprint}</Mono></p>
                      : <p className="text-[12.5px] text-text-faint">Not enrolled yet — the next sign-in that requires one will ask them to.</p>}
                  </div>
                  {u.signing_key_fingerprint && <Button size="sm" icon={<RotateCw size={13} />} onClick={() => setDialog("rotate")}>Rotate</Button>}
                </div>
              </div>
            </Section>
            <KV items={[["Last sign-in", u.last_login_at ? `${rel(u.last_login_at)} · ${formatDateTime(u.last_login_at)}` : "Never"], ["Failed sign-ins", u.failed_login_count ? `${u.failed_login_count} in a row` : "None"], ...(u.locked_until ? [["Locked until", formatDateTime(u.locked_until)] as [string, string]] : []), ["Theme", u.theme ?? "Default"], ["Added by", u.created_by ?? "Unknown"], ["Last changed by", u.updated_by ?? "Unknown"], ["User id", <span className="flex items-center gap-1"><Mono>{u.id}</Mono><IconButton size="xs" label="Copy id" icon={<Copy size={12} />} onClick={() => copyText(u.id).then(() => toast.success("Copied user id"))} /></span>]]} />
          </>
        )}
        {tab === "roles" && (
          <Section title="Roles" description="Changes apply immediately. Access keys keep only scopes the owner still holds.">
            {roles.isError ? (
              <p className="text-[13px] text-text-muted">{loadError(roles.error)} <Button size="xs" variant="ghost" onClick={() => void roles.refetch()}>Try again</Button></p>
            ) : roles.isPending ? (
              <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the roles…</p>
            ) : roles.data.rows.length === 0 ? (
              <p className="text-[13px] text-text-faint">There are no roles yet. Create one on the Roles page.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {roles.data.rows.map((r) => {
                  const on = mine.includes(r.name);
                  const lock = me && r.name === "Superuser" && on;
                  return (
                    <li key={r.id}>
                      <label className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors", on ? "border-accent-500 bg-selected" : "border-border hover:bg-hover", lock && "cursor-not-allowed opacity-80")}>
                        <span className="pt-0.5"><Checkbox checked={on} onChange={() => !lock && void toggleRole(r.name)} label={r.name} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 text-[13.5px] font-medium">{r.name === "Superuser" && <Shield size={13} className="text-accent-700 dark:text-accent-300" />}{r.name}</span>
                          <span className="block text-[12.5px] text-text-faint">{lock ? "You can't remove your own Superuser role." : r.name === "Superuser" ? "Everything, including managing other admins. Never allowed on an access key." : r.description ?? "No description"}</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        )}
        {tab === "sessions" && (
          <Section title={plural(u.active_sessions, "active session")} description={u.max_sessions ? `Limit ${u.max_sessions}; signing in past it ends the oldest.` : undefined} aside={u.active_sessions > 0 && !me && <Button size="sm" variant="danger-ghost" icon={<LogOut size={13} />} onClick={() => void signOutEverywhere()}>Sign out everywhere</Button>}>
            {sessions.isError ? (
              <p className="text-[13px] text-text-muted">{loadError(sessions.error)} <Button size="xs" variant="ghost" onClick={() => void sessions.refetch()}>Try again</Button></p>
            ) : sessions.isPending ? (
              <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the sessions…</p>
            ) : sessions.data.rows.length === 0 ? (
              <p className="text-[13px] text-text-faint">No sessions on record.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {sessions.data.rows.map((s) => {
                  const st = sessionState(s);
                  return (
                    <li key={s.id} className="flex items-center gap-3 px-3.5 py-2.5 text-[13px]">
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2"><span className="font-medium">{s.session_type}</span>{s.ip_address && <Mono>{s.ip_address}</Mono>}</p>
                        <p className="truncate text-[12.5px] text-text-faint" title={s.user_agent ?? undefined}>Last seen {rel(s.last_seen_at)} · {st === "active" ? `expires ${rel(s.expires_at)}` : st === "revoked" ? `ended ${rel(s.revoked_at)}` : `expired ${rel(s.expires_at)}`}</p>
                      </div>
                      {st === "active" && !me ? <Button size="xs" variant="ghost" onClick={() => void revokeOne(s.id)}>End</Button> : <Status tone={st === "active" ? "success" : "neutral"}>{st}</Status>}
                    </li>
                  );
                })}
              </ul>
            )}
            {sessions.data?.next_cursor && <p className="mt-2 text-[12.5px] text-text-faint">Showing the {sessions.data.rows.length} most recent. The Sessions page lists them all.</p>}
          </Section>
        )}
        {tab === "keys" && (
          <Section title="Access keys" description="Keys act as this user, limited to their scopes." aside={<Button size="sm" variant="ghost" onClick={() => go("access-keys")}>Manage keys</Button>}>
            {userKeys.isError ? (
              <p className="text-[13px] text-text-muted">{loadError(userKeys.error)} <Button size="xs" variant="ghost" onClick={() => void userKeys.refetch()}>Try again</Button></p>
            ) : userKeys.isPending ? (
              <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the keys…</p>
            ) : userKeys.data.rows.length === 0 ? (
              <p className="text-[13px] text-text-faint">{nameOf(u)} has no access keys.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {userKeys.data.rows.map((k) => {
                  const st = keyState(k);
                  return (
                    <li key={k.id} className="flex items-center gap-3 px-3.5 py-2.5 text-[13px]">
                      <KeyRound size={14} className="shrink-0 text-text-faint" />
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{k.label || "Unnamed key"}</span><span className="font-mono text-[12px] text-text-faint">{k.key_prefix}…</span></span>
                      <RolePills roles={k.scopes ?? []} />
                      <Status tone={KEY_TONE[st]}>{st}</Status>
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
        <MenuItem icon={<LogOut size={14} />} disabled={me || u.active_sessions === 0} onSelect={() => { setMenu(false); void signOutEverywhere(); }}>Sign out everywhere</MenuItem>
        <MenuItem icon={<Copy size={14} />} onSelect={() => { setMenu(false); copyText(u.id).then(() => toast.success("Copied user id")); }}>Copy user id</MenuItem>
        <MenuSep />
        {u.status === "Active" ? <MenuItem icon={<Ban size={14} />} danger disabled={me} onSelect={() => { setMenu(false); setDialog("deactivate"); }}>Deactivate…</MenuItem> : <MenuItem icon={<Check size={14} />} onSelect={() => { setMenu(false); void setStatus("Active"); }}>{u.status === "Locked" ? "Unlock" : "Activate"}</MenuItem>}
      </Popover>
      {dialog === "deactivate" && (
        <Confirm title={`Deactivate ${nameOf(u)}?`} icon={<Ban size={16} />} confirm="Deactivate" danger onConfirm={() => void setStatus("Inactive")} onClose={() => setDialog(null)}>
          <p>They can't sign in until someone activates them again{u.active_sessions ? <>, and their <strong className="text-text">{plural(u.active_sessions, "active session")}</strong> end now</> : ""}. Access keys keep their own expiry.</p>
        </Confirm>
      )}
      {dialog === "password" && <ResetPasswordDialog user={u} isMe={me} onClose={() => setDialog(null)} />}
      {dialog === "rotate" && <RotateKeyDialog user={u} onClose={() => setDialog(null)} />}
    </SheetFrame>
  );
}

function RotateKeyDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const [terminate, setTerminate] = useState(false);
  const [busy, setBusy] = useState(false);
  const rotate = async () => {
    setBusy(true);
    try {
      const r = await usersApi.rotateSigningKey(loginOf(user), terminate);
      invalidate();
      toast.success("Signing key rotated", r.sessions_revoked ? `${plural(r.sessions_revoked, "session")} ended. They must enroll a new key next time they sign in.` : "They must enroll a new key next time they sign in.");
      onClose();
    } catch (e) {
      toast.error("Could not rotate the key", actionError(e));
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Rotate signing key for ${nameOf(user)}`} icon={<RotateCw size={16} />} onClose={onClose} size="sm" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy} onClick={() => void rotate()}>{busy ? "Rotating…" : "Rotate"}</Button></>}>
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-text-muted">Clears their current key (<Mono>{user.signing_key_fingerprint}</Mono>). The next sign-in that needs one asks them to enroll a fresh key — there's no way back in with the old one.</p>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border p-3 hover:bg-hover">
          <Checkbox checked={terminate} onChange={(v) => setTerminate(v)} label="Also sign out everywhere" />
          <span className="min-w-0 flex-1"><span className="block text-[13px] font-medium">Also sign out everywhere{user.active_sessions > 0 ? ` (${plural(user.active_sessions, "active session")})` : ""}</span><span className="block text-[12.5px] text-text-faint">Rotating alone doesn't end their current sessions — tick this if you think the account itself is compromised right now.</span></span>
        </label>
      </div>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, isMe, onClose }: { user: User; isMe: boolean; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const [pw, setPw] = useState(generatePassword);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await usersApi.setPassword(loginOf(user), pw);
      invalidate();
      void copyText(pw);
      toast.success("Password reset — copied to clipboard", r.sessions_revoked ? `${plural(r.sessions_revoked, "session")} ended. Share it over a secure channel.` : "Share it over a secure channel.");
      onClose();
    } catch (e) {
      setError(actionError(e));
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Reset password for ${nameOf(user)}`} icon={<KeyRound size={16} />} onClose={onClose} size="sm" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!pw || busy} onClick={() => void done()}>{busy ? "Setting…" : "Set and copy"}</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="New password" hint="We generated a strong one. Type over it to choose your own." error={error}><PasswordField value={pw} onChange={(v) => { setPw(v); setError(null); }} autoFocus /></Field>
        <p className="text-[12.5px] text-text-faint">{isMe ? "This is your own account: you will be signed out too." : "They are signed out everywhere, so the old password stops working at once."}</p>
      </div>
    </Dialog>
  );
}

function InviteDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const roles = useRoleList();
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<"generate" | "type">("generate");
  const [pw, setPw] = useState(generatePassword);
  const [created, setCreated] = useState<{ user: { id: string; username: string; email: string; full_name: string }; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const emailErr = email && !validEmail ? "Not a valid email address." : null;
  const usernameErr = usernameProblem(username.trim());
  const ok = !!username.trim() && !usernameErr && validEmail && !!pw && !busy;

  const create = async () => {
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const r = await usersApi.create({ username: username.trim(), email: email.trim(), password: pw, roles: picked, full_name: name });
      invalidate();
      // the server answers with the id only: the dialog shows what was typed, with the names as the server stores them
      setCreated({ user: { id: r.id, username: username.trim().toLowerCase(), email: email.trim().toLowerCase(), full_name: name.trim() }, password: pw });
    } catch (e) {
      setError(actionError(e));
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    const { user, password } = created;
    const details = `Sign in at ${window.location.origin}/admin\nUsername: ${user.username}\nTemporary password: ${password}`;
    return (
      <Dialog title={`${nameOf(user)} can sign in now`} icon={<Check size={16} className="text-success" />} onClose={() => onCreated(user.id)} size="sm"
        footer={<><Button variant="ghost" icon={<Copy size={14} />} onClick={() => copyText(details).then(() => toast.success("Sign-in details copied"))}>Copy details</Button><Button variant="primary" onClick={() => onCreated(user.id)}>Done</Button></>}>
        <div className="flex flex-col gap-3 text-[13px]">
          <p className="text-text-muted">Share these over a secure channel. The password is shown only now — ask them to change it after signing in.</p>
          <pre className="whitespace-pre-wrap rounded-lg border border-border bg-sunken p-3 font-mono text-[12.5px]">{details}</pre>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title="Add a user" icon={<UserPlus size={16} />} onClose={onClose} size="md" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={() => void create()} icon={<Plus size={14} />}>{busy ? "Adding…" : "Add user"}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" htmlFor="i-username" error={usernameErr} hint="Can't be changed later."><Input id="i-username" mono autoFocus value={username} onChange={(e) => { setUsername(e.target.value.toLowerCase()); setError(null); }} invalid={!!usernameErr} autoComplete="off" spellCheck={false} aria-required /></Field>
          <Field label="Email" htmlFor="i-email" error={emailErr}><Input id="i-email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setError(null); }} leading={<Mail size={14} />} invalid={!!emailErr} placeholder="name@acme.example" /></Field>
          <Field label="Full name" htmlFor="i-name" className="sm:col-span-2"><Input id="i-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional" /></Field>
        </div>
        <Field label="Roles" hint="You can change these any time.">
          {roles.isError ? <p className="text-[13px] text-text-muted">{loadError(roles.error)}</p> : (
            <div className="flex flex-wrap gap-1.5">
              {(roles.data?.rows ?? []).map((r) => {
                const on = picked.includes(r.name);
                return (
                  <button key={r.id} type="button" aria-pressed={on} onClick={() => setPicked(on ? picked.filter((x) => x !== r.name) : [...picked, r.name])} className={cn("flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] max-sm:h-10", on ? "border-accent-500 bg-selected font-medium" : "border-border text-text-muted hover:bg-hover")}>
                    {on && <Check size={13} />}{r.name}
                  </button>
                );
              })}
              {roles.isSuccess && roles.data.rows.length === 0 && <span className="text-[13px] text-text-faint">No roles exist yet.</span>}
            </div>
          )}
        </Field>
        <Field label="Password" error={error}>
          <div className="flex flex-col gap-2">
            <Segmented label="Password" value={mode} onChange={(m) => { setMode(m); setPw(m === "generate" ? generatePassword() : ""); setError(null); }} items={[{ value: "generate", label: "Generate one" }, { value: "type", label: "Type one" }]} />
            <PasswordField value={pw} onChange={(v) => { setPw(v); setError(null); }} />
          </div>
        </Field>
        {picked.includes("Superuser") && <p className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning"><ShieldAlert size={14} className="mt-0.5 shrink-0" /> Superuser can do everything, including managing you. Give it to as few people as possible.</p>}
      </form>
    </Dialog>
  );
}
