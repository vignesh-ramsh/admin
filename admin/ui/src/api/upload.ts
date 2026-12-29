import { ApiError } from "./client";

/* filer's /files/upload takes a raw multipart body, which call() (JSON only)
   cannot send, so uploads are one small direct fetch with the same cookie
   session and double-submit CSRF header. */

function csrfToken(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export interface UploadResult {
  file_id: string;
  status: string;
  private: boolean;
  path: string;
}

export async function uploadFile(file: File, options: { storage?: string; private?: boolean; path?: string; keep?: boolean } = {}): Promise<UploadResult> {
  const params = new URLSearchParams();
  if (options.storage) params.set("storage", options.storage);
  if (options.private !== undefined) params.set("private", String(options.private));
  if (options.path) params.set("path", options.path);
  if (options.keep) params.set("keep", "true"); // stays although no record uses it
  const qs = params.toString();
  const form = new FormData();
  form.append("file", file);
  const token = csrfToken();
  const res = await fetch(`/files/upload${qs ? `?${qs}` : ""}`, {
    method: "POST",
    credentials: "same-origin",
    headers: token ? { "arc-csrf-token": token } : {},
    body: form,
  });
  if (!res.ok) {
    let message = `Upload failed (${res.status})`;
    let code: string | undefined;
    let requestId = res.headers.get("x-request-id") ?? undefined;
    try {
      const body = await res.json();
      message = body.error || body.detail || message;
      code = body.code;
      if (typeof body.request_id === "string") requestId = body.request_id;
    } catch {
      /* not JSON — keep the generic message */
    }
    throw new ApiError(message, res.status, code, undefined, requestId);
  }
  return res.json();
}
