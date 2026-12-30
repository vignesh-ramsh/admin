import test from "node:test";
import assert from "node:assert/strict";
import { fromFile, toFile } from "../src/api/schemaFile.ts";

const field = (length) => ({ id: "AA01", name: "code", type: "STRING", ...(length !== undefined && { length }) });
const read = (length) => fromFile({ fields: [field(length)] }).fields[0];
const written = (more) => toFile({ fields: [{ id: "AA01", name: "code", type: "STRING", ...more }] }).fields[0];

test("the editor holds a file's length rules as a longest and a shortest text", () => {
  assert.deepEqual(read({ gte: 3, lte: 20 }), { ...field(20), min_length: 3 });
  assert.deepEqual(read({ eq: 10 }), { ...field(10), min_length: 10 });
  assert.deepEqual(read({ gte: 3 }), { ...field(), min_length: 3 });
  assert.deepEqual(read({ lte: 20 }), field(20));
});

test("a field without a minimum is read and written exactly as before", () => {
  for (const length of [20, undefined]) {
    assert.deepEqual(read(length), field(length));
    assert.deepEqual(written(field(length)), field(length));
  }
  // the box was filled in and emptied again
  assert.deepEqual(written({ length: 20, min_length: undefined }), field(20));
});

test("the file gets one spelling of each rule, also when it is written twice", () => {
  assert.deepEqual(written({ length: 20, min_length: 3 }).length, { gte: 3, lte: 20 });
  assert.deepEqual(written({ length: 10, min_length: 10 }).length, { eq: 10 });
  assert.deepEqual(written({ min_length: 3 }).length, { gte: 3 });
  const once = toFile({ fields: [{ ...field(20), min_length: 3 }] });
  assert.deepEqual(toFile(once), once);
  assert.ok(!("min_length" in once.fields[0]));
});
