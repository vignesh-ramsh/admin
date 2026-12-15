/** Password generation: browser-secure randomness, every symbol equally likely, and always all four character kinds. */

const LOWER = "abcdefghijkmnopqrstuvwxyz";
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const DIGITS = "23456789";
const SYMBOLS = "!@#$%&*?";
// Letters and digits that cannot be mistaken for each other (no 0/O, 1/l/I), plus a few symbols.
export const PASSWORD_CHARS = LOWER + UPPER + DIGITS + SYMBOLS;

/** A uniformly random integer in [0, n): values from the uneven top of the 32-bit range are drawn again, so no
 *  symbol is even slightly more likely than another. */
function randomBelow(n: number, source: (a: Uint32Array) => void): number {
  const limit = 0x100000000 - (0x100000000 % n);
  const one = new Uint32Array(1);
  for (;;) {
    source(one);
    if (one[0] < limit) return one[0] % n;
  }
}

export function generatePassword(n = 18, source: (a: Uint32Array) => void = (a) => { crypto.getRandomValues(a as Uint32Array<ArrayBuffer>); }): string {
  const kinds = [LOWER, UPPER, DIGITS, SYMBOLS];
  // A password too short to hold every kind is only drawn from the whole set.
  const need = n >= kinds.length;
  for (;;) {
    let out = "";
    for (let i = 0; i < n; i++) out += PASSWORD_CHARS[randomBelow(PASSWORD_CHARS.length, source)];
    // Drawn again until it has a lowercase, an uppercase, a digit and a symbol: a whole-password filter, so the
    // characters stay uniform and no position is favoured.
    if (!need || kinds.every((k) => [...out].some((c) => k.includes(c)))) return out;
  }
}
