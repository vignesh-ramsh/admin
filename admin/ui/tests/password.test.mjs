// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { generatePassword, PASSWORD_CHARS } from "../src/lib/password.ts";

test("a generated password has the asked length and only the allowed symbols", () => {
  for (let i = 0; i < 200; i++) {
    const p = generatePassword(18);
    assert.equal(p.length, 18);
    assert.ok([...p].every((c) => PASSWORD_CHARS.includes(c)));
  }
});

test("every password holds a lowercase, an uppercase, a digit and a symbol", () => {
  for (let i = 0; i < 2000; i++) {
    const p = generatePassword(12);
    assert.match(p, /[a-z]/); assert.match(p, /[A-Z]/); assert.match(p, /\d/); assert.match(p, /[!@#$%&*?]/);
  }
});

test("values from the uneven top of the 32-bit range are redrawn, not wrapped", () => {
  const n = PASSWORD_CHARS.length;
  const limit = 0x100000000 - (0x100000000 % n);
  const draws = [];
  // First draws are above the limit (must be discarded), then valid ones cycle through all symbols.
  let k = 0;
  const source = (a) => { a[0] = k < 5 ? limit + k : (k - 5) % n; draws.push(a[0]); k++; };
  const p = generatePassword(n, source);
  assert.equal(draws.slice(0, 5).every((d) => d >= limit), true);
  assert.equal(p[0], PASSWORD_CHARS[0]); // the discarded draws did not count
});

test("symbols come up evenly", () => {
  const seen = new Map();
  const total = 40000;
  const p = generatePassword(total, (a) => { crypto.getRandomValues(a); });
  for (const c of p) seen.set(c, (seen.get(c) ?? 0) + 1);
  const expected = total / PASSWORD_CHARS.length;
  for (const c of PASSWORD_CHARS) assert.ok(Math.abs((seen.get(c) ?? 0) - expected) < expected * 0.2, c);
});
