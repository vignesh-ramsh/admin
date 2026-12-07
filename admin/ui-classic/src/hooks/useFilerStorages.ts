import { useCallback } from "react";
import { call } from "../api/client";
import type { FilerStoragesResponse } from "../api/types";
import { useAsync } from "./useAsync";

/** The named storages (and the secret key names they can use), loaded once per mount. */
export function useFilerStorages() {
  const loader = useCallback(() => call<FilerStoragesResponse>("list_filer_storages", {}, { method: "GET" }), []);
  return useAsync(loader, []);
}
