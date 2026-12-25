import test from "node:test";
import assert from "node:assert/strict";
import { importRetry } from "../src/lib/importRetry.ts";

test("an import whose file was read: only its failed rows run again", () => {
  for (const stats of [{ total: 10, failed: 2 }, { total: 0 }]) assert.match(importRetry(stats).body, /already read from the file/);
});

test("an import that stopped while reading: the file is read again", () => {
  for (const stats of [null, { total: null }, {}]) {
    assert.match(importRetry(stats).body, /read again from the start/);
    assert.equal(importRetry(stats).button, "Read the file again");
  }
});
