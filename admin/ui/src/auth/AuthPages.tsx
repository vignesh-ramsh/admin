import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, Eye, EyeOff, MailCheck } from "lucide-react";
import { useAuth } from "./AuthContext";
import { ApiError, requestPasswordReset, resetPassword, type ActiveSessionSummary } from "@/api/client";
import { Button } from "../ui/Button";
import { Checkbox, Field, Input } from "../ui/Inputs";
import { ARC_LOGO, useBranding } from "../branding/BrandingContext";


/* Just enough to tell a person's own devices apart in the session picker. */
function describeDevice(ua: string | null): string {
  if (!ua) return "Unknown device";
  if (/ipad/i.test(ua)) return "iPad";
  if (/iphone/i.test(ua)) return "iPhone";
  if (/android/i.test(ua)) return "Android device";
  if (/windows/i.test(ua)) return "Windows PC";
  if (/macintosh|mac os/i.test(ua)) return "Mac";
  if (/linux/i.test(ua)) return "Linux PC";
  return "Unknown device";
}

/** The card every sign-in page sits in: the logo, the company name and what the page is for, then the form, all inside it. */
function Frame({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const { logoUrl } = useBranding();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-8">
      <div className="flex w-full max-w-sm flex-col gap-6 rounded-xl border border-border bg-surface p-6 shadow-card sm:p-8">
        <div className="flex flex-col items-center text-center">
          <img src={logoUrl ?? ARC_LOGO} alt="" className={logoUrl ? "mb-3 h-11 max-w-[11rem] object-contain" : "mb-3 h-11 w-11 rounded-xl shadow-card"} />
          <h1 className="text-[18px] font-semibold tracking-[-0.01em]">{title}</h1>
          {subtitle && <p className="mt-1 text-[13px] text-text-muted">{subtitle}</p>}
        </div>
        <div className="flex flex-col gap-4">{children}</div>
      </div>
    </div>
  );
}

function ErrorLine({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger-bg px-3 py-2 text-[13px] text-danger">
      <AlertCircle size={14} className="mt-0.5 shrink-0" />
      {message}
    </div>
  );
}

const linkClass = "text-center text-[13px] text-text-muted hover:text-text";

export function LoginPage() {
  const { login, terminateSession } = useAuth();
  const { companyName } = useBranding();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set when the account is at its session limit: the person picks one to end.
  const [picker, setPicker] = useState<ActiveSessionSummary[] | null>(null);
  const [ending, setEnding] = useState<string | null>(null);

  const attempt = async () => {
    try {
      await login(identifier, password, remember ? "Extended" : "Fixed");
    } catch (err) {
      if (err instanceof ApiError && err.code === "max_sessions_reached" && err.details?.sessions) {
        setPicker(err.details.sessions as ActiveSessionSummary[]);
        return;
      }
      setError(err instanceof ApiError ? err.message : "Unable to sign in. Please try again.");
    }
  };

  // Sign in is only offered once both are filled in.
  const ready = identifier.trim() !== "" && password !== "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setError(null);
    setBusy(true);
    try {
      await attempt();
    } finally {
      setBusy(false);
    }
  };

  const endSession = async (id: string) => {
    setEnding(id);
    setError(null);
    try {
      await terminateSession(identifier, password, id);
      setPicker(null);
      setBusy(true);
      await attempt();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't end that session. Please try again.");
    } finally {
      setEnding(null);
      setBusy(false);
    }
  };

  if (picker) {
    return (
      <Frame title="Too many active sessions" subtitle="End one of these to continue on this device.">
        <div className="flex flex-col gap-2">
          {picker.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={ending !== null}
              onClick={() => endSession(s.id)}
              className="flex items-center justify-between gap-3 rounded-lg border border-border px-3.5 py-3 text-left transition-colors hover:border-danger/50 hover:bg-danger-bg disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium">{describeDevice(s.user_agent)}</span>
                <span className="block truncate text-[12px] text-text-faint">
                  {s.session_type} session{s.ip_address ? ` · ${s.ip_address}` : ""}
                  {s.expires_at ? ` · expires ${new Date(s.expires_at).toLocaleString()}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-[12px] font-semibold text-danger">{ending === s.id ? "Ending…" : "Sign out"}</span>
            </button>
          ))}
        </div>
        {error && <ErrorLine message={error} />}
        <Button disabled={ending !== null} onClick={() => { setPicker(null); setError(null); }}>
          Cancel
        </Button>
      </Frame>
    );
  }

  return (
    <Frame title={companyName} subtitle="Sign in to your workspace">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Email or username" htmlFor="identifier">
          <Input id="identifier" autoComplete="username" placeholder="you@example.com" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required autoFocus />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input
            id="password"
            type={show ? "text" : "password"}
            autoComplete="current-password"
            placeholder="••••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            trailing={
              <button type="button" tabIndex={-1} aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow((v) => !v)} className="flex h-6 w-6 items-center justify-center rounded text-text-faint hover:text-text-muted">
                {show ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            }
          />
        </Field>
        <label className="flex w-fit cursor-pointer items-center gap-2 text-[13px] text-text-muted">
          <Checkbox checked={remember} onChange={setRemember} label="Keep me signed in" />
          Keep me signed in
        </label>
        {error && <ErrorLine message={error} />}
        <div className="flex min-h-9 flex-col justify-center">
          {ready && (
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          )}
        </div>
        <Link to="/forgot-password" className={linkClass}>
          Forgot password?
        </Link>
      </form>
    </Frame>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await requestPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame title="Reset your password" subtitle="We'll email you a link if the account exists.">
      {sent ? (
        <div className="flex flex-col items-center gap-2 py-4 text-center">
          <MailCheck size={26} className="text-success" />
          <p className="text-[13px]">
            If an account exists for <strong>{email}</strong>, a reset link is on its way.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label="Email" htmlFor="email">
            <Input id="email" type="email" autoComplete="username" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </Field>
          {error && <ErrorLine message={error} />}
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Sending…" : "Send reset link"}
          </Button>
        </form>
      )}
      <Link to="/login" className={linkClass}>
        Back to sign in
      </Link>
    </Frame>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "This reset link is invalid or has expired.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame title="Set a new password">
      {done ? (
        <div className="flex flex-col items-center gap-3 py-4 text-center">
          <CheckCircle2 size={26} className="text-success" />
          <p className="text-[13px]">Your password has been reset. All existing sessions were signed out.</p>
          <Button variant="primary" className="w-full" onClick={() => navigate("/login")}>
            Continue to sign in
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label="New password" htmlFor="new-password">
            <Input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
          </Field>
          <Field label="Confirm new password" htmlFor="confirm-password">
            <Input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </Field>
          {error && <ErrorLine message={error} />}
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Resetting…" : "Reset password"}
          </Button>
        </form>
      )}
      <Link to="/login" className={linkClass}>
        Back to sign in
      </Link>
    </Frame>
  );
}
