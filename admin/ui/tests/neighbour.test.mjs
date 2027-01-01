import test from "node:test";
import assert from "node:assert/strict";
import { neighbour, noWheelYet, stepOf, wheelStep } from "../src/lib/neighbour.ts";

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

const scroll = (events) => { const so = noWheelYet(); return events.map(([delta, time]) => wheelStep(so, delta, time)); };

test("each notch of a mouse wheel is one step, also a Mac's slow 4 pixel one", () => {
  assert.deepEqual(scroll([[100, 0], [100, 300], [-100, 600]]), [1, 1, -1]);
  assert.deepEqual(scroll([[4.0002, 0], [4.0002, 300]]), [1, 1]);
});

test("a trackpad swipe of 600 pixels is a few steps, not one for each event", () => {
  const steps = scroll(Array.from({ length: 60 }, (_, i) => [10, i * 10])).filter(Boolean);
  assert.deepEqual(steps, [1, 1, 1]);
});

test("a touch too small to mean anything does nothing; turning round starts afresh", () => {
  assert.deepEqual(scroll([[1, 0], [1, 10], [0, 20]]), [0, 0, 0]);
  assert.deepEqual(scroll([[50, 0], [50, 50], [-50, 250]]), [1, 0, -1]);
});
