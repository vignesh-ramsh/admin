import { useEffect, useMemo, useState } from "react";
import { Info, Lock, Plug, Plus, Star, Trash2 } from "lucide-react";
import clsx from "clsx";
import { call, ApiError } from "../../api/client";
import type {
  FilerStorageEntry,
  FilerStorageTestResult,
} from "../../api/types";
import { useFilerStorages } from "../../hooks/useFilerStorages";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { TextInput, Select, Switch } from "../../components/Field";
import { ConfirmModal } from "../../components/Modal";
import { LoadingBlock, ErrorBlock } from "../../components/States";
import { useToast } from "../../components/Toast";
import { formatBytes } from "./filerUtils";

const TITLE_HINT =
  "Lowercase letters, numbers and dashes, e.g. contracts-vault.";

const KIND_LABEL: Record<string, string> = {
  local: "Local disk",
  s3: "S3",
  crate: "Crate",
};

const ENDPOINT_PLACEHOLDER: Record<string, string> = {
  s3: "http://rustfs:9000",
  crate: "http://127.0.0.1:8080",
};

interface Draft {
  isNew: boolean;
  title: string;
  kind: "s3" | "crate";
  endpoint: string;
  bucket: string;
  region: string;
  key_id_ref: string;
  secret_ref: string;
  redirect_always: boolean;
  redirect_over_mb: string;
  uploads_enabled: boolean;
  options: Record<string, unknown>;
}

function blankDraft(kind: "s3" | "crate"): Draft {
  return {
    isNew: true,
    title: "",
    kind,
    endpoint: "",
    bucket: "",
    region: "",
    key_id_ref: "",
    secret_ref: "",
    redirect_always: false,
    redirect_over_mb: "0",
    uploads_enabled: true,
    options: {},
  };
}

function draftOf(s: FilerStorageEntry): Draft {
  return {
    isNew: false,
    title: s.title,
    kind: s.kind === "crate" ? "crate" : "s3",
    endpoint: s.endpoint,
    bucket: s.bucket,
    region: s.region,
    key_id_ref: s.key_id_ref,
    secret_ref: s.secret_ref,
    redirect_always: s.redirect_always,
    redirect_over_mb: String(s.redirect_over_mb ?? 0),
    uploads_enabled: s.uploads_enabled,
    options: s.options ?? {},
  };
}

export function FilerStoragesTab() {
  const toast = useToast();
  const { data, loading, error, reload } = useFilerStorages();
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<FilerStorageTestResult | null>(
    null,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const storages = data?.storages ?? [];
  const secretKeys = data?.secret_keys ?? [];
  const defaultTitle = data?.default ?? "local";
  const current = useMemo(
    () => storages.find((s) => s.title === selected) ?? null,
    [storages, selected],
  );

  // Select the first storage once the list arrives, and load the form from whichever one is selected.
  useEffect(() => {
    if (!data || adding) return;
    const pick =
      storages.find((s) => s.title === selected) ?? storages[0] ?? null;
    if (pick && pick.title !== selected) setSelected(pick.title);
    setDraft(pick && !pick.built_in ? draftOf(pick) : null);
    setTestResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, selected, adding]);

  if (loading && !data) return <LoadingBlock label="Loading storages…" />;
  if (error) return <ErrorBlock message={error} onRetry={reload} />;
  if (!data) return null;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => (d ? { ...d, [key]: value } : d));

  const startAdd = (kind: "s3" | "crate") => {
    setAdding(true);
    setSelected(null);
    setDraft(blankDraft(kind));
    setTestResult(null);
  };

  const pick = (title: string) => {
    setAdding(false);
    setSelected(title);
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await call("save_filer_storage", {
        values: {
          title: draft.title.trim(),
          kind: draft.kind,
          endpoint: draft.endpoint.trim(),
          bucket: draft.kind === "s3" ? draft.bucket.trim() : "",
          region: draft.kind === "s3" ? draft.region.trim() : "",
          key_id_ref: draft.kind === "s3" ? draft.key_id_ref : "",
          secret_ref: draft.secret_ref,
          redirect_always: draft.redirect_always,
          redirect_over_mb: Number(draft.redirect_over_mb || 0),
          uploads_enabled: draft.uploads_enabled,
          options: draft.options,
        },
      });
      toast.success(`Saved ${draft.title.trim()}.`);
      setAdding(false);
      setSelected(draft.title.trim());
      reload();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    if (!current || draft?.isNew) return;
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(
        await call<FilerStorageTestResult>("test_filer_storage", {
          title: current.title,
        }),
      );
    } catch (err) {
      setTestResult({
        ok: false,
        detail:
          err instanceof ApiError ? err.message : "The test could not run",
        ms: 0,
      });
    } finally {
      setTesting(false);
    }
  };

  const makeDefault = async () => {
    if (!current) return;
    try {
      await call("set_default_filer_storage", { title: current.title });
      toast.success(`${current.title} is now the default.`);
      reload();
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Failed to set the default",
      );
    }
  };

  const remove = async () => {
    if (!current) return;
    setDeleting(true);
    try {
      await call("delete_filer_storage", { title: current.title });
      toast.success(`Deleted ${current.title}.`);
      setConfirmDelete(false);
      setSelected(null);
      reload();
    } catch (err) {
      setConfirmDelete(false);
      toast.error(err instanceof ApiError ? err.message : "Failed to delete");
    } finally {
      setDeleting(false);
    }
  };

  const noSecrets = secretKeys.length === 0;
  // A plain array, not a Fragment: Select reads its direct <option> children and does not look inside a Fragment.
  const secretOptions = (blankLabel: string, current: string) => {
    const names = current && !secretKeys.includes(current) ? [current, ...secretKeys] : secretKeys;
    return [
      <option key="" value="">
        {blankLabel}
      </option>,
      // a name saved earlier that no longer exists as a secret stays visible instead of silently vanishing
      ...names.map((k) => (
        <option key={k} value={k}>
          {k}
        </option>
      )),
    ];
  };

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <Button
            size="sm"
            icon={<Plus size={14} />}
            onClick={() => startAdd("s3")}
          >
            S3 bucket
          </Button>
          <Button
            size="sm"
            icon={<Plus size={14} />}
            onClick={() => startAdd("crate")}
          >
            Crate vault
          </Button>
        </div>
        <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-2">
          {storages.map((s) => (
            <button
              key={s.title}
              type="button"
              onClick={() => pick(s.title)}
              className={clsx(
                "w-full rounded-md px-2.5 py-2 text-left transition-colors",
                !adding && selected === s.title
                  ? "bg-accent-100 dark:bg-accent-900/40"
                  : "hover:bg-neutral-100 dark:hover:bg-neutral-800",
              )}
            >
              <div className="flex items-center gap-1.5 text-sm font-medium text-text">
                <span className="truncate">{s.title}</span>
                {s.title === defaultTitle && (
                  <Star
                    size={12}
                    className="shrink-0 text-accent-600"
                    aria-label="Default storage"
                  />
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
                <span>{KIND_LABEL[s.kind]}</span>
                <span>
                  · {s.files.toLocaleString()} file{s.files === 1 ? "" : "s"} ·{" "}
                  {formatBytes(s.bytes)}
                </span>
                {!s.uploads_enabled && (
                  <Badge tone="warning">uploads stopped</Badge>
                )}
              </div>
            </button>
          ))}
          {adding && (
            <div className="rounded-md bg-accent-100 px-2.5 py-2 text-sm text-text dark:bg-accent-900/40">
              New {KIND_LABEL[draft?.kind ?? "s3"]}…
            </div>
          )}
        </div>
      </div>

      <div className="min-w-0 rounded-lg border border-border bg-surface p-4">
        {!draft && current?.built_in && (
          <div className="flex flex-col gap-2 text-sm text-text-muted">
            <div className="flex items-center gap-2 text-base font-medium text-text">
              {current.title} <Badge>Local disk</Badge>
            </div>
            <p>
              Files kept in a folder on this server. It is built in: it can't be
              changed, renamed or deleted here.
            </p>
            <p>
              The folder is set on the server with{" "}
              <code className="font-mono">
                arc settings set filer_local_root &lt;folder&gt;
              </code>
              .
            </p>
            {current.title !== defaultTitle && (
              <div>
                <Button
                  size="sm"
                  icon={<Star size={14} />}
                  onClick={makeDefault}
                >
                  Make default
                </Button>
              </div>
            )}
          </div>
        )}

        {draft && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-text">
                {draft.isNew && !draft.title ? "New storage" : draft.title}
              </h3>
              <Badge>{KIND_LABEL[draft.kind]}</Badge>
              {!draft.isNew && draft.title === defaultTitle && (
                <Badge tone="accent">default</Badge>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <TextInput
                  label="Title"
                  value={draft.title}
                  placeholder={
                    draft.kind === "s3"
                      ? "launch-videos-bucket"
                      : "contracts-vault"
                  }
                  disabled={!draft.isNew}
                  hint={draft.isNew ? TITLE_HINT : undefined}
                  onChange={(e) => set("title", e.target.value.toLowerCase())}
                />
                {!draft.isNew && (
                  <div className="mt-1.5 flex items-start gap-1.5 rounded-md bg-warning-bg px-2.5 py-1.5 text-xs text-warning">
                    <Lock size={12} className="mt-0.5 shrink-0" />
                    <span>The title can't be changed. Files record it.</span>
                  </div>
                )}
                {draft.isNew && (
                  <div className="mt-1.5 flex items-start gap-1.5 rounded-md bg-warning-bg px-2.5 py-1.5 text-xs text-warning">
                    <Lock size={12} className="mt-0.5 shrink-0" />
                    <span>You can't change the title after you save it.</span>
                  </div>
                )}
              </div>
              <TextInput
                label="Type"
                value={KIND_LABEL[draft.kind]}
                disabled
                onChange={() => undefined}
              />
            </div>

            <div>
              <TextInput
                label="Endpoint"
                value={draft.endpoint}
                placeholder={ENDPOINT_PLACEHOLDER[draft.kind]}
                hint={
                  draft.kind === "s3" ? "Leave blank for Amazon S3." : undefined
                }
                onChange={(e) => set("endpoint", e.target.value)}
              />
            </div>

            {draft.kind === "s3" && (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <TextInput
                  label="Bucket"
                  value={draft.bucket}
                  placeholder="launch-videos"
                  onChange={(e) => set("bucket", e.target.value)}
                />
                <TextInput
                  label="Region"
                  value={draft.region}
                  placeholder="ap-south-1"
                  onChange={(e) => set("region", e.target.value)}
                />
              </div>
            )}

            <div className="rounded-md border border-border p-3">
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-text-faint">
                Secrets
              </div>
              <div className="flex flex-col gap-3">
                {draft.kind === "s3" && (
                  <Select
                    label="Access key"
                    value={draft.key_id_ref}
                    onChange={(e) => set("key_id_ref", e.target.value)}
                  >
                    {secretOptions("Choose a secret key", draft.key_id_ref)}
                  </Select>
                )}
                <Select
                  label={draft.kind === "s3" ? "Secret key" : "API key"}
                  value={draft.secret_ref}
                  onChange={(e) => set("secret_ref", e.target.value)}
                >
                  {secretOptions("Choose a secret key", draft.secret_ref)}
                </Select>
                <div className="flex items-start gap-2 text-[12.5px] text-text-muted">
                  <Info size={14} className="mt-0.5 shrink-0" />
                  <span>
                    {noSecrets ? "No secret keys exist yet. " : ""}
                    Secrets are set on the server and only their names show
                    here. Name them filer_something:{" "}
                    <code className="font-mono">
                      arc settings set filer_contracts_key &lt;value&gt;
                      --secret
                    </code>
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-md border border-border p-3">
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-text-faint">
                Downloads
              </div>
              <div className="flex flex-col gap-3">
                <Switch
                  checked={draft.redirect_always}
                  onChange={(v) => set("redirect_always", v)}
                  label="Always redirect downloads"
                />
                {
                  <TextInput
                    label="Public endpoint"
                    value={String(draft.options["public_endpoint"] ?? "")}
                    placeholder={
                      draft.kind === "s3"
                        ? "https://files.example.com"
                        : "https://crate.example.com"
                    }
                    hint="The address browsers use to reach this storage. Needed when the endpoint above is an internal address. Also the address the page allows images and PDFs to load from."
                    onChange={(e) => {
                      const next = { ...draft.options };
                      if (e.target.value)
                        next["public_endpoint"] = e.target.value;
                      else delete next["public_endpoint"];
                      set("options", next);
                    }}
                  />
                }
                <TextInput
                  label="Redirect files over (MB)"
                  type="number"
                  min={0}
                  value={draft.redirect_over_mb}
                  placeholder="32"
                  disabled={draft.redirect_always}
                  hint="0 means never. Ignored while Always is on."
                  onChange={(e) => set("redirect_over_mb", e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <Switch
                checked={draft.uploads_enabled}
                onChange={(v) => set("uploads_enabled", v)}
                label="Accept new uploads"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Button
                variant="primary"
                onClick={save}
                loading={saving}
                disabled={!draft.title.trim()}
              >
                Save
              </Button>
              <Button
                icon={<Plug size={14} />}
                onClick={test}
                loading={testing}
                disabled={draft.isNew}
              >
                Test connection
              </Button>
              {!draft.isNew && draft.title !== defaultTitle && (
                <Button
                  icon={<Star size={14} />}
                  onClick={makeDefault}
                  disabled={!draft.uploads_enabled}
                >
                  Make default
                </Button>
              )}
              <span className="flex-1" />
              {!draft.isNew && (
                <Button
                  variant="ghost"
                  icon={<Trash2 size={14} />}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete
                </Button>
              )}
            </div>

            {testResult && (
              <div
                className={clsx(
                  "text-sm",
                  testResult.ok ? "text-success" : "text-danger",
                )}
              >
                {testResult.ok ? "Connected. " : "Could not connect. "}
                {testResult.detail}
                {testResult.ms ? ` (${testResult.ms} ms)` : ""}
              </div>
            )}
            {draft.isNew && (
              <div className="text-xs text-text-muted">
                Save first, then you can test the connection.
              </div>
            )}
          </div>
        )}
      </div>

      {confirmDelete && current && (
        <ConfirmModal
          title={`Delete ${current.title}?`}
          message={
            current.files > 0
              ? `${current.title} still holds ${current.files} file${current.files === 1 ? "" : "s"}, so it can't be deleted. Turn off "Accept new uploads" to retire it instead.`
              : `This removes the storage ${current.title}. Nothing is stored in it.`
          }
          confirmLabel="Delete storage"
          danger
          loading={deleting}
          onConfirm={remove}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </div>
  );
}
