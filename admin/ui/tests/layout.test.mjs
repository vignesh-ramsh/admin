// Run with: npm test   (Node's own test runner; lib/layout.ts has only type imports, so it loads as it is.)
import test from "node:test";
import assert from "node:assert/strict";
import { rowLayout } from "../src/lib/layout.ts";

const own = [{ name: "employee_no" }, { name: "full_name" }, { name: "hire_date" }];
const ownLayout = [
  { break: "tab", label: "Details" },
  { break: "section", label: "Identity" },
  { field: "employee_no" },
  { field: "full_name" },
  { break: "tab", label: "Work" },
  { field: "hire_date" },
];
const names = (tabs) => tabs.map((t) => t.label);
const fieldsOf = (t) => t.sections.flatMap((s) => s.columns.flat());

test("no patches: the table's own layout, untouched", () => {
  const tabs = rowLayout(own, ownLayout);
  assert.deepEqual(names(tabs), ["Details", "Work"]);
});

test("a patch with no breaks lands in Addons, in a section named for its plugin", () => {
  const all = [...own, { name: "base_salary" }, { name: "salary_grade" }];
  const tabs = rowLayout(all, ownLayout, [{ plugin: "payroll", fields: ["base_salary", "salary_grade"], layout: [] }]);
  assert.deepEqual(names(tabs), ["Details", "Work", "Addons"]);
  const addons = tabs[2];
  assert.equal(addons.sections.length, 1);
  assert.equal(addons.sections[0].label, "payroll");
  assert.equal(addons.sections[0].plugin, "payroll");
  assert.deepEqual(fieldsOf(addons), ["base_salary", "salary_grade"]);
  assert.ok(!fieldsOf(tabs[0]).includes("base_salary"), "not dumped into the owner's first tab any more");
});

test("a patch with a tab break gets its own tab, with its own sections and columns", () => {
  const all = [...own, { name: "cost_center" }, { name: "expense_limit" }];
  const patch = { plugin: "finance", fields: ["cost_center", "expense_limit"], layout: [
    { break: "tab", label: "Finance" }, { break: "section", label: "Expenses" }, { field: "cost_center" }, { break: "column" }, { field: "expense_limit" },
  ] };
  const tabs = rowLayout(all, ownLayout, [patch]);
  assert.deepEqual(names(tabs), ["Details", "Work", "Finance"]);
  assert.equal(tabs[2].plugin, "finance");
  assert.equal(tabs[2].sections[0].label, "Expenses");
  assert.deepEqual(tabs[2].sections[0].columns, [["cost_center"], ["expense_limit"]]);
});

test("fields above a patch's first tab break go to Addons; the rest to its tab", () => {
  const all = [...own, { name: "a" }, { name: "b" }];
  const patch = { plugin: "finance", fields: ["a", "b"], layout: [{ field: "a" }, { break: "tab", label: "Finance" }, { field: "b" }] };
  const tabs = rowLayout(all, ownLayout, [patch]);
  assert.deepEqual(names(tabs), ["Details", "Work", "Finance", "Addons"]);
  assert.deepEqual(fieldsOf(tabs[2]), ["b"]);
  assert.deepEqual(fieldsOf(tabs[3]), ["a"]);
});

test("tabs are ordered owner first, then patches by plugin name, then Addons", () => {
  const all = [...own, { name: "z1" }, { name: "a1" }, { name: "n1" }];
  const patches = [
    { plugin: "zeta", fields: ["z1"], layout: [{ break: "tab", label: "Zeta" }, { field: "z1" }] },
    { plugin: "alpha", fields: ["a1"], layout: [{ break: "tab", label: "Alpha" }, { field: "a1" }] },
    { plugin: "mid", fields: ["n1"], layout: [] },
  ];
  assert.deepEqual(names(rowLayout(all, ownLayout, patches)), ["Details", "Work", "Alpha", "Zeta", "Addons"]);
});

test("a patch tab with the owner's tab label (any case) joins that tab, owner's sections first", () => {
  const all = [...own, { name: "extra" }];
  const patch = { plugin: "finance", fields: ["extra"], layout: [{ break: "tab", label: "work" }, { break: "section", label: "More" }, { field: "extra" }] };
  const tabs = rowLayout(all, ownLayout, [patch]);
  assert.deepEqual(names(tabs), ["Details", "Work"]);
  assert.deepEqual(tabs[1].sections.map((s) => s.label), ["", "More"]);
  assert.equal(tabs[1].sections[1].plugin, "finance");
});

test("two patch tabs with one label merge, and a patch tab called Addons joins the shared one", () => {
  const all = [...own, { name: "f1" }, { name: "p1" }, { name: "q1" }];
  const patches = [
    { plugin: "finance", fields: ["f1"], layout: [{ break: "tab", label: "Money" }, { field: "f1" }] },
    { plugin: "payroll", fields: ["p1"], layout: [{ break: "tab", label: "MONEY" }, { field: "p1" }] },
    { plugin: "zzz", fields: ["q1"], layout: [{ break: "tab", label: "Addons" }, { field: "q1" }] },
  ];
  const tabs = rowLayout(all, ownLayout, patches);
  assert.deepEqual(names(tabs), ["Details", "Work", "Money", "Addons"]);
  assert.deepEqual(fieldsOf(tabs[2]), ["f1", "p1"]);
  assert.deepEqual(fieldsOf(tabs[3]), ["q1"]);
});

test("every field shows exactly once, and a patch field with no entry in its layout is not lost", () => {
  const all = [...own, { name: "a" }, { name: "b" }];
  const patch = { plugin: "finance", fields: ["a", "b"], layout: [{ break: "tab", label: "Finance" }, { field: "a" }] };
  const tabs = rowLayout(all, ownLayout, [patch]);
  const seen = tabs.flatMap(fieldsOf).sort();
  assert.deepEqual(seen, ["a", "b", "employee_no", "full_name", "hire_date"].sort());
});

test("a patch field the table does not have (a column not migrated yet) is ignored", () => {
  const tabs = rowLayout(own, ownLayout, [{ plugin: "finance", fields: ["ghost"], layout: [] }]);
  assert.deepEqual(names(tabs), ["Details", "Work"]);
});

test("a table with no layout of its own still gets its patches after its legacy groups", () => {
  const all = [{ name: "a", group: "General" }, { name: "b", group: "General" }, { name: "x" }];
  const tabs = rowLayout(all, [], [{ plugin: "finance", fields: ["x"], layout: [] }]);
  assert.deepEqual(names(tabs), ["Details", "Addons"]);
  assert.deepEqual(fieldsOf(tabs[0]), ["a", "b"]);
});
