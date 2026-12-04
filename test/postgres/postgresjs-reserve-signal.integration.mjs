import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";

const evidenceDir = ".stage7-postgresjs-reserve-signal-evidence";
fs.mkdirSync(evidenceDir, { recursive: true });
const evidenceFile = evidenceDir + "/results.txt";
fs.writeFileSync(evidenceFile, "Stage 7 — Postgres.js 4.2.0 reserved-connection acquisition cancellation\n");
const record = message => {
  fs.appendFileSync(evidenceFile, "PASS: " + message + "\n");
  console.log("PASS: " + message);
};
const timeout = ms => new Promise((_, reject) => setTimeout(() => reject(new Error("timed out after " + ms + "ms")), ms));
const settle = (promise, ms, label) => Promise.race([
  promise.then(value => ({ kind: "fulfilled", value }), error => ({ kind: "rejected", error })),
  timeout(ms).then(() => { throw new Error(label + " did not settle within " + ms + "ms"); }),
]);

const ca = fs.readFileSync(process.env.INFINYX_STAGE2_TLS_CA);
const sql = postgres({
  host: "127.0.0.1",
  port: 55432,
  database: "infinyx_tls_test",
  username: "infinyx_tls_test",
  password: "stage1-test-only",
  ssl: { ca, rejectUnauthorized: true },
  max: 1,
  idle_timeout: 5,
  connect_timeout: 5,
  max_lifetime: 60,
  connection: { application_name: "infinyx-stage7-postgresjs-reserve-signal" },
});

let held;
try {
  held = await sql.reserve();
  const tls = await held`SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()`;
  assert.equal(tls[0]?.ssl, true, "reserved connection must use verified TLS");
  record("reserved connection established with strict CA verification and server-reported TLS");

  const controller = new AbortController();
  const queued = sql.reserve().signal(controller.signal);
  controller.abort();
  const outcome = await settle(queued, 750, "queued reserve cancellation");
  assert.equal(outcome.kind, "rejected", "queued reserve must reject immediately on abort");
  record("queued reserve() request rejects within 750ms while the only pool connection remains leased");

  const heldPid = await held`SELECT pg_backend_pid() AS pid`;
  assert.ok(Number(heldPid[0].pid) > 0, "original lease must remain usable after queued cancellation");
  record("cancelling the queued reservation does not disturb the existing lease");

  held.release();
  held = null;

  const next = await settle(sql.reserve(), 3000, "post-cancellation reservation");
  assert.equal(next.kind, "fulfilled", "pool must grant a later reservation after release");
  const nextLease = next.value;
  try {
    const row = await nextLease`SELECT pg_backend_pid() AS pid`;
    assert.ok(Number(row[0].pid) > 0);
    record("pool grants and executes a fresh reservation after the original lease is released");
  } finally {
    nextLease.release();
  }

  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  const preAborted = await settle(sql.reserve().signal(alreadyAborted.signal), 750, "pre-aborted reserve");
  assert.equal(preAborted.kind, "rejected", "pre-aborted reservation must not acquire a connection");
  record("pre-aborted signal rejects reservation without acquiring a connection");

  for (let i = 0; i < 20; i++) {
    const lease = await sql.reserve();
    const aborter = new AbortController();
    const waiting = sql.reserve().signal(aborter.signal);
    aborter.abort();
    const result = await settle(waiting, 750, "race reservation " + i);
    assert.equal(result.kind, "rejected", "race reservation must reject");
    const health = await lease`SELECT 1 AS healthy`;
    assert.equal(health[0].healthy, 1, "held lease must remain healthy after cancellation race");
    lease.release();
    const recovery = await settle(sql.reserve(), 3000, "race recovery " + i);
    assert.equal(recovery.kind, "fulfilled", "pool must recover after cancellation race");
    recovery.value.release();
  }
  record("20 repeated queue-abort/release/reacquire cycles preserve pool availability and lease health");

  fs.appendFileSync(evidenceFile, "RESULT: Stage 7 reservation acquisition cancellation checks passed\n");
} catch (error) {
  fs.appendFileSync(evidenceFile, "FAIL: " + (error?.stack ?? String(error)) + "\n");
  throw error;
} finally {
  held?.release();
  await sql.end({ timeout: 5 });
}
