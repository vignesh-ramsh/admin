// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// model.ts imports its helpers without a file extension, as the bundler allows.
registerHooks({ resolve: (id, ctx, next) => { try { return next(id, ctx); } catch (e) { if (id.startsWith(".")) return next(`${id}.ts`, ctx); throw e; } } });
const { queryOfView, requestOf, sortBy } = await import("../src/pages/data/model.ts");

const city = { field: "city", desc: false };
const pay = { field: "pay", desc: true };

test("a view's sort columns survive being opened and saved again, in order", () => {
  const view = { filters: { city: { eq: "Pune" } }, search: [], order_by: ["city", "-pay"] };
  assert.deepEqual(queryOfView(view).sort, [city, pay]);
  assert.deepEqual(requestOf(queryOfView(view)), view);
});

test("a header changes its own column in place, and any other column starts a new sort", () => {
  assert.deepEqual(sortBy([city, pay], "city", true), [{ field: "city", desc: true }, pay]);
  assert.deepEqual(sortBy([city, pay], "city", null), [pay]);
  assert.deepEqual(sortBy([city, pay], "name", false), [{ field: "name", desc: false }]);
});
