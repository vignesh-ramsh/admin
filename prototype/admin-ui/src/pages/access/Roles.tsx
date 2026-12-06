import { useEffect, useMemo, useRef, useState } from "react";
import { KeyRound, Lock, MoreHorizontal, Pencil, Plus, Shield, ShieldCheck, Trash2, UserMinus, UserPlus, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { plural } from "../../lib/format";
import { displayName, focusStore, keysStore, keyState, rolesStore, updateUser, usersStore, uid, type RoleRec } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { Checkbox, Field, Input, SearchInput, Textarea } from "../../ui/Inputs";
import { MenuItem, Popover } from "../../ui/Popover";
import { Dialog, Sheet } from "../../ui/Dialog";
import { useToast } from "../../ui/Toast";
import { Avatar, Confirm, EmptyState, PageFrame, Section, SheetFrame, Status, Toolbar } from "../kit";
import { STATUS_TONE, UserCell } from "./common";

export function RolesPage() {
  usePageCrumb(null, []);
  const roles = rolesStore.use();
  const users = usersStore.use();
  const keys = keysStore.use();
  const focus = focusStore.use();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "new" | { del: RoleRec }>(null);
  const [menuFor, setMenuFor] = useState<{ role: RoleRec; el: HTMLElement } | null>(null);

  useEffect(() => {
    if (focus?.kind === "role") { setOpen(focus.id); focusStore.set(null); }
  }, [focus]);

  const list = useMemo(() => roles.filter((r) => !q.trim() || `${r.name} ${r.description ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())), [roles, q]);
  const members = (r: RoleRec) => users.filter((u) => u.has_roles.includes(r.name));
  const keyCount = (r: RoleRec) => keys.filter((k) => k.scopes.includes(r.name) && keyState(k) !== "revoked" && keyState(k) !== "expired").length;
  const openRole = roles.find((r) => r.id === open);

  return (
    <PageFrame
      title="Roles"
      description="Each plugin decides what a role may do; here you decide who holds it. A role can also scope an access key."
      actions={<Button variant="primary" icon={<Plus size={15} />} onClick={() => setDialog("new")}>New role</Button>}
    >
      <Toolbar right={plural(roles.length, "role")}>
        <SearchInput value={q} onChange={setQ} placeholder="Find a role…" className="w-full sm:w-72" />
      </Toolbar>
      {list.length === 0 ? <EmptyState icon={<ShieldCheck size={20} />} title="No role matches">Try another word.</EmptyState> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((r) => {
            const ms = members(r);
            const kc = keyCount(r);
            return (
              <article key={r.id} className={cn("group relative flex flex-col gap-3 rounded-xl border bg-surface p-4 shadow-card transition-colors hover:border-border-strong", open === r.id ? "border-accent-500" : "border-border")}>
                <div className="flex items-start gap-3">
                  <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", r.builtIn ? "bg-selected text-accent-700 dark:text-accent-300" : "bg-sunken text-text-muted")}>{r.builtIn ? <Shield size={17} /> : <ShieldCheck size={17} />}</span>
                  <button type="button" onClick={() => setOpen(r.id)} className="min-w-0 flex-1 text-left after:absolute after:inset-0 after:rounded-xl">
                    <span className="flex items-center gap-1.5 text-[14.5px] font-semibold">{r.name}{r.builtIn && <Badge tone="accent"><Lock size={10} /> built in</Badge>}</span>
                    <span className={cn("mt-0.5 line-clamp-2 text-[13px]", r.description ? "text-text-muted" : "italic text-text-faint")}>{r.description ?? "No description yet"}</span>
                  </button>
                  <IconButton size="xs" label={`Actions for ${r.name}`} icon={<MoreHorizontal size={15} />} className="relative z-10" onClick={(e) => setMenuFor({ role: r, el: e.currentTarget })} />
                </div>
                <div className="mt-auto flex items-center gap-3">
                  <span className="flex -space-x-1.5">
                    {ms.slice(0, 5).map((u) => <Avatar key={u.id} name={displayName(u)} size={26} className="ring-2 ring-surface" />)}
                    {ms.length > 5 && <span className="inline-flex h-[26px] min-w-[26px] items-center justify-center rounded-full bg-active px-1.5 text-[11px] font-semibold text-text-muted ring-2 ring-surface">+{ms.length - 5}</span>}
                  </span>
                  <span className="text-[12.5px] text-text-faint">{ms.length ? plural(ms.length, "person", "people") : "Nobody yet"}{kc ? ` · ${plural(kc, "key")}` : ""}</span>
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
            <MenuItem icon={<Trash2 size={14} />} danger disabled={menuFor.role.builtIn} hint={menuFor.role.builtIn ? "built in" : undefined} onSelect={() => { setDialog({ del: menuFor.role }); setMenuFor(null); }}>Delete…</MenuItem>
          </>
        )}
      </Popover>

      {openRole && (
        <Sheet label={`Role ${openRole.name}`} onClose={() => setOpen(null)} width={540}>
          <RoleSheet key={openRole.id} role={openRole} onClose={() => setOpen(null)} onDelete={() => setDialog({ del: openRole })} />
        </Sheet>
      )}
      {dialog === "new" && <NewRoleDialog onClose={() => setDialog(null)} onCreated={(r) => { setDialog(null); setOpen(r.id); }} />}
      {dialog && typeof dialog === "object" && <DeleteRole role={dialog.del} onClose={() => setDialog(null)} onDeleted={() => { setDialog(null); setOpen(null); }} />}
    </PageFrame>
  );
}

function RoleSheet({ role, onClose, onDelete }: { role: RoleRec; onClose: () => void; onDelete: () => void }) {
  const toast = useToast();
  const { go } = useWorkspace();
  const users = usersStore.use();
  const keys = keysStore.use().filter((k) => k.scopes.includes(role.name));
  const [desc, setDesc] = useState(role.description ?? "");
  const [adding, setAdding] = useState(false);
  const addBtn = useRef<HTMLButtonElement>(null);
  const ms = users.filter((u) => u.has_roles.includes(role.name));
  const saveDesc = () => {
    const before = role.description;
    rolesStore.set((rs) => rs.map((r) => (r.id === role.id ? { ...r, description: desc.trim() || null } : r)));
    toast.success("Description saved", undefined, { label: "Undo", run: () => rolesStore.set((rs) => rs.map((r) => (r.id === role.id ? { ...r, description: before } : r))) });
  };
  const remove = (id: string) => {
    const u = users.find((x) => x.id === id)!;
    if (role.builtIn && u.has_roles.includes("Superuser") && ms.length === 1) return toast.error("Someone must stay Superuser", "Add another Superuser first.");
    updateUser(id, { has_roles: u.has_roles.filter((r) => r !== role.name) });
    toast.success(`Removed ${displayName(u)}`, `No longer ${role.name}.`, { label: "Undo", run: () => updateUser(id, { has_roles: u.has_roles }) });
  };
  return (
    <SheetFrame
      title={role.name}
      leading={<span className={cn("flex h-10 w-10 items-center justify-center rounded-lg", role.builtIn ? "bg-selected text-accent-700 dark:text-accent-300" : "bg-sunken text-text-muted")}>{role.builtIn ? <Shield size={18} /> : <ShieldCheck size={18} />}</span>}
      subtitle={role.builtIn ? "Built in. Full access, never allowed on an access key." : `${plural(ms.length, "member")} · ${plural(keys.length, "key")} scoped to it`}
      onClose={onClose}
      actions={!role.builtIn && <IconButton label="Delete role" icon={<Trash2 size={15} />} onClick={onDelete} />}
    >
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        <Field label="Description" hint="The name can't change — users and access keys refer to it.">
          <div className="flex flex-col gap-2">
            <Textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What it's for, in a sentence." />
            {desc !== (role.description ?? "") && <span className="flex justify-end gap-2"><Button size="xs" variant="ghost" onClick={() => setDesc(role.description ?? "")}>Discard</Button><Button size="xs" variant="primary" icon={<Pencil size={12} />} onClick={saveDesc}>Save</Button></span>}
          </div>
        </Field>
        <Section title={`Members · ${ms.length}`} aside={<Button ref={addBtn} size="sm" icon={<UserPlus size={13} />} onClick={() => setAdding(true)}>Add people</Button>}>
          {ms.length === 0 ? <p className="rounded-lg border border-dashed border-border-strong px-3 py-5 text-center text-[13px] text-text-faint">Nobody holds {role.name} yet.</p> : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {ms.map((u) => (
                <li key={u.id} className="flex items-center gap-3 px-3 py-2">
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { focusStore.set({ kind: "user", id: u.id }); go("users"); }}><UserCell u={u} /></button>
                  <Status tone={STATUS_TONE[u.status]} className="max-sm:hidden">{u.status}</Status>
                  <IconButton size="xs" label={`Remove ${displayName(u)}`} icon={<UserMinus size={14} />} onClick={() => remove(u.id)} />
                </li>
              ))}
            </ul>
          )}
        </Section>
        {!role.builtIn && (
          <Section title={`Access keys · ${keys.length}`} description="Keys whose scopes include this role.">
            {keys.length === 0 ? <p className="text-[13px] text-text-faint">No key is scoped to {role.name}.</p> : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {keys.map((k) => (
                  <li key={k.id}>
                    <button type="button" onClick={() => { focusStore.set({ kind: "key", id: k.id }); go("access-keys"); }} className="flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-hover">
                      <KeyRound size={14} className="text-text-faint" />
                      <span className="flex-1 truncate font-medium">{k.label}</span>
                      <span className="text-[12.5px] text-text-faint">{displayName(users.find((u) => u.id === k.user))}</span>
                      <Status tone={keyState(k) === "active" ? "success" : keyState(k) === "expiring" ? "warning" : "neutral"}>{keyState(k)}</Status>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>
      <AddMembers anchor={addBtn.current} open={adding} role={role} onClose={() => setAdding(false)} />
    </SheetFrame>
  );
}

function AddMembers({ anchor, open, role, onClose }: { anchor: HTMLElement | null; open: boolean; role: RoleRec; onClose: () => void }) {
  const toast = useToast();
  const users = usersStore.use();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const cands = users.filter((u) => !u.has_roles.includes(role.name) && (!q || `${u.full_name} ${u.email}`.toLowerCase().includes(q.toLowerCase())));
  const add = () => {
    const ids = [...picked];
    const before = users.filter((u) => picked.has(u.id));
    ids.forEach((id) => { const u = users.find((x) => x.id === id)!; updateUser(id, { has_roles: [...u.has_roles, role.name] }); });
    toast.success(`${plural(ids.length, "person", "people")} added to ${role.name}`, undefined, { label: "Undo", run: () => before.forEach((u) => updateUser(u.id, { has_roles: u.has_roles })) });
    setPicked(new Set());
    onClose();
  };
  return (
    <Popover anchor={anchor} open={open} onClose={onClose} placement="bottom-end" width={340} title={`Add to ${role.name}`} className="flex flex-col p-0">
      <div className="p-2"><SearchInput value={q} onChange={setQ} placeholder="Name or email…" autoFocus /></div>
      <ul className="scrollbar-thin max-h-[300px] overflow-y-auto px-1 max-sm:max-h-[50dvh]">
        {cands.map((u) => (
          <li key={u.id}>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-hover max-sm:py-2.5">
              <Checkbox checked={picked.has(u.id)} onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(u.id)) n.delete(u.id); else n.add(u.id); return n; })} label={displayName(u)} />
              <UserCell u={u} />
            </label>
          </li>
        ))}
        {!cands.length && <li className="px-2 py-4 text-center text-[13px] text-text-faint">Everyone already holds it.</li>}
      </ul>
      <div className="flex items-center gap-2 border-t border-border p-2">
        <span className="flex-1 pl-1 text-[12.5px] text-text-faint">{picked.size ? `${picked.size} selected` : "Pick people"}</span>
        <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={onClose}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!picked.size} onClick={add}>Add</Button>
      </div>
    </Popover>
  );
}

function NewRoleDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (r: RoleRec) => void }) {
  const roles = rolesStore.use();
  const toast = useToast();
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const n = name.trim();
  const err = !n ? null : !/^[A-Za-z][A-Za-z0-9 _-]{1,39}$/.test(n) ? "2–40 characters: letters, digits, space, dash or underscore, starting with a letter." : roles.some((r) => r.name.toLowerCase() === n.toLowerCase()) ? `${roles.find((r) => r.name.toLowerCase() === n.toLowerCase())!.name} already exists.` : n === "*" ? "Reserved." : null;
  const create = () => {
    if (!n || err) return;
    const r: RoleRec = { id: uid("role"), name: n, description: desc.trim() || null, builtIn: false };
    rolesStore.set((rs) => [...rs, r]);
    toast.success(`${n} created`, "Add people to it next.");
    onCreated(r);
  };
  return (
    <Dialog title="New role" icon={<ShieldCheck size={16} />} onClose={onClose} size="sm" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!n || !!err} onClick={create}>Create role</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <Field label="Name" htmlFor="r-name" error={err} hint={!err ? "Permanent — plugins and keys refer to roles by name." : undefined}><Input id="r-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} invalid={!!err} placeholder="Finance Approver" /></Field>
        <Field label="Description" htmlFor="r-desc"><Textarea id="r-desc" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Approves vendor payments over 1 lakh." /></Field>
      </form>
    </Dialog>
  );
}

function DeleteRole({ role, onClose, onDeleted }: { role: RoleRec; onClose: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const users = usersStore.use();
  const keys = keysStore.use();
  const ms = users.filter((u) => u.has_roles.includes(role.name));
  const ks = keys.filter((k) => k.scopes.includes(role.name));
  const del = () => {
    ms.forEach((u) => updateUser(u.id, { has_roles: u.has_roles.filter((r) => r !== role.name) }));
    keysStore.set((all) => all.map((k) => (k.scopes.includes(role.name) ? { ...k, scopes: k.scopes.filter((s) => s !== role.name) } : k)));
    rolesStore.set((rs) => rs.filter((r) => r.id !== role.id));
    toast.success(`${role.name} deleted`, ms.length ? `Removed from ${plural(ms.length, "user")}.` : undefined);
    onDeleted();
  };
  return (
    <Confirm title={`Delete ${role.name}?`} icon={<Trash2 size={16} className="text-danger" />} confirm="Delete role" danger typeToConfirm={ms.length || ks.length ? role.name : undefined} onConfirm={del} onClose={onClose}>
      {ms.length || ks.length ? (
        <p>It's removed from <strong className="text-text">{plural(ms.length, "user")}</strong>{ks.length ? <> and from the scopes of <strong className="text-text">{plural(ks.length, "access key")}</strong></> : null}. Anything those people or keys could do only through {role.name} stops working right away.</p>
      ) : <p>Nobody holds it and no key is scoped to it, so nothing else changes.</p>}
    </Confirm>
  );
}
