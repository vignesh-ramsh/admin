import { useEffect, useState, type ReactNode } from "react";
import { Copy, Eraser, Plus, RefreshCw, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { copyText } from "../../lib/hooks";
import { useAuth } from "../../auth/AuthContext";
import { loginOf, nameOf } from "../../data/users";
import type { UserStatus } from "../../api/types";
import type { Tone } from "../../ui/Badge";
import { Badge } from "../../ui/Badge";
import { IconButton } from "../../ui/Button";
import { Input, Select } from "../../ui/Inputs";
import { useToast } from "../../ui/Toast";
import { actionError } from "../../api/errors";
import { plural } from "../../lib/format";
import { Avatar, Confirm, Meter } from "../kit";

export const STATUS_TONE: Record<UserStatus, Tone> = { Active: "success", Inactive: "neutral", Locked: "danger", Flagged: "danger" };

/** Whether this is the signed-in administrator. */
export function useIsMe() {
  const { username, email } = useAuth();
  return (other: { username?: string | null; email: string } | undefined) => !!email && !!other && loginOf(other) === loginOf({ username, email });
}

export function UserCell({ u, sub }: { u: { username?: string | null; email: string; full_name?: string | null } | undefined; sub?: React.ReactNode }) {
  const isMe = useIsMe();
  const name = nameOf(u);
  const under = [u?.username, u?.email].filter((v) => v && v !== name).join(" · ");
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar name={name} size={30} />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 truncate font-medium text-text">{name}{isMe(u) && <Badge tone="accent">you</Badge>}</span>
        <span className="block truncate text-[12.5px] text-text-faint">{sub ?? under}</span>
      </span>
    </span>
  );
}

export function RolePills({ roles, max = 2 }: { roles: string[]; max?: number }) {
  if (!roles.length) return <span className="text-[12.5px] text-text-faint">No roles</span>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {roles.slice(0, max).map((r) => <Badge key={r} tone={r === "Superuser" ? "accent" : "neutral"}>{r}</Badge>)}
      {roles.length > max && <span className="text-[12px] text-text-faint" title={roles.slice(max).join(", ")}>+{roles.length - max}</span>}
    </span>
  );
}

/* ---- passwords ---- */
import { generatePassword } from "../../lib/password";
export { generatePassword };
/** A hint while typing. The server judges the real strength and says why when it refuses a password. */
const HINT_MIN_LENGTH = 12;
export function strength(pw: string): { score: number; label: string; tone: Tone } {
  const min = HINT_MIN_LENGTH;
  if (!pw) return { score: 0, label: "", tone: "neutral" };
  if (pw.length < min) return { score: 0.2, label: `At least ${min} characters`, tone: "danger" };
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const s = Math.min(1, (pw.length - min) / 10 + classes / 5);
  return s > 0.75 ? { score: s, label: "Strong", tone: "success" } : s > 0.45 ? { score: s, label: "Good", tone: "accent" } : { score: s, label: "Weak — add length or symbols", tone: "warning" };
}
export function PasswordField({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const st = strength(value);
  return (
    <div className="flex flex-col gap-1.5">
      <Input mono autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Password" spellCheck={false} autoComplete="new-password"
        trailing={<span className="flex items-center"><IconButton size="xs" label="Generate" icon={<RefreshCw size={13} />} onClick={() => onChange(generatePassword())} /><IconButton size="xs" label="Copy" icon={<Copy size={13} />} onClick={() => copyText(value)} /></span>} />
      {value && (
        <span className="flex items-center gap-2">
          <Meter value={st.score} tone={st.tone} className="w-24" />
          <span className={cn("text-[12px]", st.tone === "danger" ? "text-danger" : st.tone === "warning" ? "text-warning" : "text-text-faint")}>{st.label}</span>
        </span>
      )}
    </div>
  );
}

/* ---- chips input (allowed IPs) ---- */
const IP = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)(\/([12]?\d|3[0-2]))?$|^[0-9a-f:]{2,39}(\/\d{1,3})?$/i;
export function ChipsInput({ value, onChange, placeholder, validate = (v) => IP.test(v) || "Not an IP address or CIDR range", onPending }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; validate?: (v: string) => true | string; /** Told whether there is typed text that is not in `value` yet. */ onPending?: (pending: boolean) => void }) {
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const pending = draft.trim() !== "";
  useEffect(() => onPending?.(pending), [pending]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = () => {
    const parts = draft.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return;
    const bad = parts.map((p) => [p, validate(p)] as const).find(([, r]) => r !== true);
    if (bad) return setErr(`${bad[0]}: ${bad[1]}`);
    onChange([...new Set([...value, ...parts])]);
    setDraft("");
    setErr(null);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className={cn("flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border bg-surface px-1.5 py-1 focus-within:border-accent-500", err ? "border-danger" : "border-border-strong")}>
        {value.map((v) => (
          <span key={v} className="flex h-6 items-center gap-0.5 rounded-md bg-sunken pl-2 font-mono text-[12px] max-sm:h-8">
            {v}
            <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))} className="flex h-6 w-6 items-center justify-center rounded text-text-faint hover:text-text"><X size={11} /></button>
          </span>
        ))}
        <input value={draft} onChange={(e) => { setDraft(e.target.value); setErr(null); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1)); }} onBlur={add} placeholder={value.length ? "" : placeholder} className="h-7 min-w-[120px] flex-1 bg-transparent px-1 font-mono text-[13px] outline-none placeholder:font-sans placeholder:text-text-faint max-sm:text-[16px]" />
        {draft && <IconButton size="xs" label="Add" icon={<Plus size={13} />} onClick={add} />}
      </div>
      {err && <p className="text-[12px] text-danger">{err}</p>}
    </div>
  );
}

/* ---- "clear what has ended", shared by Sessions and Access keys ---- */
const AGES = [{ value: "30", label: "Ended over 30 days ago" }, { value: "7", label: "Ended over a week ago" }, { value: "0", label: "Every ended one" }];

export function PruneDialog({ noun, children, prune, onDone, onClose }: { noun: string; children: ReactNode; prune: (olderThanDays: number) => Promise<{ deleted: number }>; onDone: () => void; onClose: () => void }) {
  const toast = useToast();
  const [age, setAge] = useState("30");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await prune(Number(age));
      onDone();
      toast.success(r.deleted ? `${plural(r.deleted, `${noun} record`)} cleared` : "Nothing to clear", r.deleted ? undefined : `No ${noun} matched.`);
      onClose();
    } catch (e) {
      toast.error(`Could not clear the ${noun}s`, actionError(e));
      setBusy(false);
    }
  };
  return (
    <Confirm title={`Clear ended ${noun}s?`} icon={<Eraser size={16} />} confirm={busy ? "Clearing…" : "Clear"} onConfirm={() => void run()} onClose={onClose}>
      {children}
      <Select value={age} onChange={(e) => setAge(e.target.value)} aria-label="Which ones">
        {AGES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
      </Select>
    </Confirm>
  );
}
