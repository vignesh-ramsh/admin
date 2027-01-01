/* What the row form holds against what the server has. Kept apart from the form so it can be tested. */

const norm = (v: unknown) => JSON.stringify(v === "" || v === undefined ? null : v);

/** An empty box and "no value" are the same thing. */
export const sameValue = (a: unknown, b: unknown): boolean => norm(a) === norm(b);

type Values = Record<string, unknown>;

/** The row arrived again with other values (somebody else saved it, or a hook changed it) while the form is open:
 *  take the new values, but keep what the person has typed and not saved yet. `same(name, a, b)` compares one field. */
export function keepEdits(names: string[], typed: Values, before: Values, fresh: Values, same: (name: string, a: unknown, b: unknown) => boolean): Values {
  const out = { ...fresh };
  for (const n of names) if (!same(n, typed[n], before[n])) out[n] = typed[n];
  return out;
}
