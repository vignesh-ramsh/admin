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

/** What one scroll has done so far. It outlives the element under the pointer, which is drawn again on every step. */
export interface WheelSoFar { sum: number; first: boolean; at: number; stepped: number }
export const noWheelYet = (): WheelSoFar => ({ sum: 0, first: true, at: -Infinity, stepped: -Infinity });

/** Turns wheel movement (`delta` in pixels, down is positive, at `time` in ms) into steps. One notch of a mouse wheel
 *  is one step, even the 4 pixels a slow notch gives on a Mac. A trackpad sends hundreds of pixels for one swipe, so
 *  after the first step the next ones need more movement and some time. A pause, or turning round, starts afresh. */
export function wheelStep(so: WheelSoFar, delta: number, time: number): 1 | -1 | 0 {
  if (!delta) return 0;
  if (time - so.at > 150 || so.sum * delta < 0) { so.sum = 0; so.first = true; }
  so.at = time;
  so.sum += delta;
  if (Math.abs(so.sum) < (so.first ? 4 : 150) || time - so.stepped < 200) return 0;
  so.sum = 0;
  so.first = false;
  so.stepped = time;
  return delta > 0 ? 1 : -1;
}
