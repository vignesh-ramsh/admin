import test from "node:test";
import assert from "node:assert/strict";
import { neighbour, stepOf } from "../src/lib/neighbour.ts";

test("the next and the previous one, stopping at both ends", () => {
  const ids = ["a", "b", "c"];
  assert.equal(neighbour(ids, "b", 1), "c");
  assert.equal(neighbour(ids, "b", -1), "a");
  assert.equal(neighbour(ids, "c", 1), undefined);
  assert.equal(neighbour(ids, "a", -1), undefined);
});

test("nothing open, or a table that is not listed: nowhere to go", () => {
  assert.equal(neighbour(["a"], null, 1), undefined);
  assert.equal(neighbour(["a"], "x", -1), undefined);
});

test("only Shift with an arrow steps; plain arrows and the old J and K do not", () => {
  const press = (key, held = {}) => stepOf({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...held });
  assert.equal(press("ArrowDown", { shiftKey: true }), 1);
  assert.equal(press("ArrowUp", { shiftKey: true }), -1);
  assert.equal(press("ArrowDown"), 0);
  assert.equal(press("j"), 0);
  assert.equal(press("J", { shiftKey: true }), 0);
  assert.equal(press("ArrowDown", { shiftKey: true, altKey: true }), 0);
});
