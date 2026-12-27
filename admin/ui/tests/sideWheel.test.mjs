import test from "node:test";
import assert from "node:assert/strict";
import { onWheel } from "../src/lib/sideWheel.ts";

/** One turn of the wheel over a row showing 100px of `width`: where the row ends up, and whether the page stayed still. */
function turn(wheel, { left = 0, width = 300 } = {}) {
  const box = { scrollWidth: width, clientWidth: 100, scrollLeft: left };
  let held = false;
  onWheel({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, defaultPrevented: false, ...wheel, currentTarget: box, preventDefault: () => { held = true; } });
  return [box.scrollLeft, held];
}

test("the wheel moves the row sideways, both ways", () => {
  assert.deepEqual(turn({ deltaY: 40 }), [40, true]);
  assert.deepEqual(turn({ deltaY: -40 }, { left: 100 }), [60, true]);
  assert.deepEqual(turn({ deltaY: 3, deltaMode: 1 }), [48, true]); // a mouse that counts in lines
});

test("the page scrolls when the row cannot", () => {
  assert.deepEqual(turn({ deltaY: 40 }, { width: 100 }), [0, false]); // everything fits
  assert.deepEqual(turn({ deltaY: 40 }, { left: 200 }), [200, false]); // at the right end
  assert.deepEqual(turn({ deltaY: -40 }), [0, false]); // at the left end
});

test("zooming, a sideways swipe and a wheel already used are left alone", () => {
  for (const wheel of [{ deltaY: 40, ctrlKey: true }, { deltaX: 50, deltaY: 10 }, { deltaY: 40, defaultPrevented: true }]) assert.deepEqual(turn(wheel), [0, false]);
});
