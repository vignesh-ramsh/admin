/** The one before (-1) or after (1) `active` in a list, as it is shown. Undefined at either end, and when `active` is
 *  not in the list. */
export function neighbour(ids: string[], active: string | null, step: 1 | -1): string | undefined {
  const i = active === null ? -1 : ids.indexOf(active);
  return i < 0 ? undefined : ids[i + step];
}

/** Shift with the down or up arrow, and no other key: 1 for the next one, -1 for the previous, 0 for any other press.
 *  It steps through tables in a list and through rows in the open row's pop-up. */
export function stepOf(e: Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey">): 1 | -1 | 0 {
  if (!e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return 0;
  return e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
}
