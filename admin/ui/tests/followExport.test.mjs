import test from "node:test";
import assert from "node:assert/strict";
import { followExport } from "../src/lib/followExport.ts";

const job = (status, more = {}) => ({ status, error: null, download_url: null, scan_pending: false, ...more });
/** Answers each check with the next of `states` (the last one from then on); an Error is thrown. Counts, and never really waits. */
async function follow(...states) {
  let checks = 0;
  let waited = 0;
  const check = async () => {
    const s = states[Math.min(checks++, states.length - 1)];
    if (s instanceof Error) throw s;
    return s;
  };
  const result = await followExport(check, async (ms) => void (waited += ms));
  return { result, checks, waited };
}
const failure = (status) => Object.assign(new Error("x"), { status });

test("waits until the file is there, then gives its link once", async () => {
  const { result, checks, waited } = await follow(job("Queued"), job("Running"), job("Completed", { download_url: "/files/a" }));
  assert.deepEqual(result, { end: "ready", url: "/files/a" });
  assert.equal(checks, 3);
  assert.ok(waited <= 2000);
});

test("a finished file waits for its virus scan, but not for ever", async () => {
  const scan = job("Completed", { scan_pending: true });
  assert.equal((await follow(scan, scan, job("Completed", { download_url: "/f" }))).result.end, "ready");
  assert.deepEqual((await follow(scan)).result, { end: "unknown", scanning: true });
});

test("a failed export gives its reason; a missing file counts as failed", async () => {
  assert.deepEqual((await follow(job("Running"), job("Failed", { error: "disk full" }))).result, { end: "failed", reason: "disk full" });
  assert.equal((await follow(job("Completed"))).result.end, "failed");
});

test("a short interruption is waited out; a lasting one, or a job that is gone, is not", async () => {
  const down = failure(503);
  assert.equal((await follow(job("Running"), down, down, down, job("Completed", { download_url: "/f" }))).result.end, "ready");
  const lasting = await follow(down);
  assert.equal(lasting.result.end, "unknown");
  assert.ok(lasting.waited >= 30_000 && lasting.waited <= 120_000);
  for (const status of [401, 404]) assert.equal((await follow(failure(status))).checks, 1);
});

test("a long export is asked about less often", async () => {
  const { waited, checks } = await follow(...Array(100).fill(job("Running")), job("Completed", { download_url: "/f" }));
  assert.ok(waited / checks > 1000);
});
