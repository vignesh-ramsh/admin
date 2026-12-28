import test from "node:test";
import assert from "node:assert/strict";
import { finalTableName, tableNameError, typedTableName } from "../src/lib/tableName.ts";

test("a name is put in small letters, with _ for spaces, while it is typed", () => {
  for (const [typed, shown] of [["Payments", "payments"], ["Payment Entry", "payment_entry"], ["payment - entry", "payment_entry"], ["PaymentEntry", "paymententry"], ["  Sales", "sales"], ["Übersicht!", "bersicht"], ["leave ", "leave_"]])
    assert.equal(typedTableName(typed, false), shown);
});

test("only a system table keeps a _ in front", () => {
  assert.equal(typedTableName("_My Settings", false), "my_settings");
  assert.equal(typedTableName("__My Settings", true), "_my_settings");
});

test("a _ left at the end is not part of the name", () => {
  assert.equal(finalTableName("leave_", false), "leave");
  assert.equal(finalTableName("_", true), "");
});

test("names that cannot be a table", () => {
  assert.equal(tableNameError("payment_entry"), null);
  assert.equal(tableNameError(""), null);
  assert.equal(tableNameError("2024_sales"), "Start with a letter.");
  assert.equal(tableNameError("a".repeat(63)), null);
  assert.equal(tableNameError("a".repeat(64)), "At most 63 characters.");
});
