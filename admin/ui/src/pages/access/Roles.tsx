import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { CircleAlert, KeyRound, Loader2, Lock, MoreVertical, Pencil, Plus, Shield, ShieldCheck, Trash2, UserMinus, UserPlus, X } from "lucide-react";
import { accessKeys as keysApi, roles as rolesApi, users as usersApi } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { Role } from "@/api/types";
import { cn } from "../../lib/cn";
import { plural } from "../../lib/format";
import { useDebounced } from "../../lib/hooks";
import { KEY_TONE, SUPERUSER, keyState, loginOf, nameOf, useInvalidateAccess } from "../../data/users";
import { focusStore } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { Checkbox, Field, Input, SearchInput, Switch, Textarea } from "../../ui/Inputs";
import { MenuItem, Popover } from "../../ui/Popover";
import { Dialog, Sheet } from "../../ui/Dialog";
import { useToast } from "../../ui/Toast";
import { Confirm, EmptyState, PageFrame, Section, SheetFrame, Status, Toolbar, InfiniteFooter } from "../kit";
import { STATUS_TONE, UserCell } from "./common";

const builtIn = (r: Pick<Role, "name">) => r.name === SUPERUSER;

export function RolesPage() {
  usePageCrumb(null, []);
  const [q, setQ] = useState("");
  const search = useDebounced(q, 300);
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "new" | { del: Role }>(null);
  const [menuFor, setMenuFor] = useState<{ role: Role; el: HTMLElement } | null>(null);
  const focus = focusStore.use();

  useEffect(() => {
    if (focus?.kind === "role") { setOpen(focus.id); focusStore.set(null); }
  }, [focus]);

  const list = useQuery({ queryKey: keys.roles(search.trim()), queryFn: () => rolesApi.list({ q: search, limit: 100 }), placeholderData: keepPreviousData });
  const members = useQuery({ queryKey: keys.roleMemberCounts, queryFn: rolesApi.memberCounts, staleTime: 10_000 });
  const keyCounts = useQuery({ queryKey: keys.roleKeyCounts, queryFn: rolesApi.keyCounts, staleTime: 10_000 });
  const rows = list.data?.rows ?? [];
  // The count endpoints leave out a role nobody holds, so "loaded and absent" means zero.
  const peopleIn = (name: string) => (members.isSuccess ? members.data[name] ?? 0 : undefined);
  const keysIn = (name: string) => (keyCounts.isSuccess ? keyCounts.data[name] ?? 0 : undefined);
  const openRole = rows.find((r) => r.id === open);

  return (
    <PageFrame
      title="Roles"
      description="Each plugin decides what a role may do; here you decide who holds it. A role can also scope an access key."
      actions={<Button variant="primary" icon={<Plus size={15} />} onClick={() => setDialog("new")}>New role</Button>}
    >
      <Toolbar right={list.data ? plural(list.data.total, "role") : undefined} search={<SearchInput value={q} onChange={setQ} placeholder="Find a role…" className="w-44 sm:w-72" />} />
      {list.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the roles" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the roles…</p>
      ) : rows.length === 0 ? (
        search.trim()
          ? <EmptyState icon={<ShieldCheck size={20} />} title="No role matches">Try another word.</EmptyState>
          : <EmptyState icon={<ShieldCheck size={20} />} title="No roles yet" action={<Button variant="primary" icon={<Plus size={14} />} onClick={() => setDialog("new")}>New role</Button>}>Create the first role, then give it to people.</EmptyState>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => {
            const people = peopleIn(r.name) ?? 0;
            const live = keysIn(r.name) ?? 0;
            return (
              <article key={r.id} className={cn("group relative flex flex-col gap-3 rounded-xl border bg-surface p-4 shadow-card transition-colors hover:border-border-strong", open === r.id ? "border-accent-500" : "border-border")}>
                <div className="flex items-start gap-3">
                  <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", builtIn(r) ? "bg-selected text-accent-700 dark:text-accent-300" : "bg-sunken text-text-muted")}>{builtIn(r) ? <Shield size={17} /> : <ShieldCheck size={17} />}</span>
                  <button type="button" onClick={() => setOpen(r.id)} className="min-w-0 flex-1 text-left after:absolute after:inset-0 after:rounded-xl">
                    <span className="flex items-center gap-1.5 text-[14.5px] font-semibold">{r.name}{builtIn(r) && <Badge tone="accent"><Lock size={10} /> built in</Badge>}</span>
                    <span className={cn("mt-0.5 line-clamp-2 text-[13px]", r.description ? "text-text-muted" : "italic text-text-faint")}>{r.description || "No description yet"}</span>
                  </button>
                  <IconButton size="xs" label={`Actions for ${r.name}`} icon={<MoreVertical size={15} />} className="relative z-10" onClick={(e) => setMenuFor({ role: r, el: e.currentTarget })} />
                </div>
                <div className="mt-auto text-[12.5px] text-text-faint">
                  {members.isError ? "—" : members.isPending ? "…" : people ? plural(people, "person", "people") : "Nobody yet"}
                  {live ? ` · ${plural(live, "key")}` : ""}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Popover anchor={menuFor?.el ?? null} open={!!menuFor} onClose={() => setMenuFor(null)} placement="bottom-end" width={220} title={menuFor?.role.name} className="p-1">
        {menuFor && (
          <>
            <MenuItem icon={<UserPlus size={14} />} onSelect={() => { setOpen(menuFor.role.id); setMenuFor(null); }}>Members and details</MenuItem>
            <MenuItem icon={<Trash2 size={14} />} danger disabled={builtIn(menuFor.role)} hint={builtIn(menuFor.role) ? "built in" : undefined} onSelect={() => { setDialog({ del: menuFor.role }); setMenuFor(null); }}>Delete…</MenuItem>
          </>
        )}
      </Popover>

      {openRole && (
        <Sheet label={`Role ${openRole.name}`} onClose={() => setOpen(null)} width={540}>
          <RoleSheet key={openRole.id} role={openRole} keyCount={keysIn(openRole.name)} onClose={() => setOpen(null)} onDelete={() => setDialog({ del: openRole })} />
        </Sheet>
      )}
      {dialog === "new" && <NewRoleDialog onClose={() => setDialog(null)} onCreated={(r) => { setDialog(null); setOpen(r.id); }} />}
      {dialog && typeof dialog === "object" && (
        <DeleteRole role={dialog.del} people={peopleIn(dialog.del.name)} keyCount={keysIn(dialog.del.name)} onClose={() => setDialog(null)} onDeleted={() => { setDialog(null); setOpen(null); }} />
      )}
    </PageFrame>
  );
}

function RoleSheet({ role, keyCount, onClose, onDelete }: { role: Role; keyCount: number | undefined; onClose: () => void; onDelete: () => void }) {
  const toast = useToast();
  const { go } = useWorkspace();
  const invalidate = useInvalidateAccess();
  const [desc, setDesc] = useState(role.description ?? "");
  const [saving, setSaving] = useState(false);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const addBtn = useRef<HTMLButtonElement>(null);
  const isBuiltIn = builtIn(role);

  const members = useInfiniteQuery({
    queryKey: keys.roleMembers(role.name),
    queryFn: ({ pageParam }) => usersApi.list({ role: role.name, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
  });
  const people = useMemo(() => (members.data?.pages ?? []).flatMap((p) => p.rows), [members.data]);
  const memberTotal = members.data?.pages[0]?.total;

  const roleKeys = useQuery({ queryKey: keys.roleKeys(role.name), queryFn: () => keysApi.list({ scope: role.name, limit: 50 }), enabled: !isBuiltIn });
  const owners = useQuery({ queryKey: keys.userEmails, queryFn: usersApi.emails, enabled: !isBuiltIn && !!roleKeys.data?.rows.length, staleTime: 60_000 });
  const ownerLogin = useMemo(() => new Map((owners.data ?? []).map((u) => [u.id, loginOf(u)])), [owners.data]);

  const saveDesc = async () => {
    setSaving(true);
    const before = role.description;
    try {
      await rolesApi.update(role.name, desc.trim() || null);
      invalidate();
      toast.success("Description saved", undefined, { label: "Undo", run: () => void rolesApi.update(role.name, before).then(invalidate).catch((e) => toast.error("Could not undo", actionError(e))) });
    } catch (e) {
      toast.error("Could not save the description", actionError(e));
    } finally {
      setSaving(false);
    }
  };
  const toggleMfa = async (enable: boolean) => {
    setMfaBusy(true);
    try {
      await rolesApi.setMfaRequired(role.name, enable);
      invalidate();
      toast.success(enable ? `${role.name} now requires two-factor sign-in` : `${role.name} no longer requires it`, undefined, {
        label: "Undo",
        run: () => void rolesApi.setMfaRequired(role.name, !enable).then(invalidate).catch((e) => toast.error("Could not undo", actionError(e))),
      });
    } catch (e) {
      toast.error("Could not change this", actionError(e));
    } finally {
      setMfaBusy(false);
    }
  };
  const remove = async (login: string, label: string) => {
    try {
      await usersApi.removeRole(login, role.name);
      invalidate();
      toast.success(`Removed ${label}`, `No longer ${role.name}.`, { label: "Undo", run: () => void usersApi.addRole(login, role.name).then(invalidate).catch((e) => toast.error("Could not undo", actionError(e))) });
    } catch (e) {
      toast.error(`Could not remove ${label}`, actionError(e));
    }
  };

  const keysShown = roleKeys.data?.rows ?? [];
  return (
    <SheetFrame
      title={role.name}
      leading={<span className={cn("flex h-10 w-10 items-center justify-center rounded-lg", isBuiltIn ? "bg-selected text-accent-700 dark:text-accent-300" : "bg-sunken text-text-muted")}>{isBuiltIn ? <Shield size={18} /> : <ShieldCheck size={18} />}</span>}
      subtitle={isBuiltIn ? "Built in. Full access, never allowed on an access key." : `${memberTotal === undefined ? "…" : plural(memberTotal, "member")} · ${keyCount === undefined ? "…" : plural(keyCount, "key")} scoped to it`}
      onClose={onClose}
      actions={!isBuiltIn && <IconButton label="Delete role" icon={<Trash2 size={15} />} onClick={onDelete} />}
    >
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        <Field label="Description" hint="The name can't change — users and access keys refer to it.">
          <div className="flex flex-col gap-2">
            <Textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What it's for, in a sentence." />
            {desc !== (role.description ?? "") && <span className="flex justify-end gap-2"><Button size="xs" variant="ghost" onClick={() => setDesc(role.description ?? "")}>Discard</Button><Button size="xs" variant="primary" disabled={saving} icon={<Pencil size={12} />} onClick={() => void saveDesc()}>{saving ? "Saving…" : "Save"}</Button></span>}
          </div>
        </Field>
        <div className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-3">
          <div className="flex-1"><p className="text-[13px] font-medium">Require two-factor sign-in</p><p className="text-[12.5px] text-text-faint">Every member must sign in with a signing key on top of their password. A member can also be required individually, from their own profile.</p></div>
          <Switch checked={role.enable_mfa} disabled={mfaBusy} onChange={(v) => void toggleMfa(v)} label="Require two-factor sign-in" />
        </div>
        <Section title={`Members${memberTotal === undefined ? "" : ` · ${memberTotal}`}`} aside={<Button ref={addBtn} size="sm" icon={<UserPlus size={13} />} onClick={() => setAdding(true)}>Add people</Button>}>
          {members.isError ? (
            <p className="text-[13px] text-text-muted">{loadError(members.error)} <Button size="xs" variant="ghost" onClick={() => void members.refetch()}>Try again</Button></p>
          ) : members.isPending ? (
            <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the members…</p>
          ) : people.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong px-3 py-5 text-center text-[13px] text-text-faint">Nobody holds {role.name} yet.</p>
          ) : (
            <>
              <ul className="divide-y divide-border rounded-xl border border-border">
                {people.map((u) => (
                  <li key={u.id} className="flex items-center gap-3 px-3 py-2">
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { focusStore.set({ kind: "user", id: u.id }); go("users"); }}><UserCell u={u} /></button>
                    <Status tone={STATUS_TONE[u.status]} className="max-sm:hidden">{u.status}</Status>
                    <IconButton size="xs" label={`Remove ${nameOf(u)}`} icon={<UserMinus size={14} />} onClick={() => void remove(loginOf(u), nameOf(u))} />
                  </li>
                ))}
              </ul>
              <InfiniteFooter query={members} />
            </>
          )}
        </Section>
        {!isBuiltIn && (
          <Section title={`Access keys${keyCount === undefined ? "" : ` · ${keyCount}`}`} description="Keys whose scopes include this role.">
            {roleKeys.isError ? (
              <p className="text-[13px] text-text-muted">{loadError(roleKeys.error)} <Button size="xs" variant="ghost" onClick={() => void roleKeys.refetch()}>Try again</Button></p>
            ) : roleKeys.isPending ? (
              <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the keys…</p>
            ) : keysShown.length === 0 ? (
              <p className="text-[13px] text-text-faint">No key is scoped to {role.name}.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {keysShown.map((k) => {
                  const st = keyState(k);
                  return (
                    <li key={k.id}>
                      <button type="button" onClick={() => go("access-keys")} className="flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-hover">
                        <KeyRound size={14} className="text-text-faint" />
                        <span className="flex-1 truncate font-medium">{k.label || "Unnamed key"}</span>
                        <span className="truncate text-[12.5px] text-text-faint">{ownerLogin.get(k.user) ?? ""}</span>
                        <Status tone={KEY_TONE[st]}>{st}</Status>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {roleKeys.data?.next_cursor && <p className="mt-2 text-[12.5px] text-text-faint">Showing the first {keysShown.length}. The Access keys page lists them all.</p>}
          </Section>
        )}
      </div>
      <AddMembers anchor={addBtn.current} open={adding} role={role} onClose={() => setAdding(false)} />
    </SheetFrame>
  );
}

function AddMembers({ anchor, open, role, onClose }: { anchor: HTMLElement | null; open: boolean; role: Role; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const [q, setQ] = useState("");
  const search = useDebounced(q, 300);
  const [picked, setPicked] = useState<Map<string, string>>(new Map()); // username -> shown name
  const [busy, setBusy] = useState(false);
  const cands = useInfiniteQuery({
    queryKey: keys.roleCandidates(role.name, search.trim()),
    queryFn: ({ pageParam }) => usersApi.list({ notRole: role.name, q: search, after: pageParam, limit: 30 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const people = (cands.data?.pages ?? []).flatMap((p) => p.rows);

  const add = async () => {
    const logins = [...picked.keys()];
    setBusy(true);
    const results = await Promise.allSettled(logins.map((login) => usersApi.addRole(login, role.name)));
    setBusy(false);
    invalidate();
    const done = logins.filter((_, i) => results[i].status === "fulfilled");
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (!done.length) return toast.error(`Could not add to ${role.name}`, failed ? actionError(failed.reason) : undefined);
    toast.success(`${plural(done.length, "person", "people")} added to ${role.name}`, failed ? `Some could not be added: ${actionError(failed.reason)}` : undefined, {
      label: "Undo",
      run: () => void Promise.allSettled(done.map((login) => usersApi.removeRole(login, role.name))).then(invalidate),
    });
    setPicked(new Map());
    onClose();
  };
  return (
    <Popover anchor={anchor} open={open} onClose={onClose} placement="bottom-end" width={340} title={`Add to ${role.name}`} className="flex flex-col p-0">
      <div className="p-2"><SearchInput value={q} onChange={setQ} placeholder="Name, username or email…" autoFocus /></div>
      <ul className="scrollbar-thin max-h-[300px] overflow-y-auto px-1 max-sm:max-h-[50dvh]">
        {cands.isError ? (
          <li className="px-2 py-4 text-center text-[13px] text-text-faint">{loadError(cands.error)}</li>
        ) : cands.isPending ? (
          <li className="flex items-center justify-center gap-2 px-2 py-4 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading…</li>
        ) : (
          <>
            {people.map((u) => (
              <li key={u.id}>
                <label className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-hover max-sm:py-2.5">
                  <Checkbox checked={picked.has(loginOf(u))} onChange={() => setPicked((m) => { const n = new Map(m); if (n.has(loginOf(u))) n.delete(loginOf(u)); else n.set(loginOf(u), nameOf(u)); return n; })} label={nameOf(u)} />
                  <UserCell u={u} />
                </label>
              </li>
            ))}
            {!people.length && <li className="px-2 py-4 text-center text-[13px] text-text-faint">{search.trim() ? "Nobody matches." : "Everyone already holds it."}</li>}
            <InfiniteFooter query={cands} as="li" />
          </>
        )}
      </ul>
      <div className="flex items-center gap-2 border-t border-border p-2">
        <span className="flex-1 pl-1 text-[12.5px] text-text-faint">{picked.size ? `${picked.size} selected` : "Pick people"}</span>
        <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={onClose}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!picked.size || busy} onClick={() => void add()}>{busy ? "Adding…" : "Add"}</Button>
      </div>
    </Popover>
  );
}

function NewRoleDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (r: { id: string }) => void }) {
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const n = name.trim();
  const clientError = !n ? null : !/^[A-Za-z][A-Za-z0-9 _-]{1,39}$/.test(n) ? "2–40 characters: letters, digits, space, dash or underscore, starting with a letter." : null;
  const err = clientError ?? serverError;
  const create = async () => {
    if (!n || clientError || busy) return;
    setBusy(true);
    try {
      const r = await rolesApi.create(n, desc.trim() || null);
      invalidate();
      toast.success(`${n} created`, "Add people to it next.");
      onCreated(r);
    } catch (e) {
      setServerError(actionError(e));
      setBusy(false);
    }
  };
  return (
    <Dialog title="New role" icon={<ShieldCheck size={16} />} onClose={onClose} size="sm" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!n || !!clientError || busy} onClick={() => void create()}>{busy ? "Creating…" : "Create role"}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Field label="Name" htmlFor="r-name" error={err} hint={!err ? "Permanent — plugins and keys refer to roles by name." : undefined}><Input id="r-name" autoFocus value={name} onChange={(e) => { setName(e.target.value); setServerError(null); }} invalid={!!err} placeholder="Finance Approver" /></Field>
        <Field label="Description" htmlFor="r-desc"><Textarea id="r-desc" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Approves vendor payments over 1 lakh." /></Field>
      </form>
    </Dialog>
  );
}

function DeleteRole({ role, people, keyCount, onClose, onDeleted }: { role: Role; people: number | undefined; keyCount: number | undefined; onClose: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateAccess();
  const [busy, setBusy] = useState(false);
  const ms = people ?? 0;
  const ks = keyCount ?? 0;
  const known = people !== undefined && keyCount !== undefined;
  const del = async () => {
    setBusy(true);
    try {
      const r = await rolesApi.remove(role.name);
      invalidate();
      toast.success(`${role.name} deleted`, r.users_updated ? `Removed from ${plural(r.users_updated, "user")}.` : undefined);
      onDeleted();
    } catch (e) {
      toast.error(`Could not delete ${role.name}`, actionError(e));
      setBusy(false);
    }
  };
  return (
    <Confirm title={`Delete ${role.name}?`} icon={<Trash2 size={16} className="text-danger" />} confirm={busy ? "Deleting…" : "Delete role"} danger typeToConfirm={ms || ks || !known ? role.name : undefined} onConfirm={() => void del()} onClose={onClose}>
      {!known ? (
        <p>It's removed from everyone who holds it, and access keys scoped to it lose that access. Anything they could do only through {role.name} stops working right away.</p>
      ) : ms || ks ? (
        <p>It's removed from <strong className="text-text">{plural(ms, "user")}</strong>{ks ? <>, and <strong className="text-text">{plural(ks, "access key")}</strong> scoped to it can no longer use it</> : null}. Anything those people or keys could do only through {role.name} stops working right away.</p>
      ) : <p>Nobody holds it and no key is scoped to it, so nothing else changes.</p>}
    </Confirm>
  );
}
