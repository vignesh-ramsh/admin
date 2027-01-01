import test from "node:test";
import assert from "node:assert/strict";
import { keepEdits, sameValue } from "../src/lib/rowEdits.ts";

const same = (_n, a, b) => sameValue(a, b);

test("an empty box is the same as no value", () => {
  assert.ok(sameValue("", null));
  assert.ok(sameValue(undefined, null));
  assert.ok(!sameValue(0, null));
  assert.ok(!sameValue(false, null));
});

test("a row that changed on the server keeps what was typed, and shows the rest fresh", () => {
  const before = { id: "1", name: "Ravi", city: "Pune", updated_at: "t1" };
  const typed = { ...before, name: "Ravi K" };
  const fresh = { id: "1", name: "Ravi", city: "Delhi", updated_at: "t2" };
  assert.deepEqual(keepEdits(["name", "city"], typed, before, fresh, same), { id: "1", name: "Ravi K", city: "Delhi", updated_at: "t2" });
});

test("nothing typed: the fresh row as it is", () => {
  const before = { name: "Ravi", city: null };
  const fresh = { name: "Priya", city: "Goa" };
  assert.deepEqual(keepEdits(["name", "city"], { ...before, city: "" }, before, fresh, same), fresh);
});
