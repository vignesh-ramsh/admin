import { ApiError } from "./client";

/* What a person reads when a call fails.

   The server's own wording is for logs: a failed list would otherwise show
   "limit 500 exceeds the maximum of 100 allowed (see the 'relay_list_max_limit'
   setting)". So a page that could not load something shows one plain sentence,
   and the real error goes to the console for whoever is debugging.

   An *action* the person just took ("rename", "save") is different: a 4xx there
   is the server explaining what is wrong with the request ("nothing may point at
   the table"), and that is the useful part, so it is kept. A 5xx, a dropped
   connection or anything unexpected is generic again. */

export const GENERIC_ERROR = "Something went wrong. Please try again.";
export const SESSION_ERROR = "Your session has ended. Sign in again to continue.";

/** The message followed by the request id, when the server gave one. */
function withReference(message: string, error: unknown): string {
  return error instanceof ApiError && error.requestId ? `${message} (Reference: ${error.requestId})` : message;
}

/** For a page or panel that could not load. Always the generic sentence. */
export function loadError(error: unknown): string {
  console.error("[admin] request failed", error);
  return error instanceof ApiError && error.status === 401 ? SESSION_ERROR : withReference(GENERIC_ERROR, error);
}

/** For something the person tried to do. Keeps the server's reason when the request itself was refused (4xx). */
export function actionError(error: unknown): string {
  console.error("[admin] request failed", error);
  if (error instanceof ApiError) {
    if (error.status === 401) return SESSION_ERROR;
    if (error.status >= 400 && error.status < 500 && error.message) return withReference(error.message, error);
  }
  return withReference(GENERIC_ERROR, error);
}
