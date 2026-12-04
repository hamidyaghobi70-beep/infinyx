import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");
const dir = ".stage9-postgresjs-reserved-lease-stress-evidence";
fs.mkdirSync(dir, { recursive: true });
const file = dir + "/results.txt";
fs.writeFileSync(file, "Stage 9 — Postgres.js 4.2.0 reserved-lease isolation stress\n");
const record = message => {
  fs.appendFileSync(file, "PASS: " + message + "\n");
  console.log("PASS: " + message);
};
const settle = (promise, ms, label) => Promise.race([
  promise.then(value => ({ kind: "fulfilled", value }), error => ({ kind: "rejected", error })),
  new Promise((_, reject) => setTimeout(() => reject(new Error(label + " timed out after " + ms + "ms")), ms))
]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const codeOf = error => error?.code ?? error?.cause?.code;
const ca = fs.readFileSync(process.env.INFINYX_STAGE2_TLS_CA);
const common = {
  host: "127.0.0.1", port: 55432, database: "infinyx_tls_test",
  username: "infinyx_tls_test", password: "stage1-test-only",
  ssl: { ca, rejectUnauthorized: true }, connect_timeout: 5,
  idle_timeout: 5, max_lifetime: 60
};
const observer = new ObserverPool({
  host: common.host, port: common.port, database: common.database,
  user: common.username, password: common.password, max: 2,
  ssl: { ca, rejectUnauthorized: true },
  application_name: "infinyx-stage9-observer"
});
const sql = postgres({
  ...common, max: 2, max_pipeline: 1,
  application_name: "infinyx-stage9-reserved-stress"
});
const racePool = postgres({
  ...common, max: 1, max_pipeline: 1,
  application_name: "infinyx-stage9-reserve-race"
});
async function waitActive(marker, timeoutMs = 10000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const result = await observer.query(
      "SELECT pid, state, query FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND query LIKE $1",
      ["%" + marker + "%"]
    );
    if (result.rows.length) return result.rows[0];
    await sleep(10);
  }
  const snapshot = await observer.query(
    "SELECT pid, state, query FROM pg_stat_activity WHERE datname=current_database() AND state='active'"
  );
  fs.appendFileSync(file, JSON.stringify({ marker_timeout: marker, active: snapshot.rows }) + "\n");
  throw new Error("observer did not see active Stage 9 query " + marker);
}

let leaseA, leaseB;
try {
  leaseA = await sql.reserve();
  leaseB = await sql.reserve();
  const [tlsA, tlsB, pidA, pidB] = await Promise.all([
    leaseA`SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()`,
    leaseB`SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()`,
    leaseA`SELECT pg_backend_pid() AS pid`,
    leaseB`SELECT pg_backend_pid() AS pid`
  ]);
  assert.equal(tlsA[0]?.ssl, true);
  assert.equal(tlsB[0]?.ssl, true);
  assert.notEqual(Number(pidA[0].pid), Number(pidB[0].pid));
  record("two dedicated leases use distinct backend sessions with strict CA-verified TLS");

  for (let i = 1; i <= 50; i++) {
    const markerA = "stage9-A-" + i;
    const markerB = "stage9-B-" + i;
    const controller = new AbortController();
    const queryA = leaseA.unsafe("SELECT pg_sleep(30), '" + markerA + "' AS marker").signal(controller.signal);
    const queryB = leaseB.unsafe("SELECT pg_sleep(0.15), '" + markerB + "' AS marker");
    const outcomeA = settle(queryA, 10000, "A cancellation iteration " + i);
    const outcomeB = settle(queryB, 10000, "B completion iteration " + i);
    const [activeA, activeB] = await Promise.all([waitActive(markerA), waitActive(markerB)]);
    assert.notEqual(Number(activeA.pid), Number(activeB.pid));
    assert.equal(Number(activeA.pid), Number(pidA[0].pid));
    assert.equal(Number(activeB.pid), Number(pidB[0].pid));
    controller.abort();
    const [a, b] = await Promise.all([outcomeA, outcomeB]);
    assert.equal(a.kind, "rejected", "A must reject on abort at iteration " + i);
    assert.equal(codeOf(a.error), "57014", "A must carry SQLSTATE 57014 at iteration " + i);
    assert.equal(b.kind, "fulfilled", "B must remain fulfilled at iteration " + i);
    assert.equal(b.value[0]?.marker, markerB);
    const [healthyA, healthyB] = await Promise.all([
      leaseA`SELECT 1 AS healthy`,
      leaseB`SELECT 1 AS healthy`
    ]);
    assert.equal(Number(healthyA[0].healthy), 1);
    assert.equal(Number(healthyB[0].healthy), 1);
    if (i % 10 === 0) record(i + "/50 concurrent cancellation trials isolated; both leases healthy");
  }
  record("all 50 concurrent A-cancel/B-complete trials passed with SQLSTATE 57014 only on A");

  // Release the two stress leases before saturating this same max=2 pool.
  leaseA.release();
  leaseB.release();
  leaseA = undefined;
  leaseB = undefined;
  record("released both dedicated stress leases before Pool saturation");

  // Saturate both pool slots, then prove a queued reservation can be withdrawn promptly.
  const saturatedA = await sql.reserve();
  const saturatedB = await sql.reserve();
  const queuedController = new AbortController();
  const queued = settle(sql.reserve().signal(queuedController.signal), 1500, "saturated reserve cancellation");
  await sleep(50);
  queuedController.abort();
  const queuedResult = await queued;
  assert.equal(queuedResult.kind, "rejected", "queued reserve must reject when aborted");
  const [satHealthA, satHealthB] = await Promise.all([
    saturatedA`SELECT 1 AS healthy`,
    saturatedB`SELECT 1 AS healthy`
  ]);
  assert.equal(Number(satHealthA[0].healthy), 1);
  assert.equal(Number(satHealthB[0].healthy), 1);
  saturatedA.release();
  saturatedB.release();
  const recovered = await settle(sql.reserve(), 3000, "post-saturation reserve recovery");
  assert.equal(recovered.kind, "fulfilled");
  const recoveredHealth = await recovered.value`SELECT 1 AS healthy`;
  assert.equal(Number(recoveredHealth[0].healthy), 1);
  recovered.value.release();
  record("saturated Pool waiter aborts promptly; held leases stay healthy and Pool capacity recovers");

  let raceAbortWins = 0;
  let raceAcquireWins = 0;
  for (let i = 1; i <= 25; i++) {
    let held = await racePool.reserve();
    const controller = new AbortController();
    const pending = settle(racePool.reserve().signal(controller.signal), 1500, "release/abort race " + i);
    await sleep(5);
    await new Promise(resolve => setImmediate(() => {
      if (i % 2 === 0) {
        controller.abort();
        held.release();
      } else {
        held.release();
        controller.abort();
      }
      held = null;
      resolve();
    }));
    const result = await pending;
    if (result.kind === "rejected") {
      raceAbortWins++;
    } else {
      raceAcquireWins++;
      const health = await result.value`SELECT 1 AS healthy`;
      assert.equal(Number(health[0].healthy), 1, "acquired lease must be healthy after race " + i);
      result.value.release();
    }
    const next = await settle(racePool.reserve(), 2000, "race pool recovery " + i);
    assert.equal(next.kind, "fulfilled", "pool must not leak capacity after race " + i);
    const nextHealth = await next.value`SELECT 1 AS healthy`;
    assert.equal(Number(nextHealth[0].healthy), 1);
    next.value.release();
  }
  record("25 release/abort races settled without leaked leases; abort-wins=" + raceAbortWins + ", acquire-wins=" + raceAcquireWins);
  fs.appendFileSync(file, "RESULT: Stage 9 reserved-lease stress checks passed\n");
} catch (error) {
  fs.appendFileSync(file, "FAIL: " + (error?.stack ?? String(error)) + "\n");
  throw error;
} finally {
  leaseA?.release();
  leaseB?.release();
  await Promise.all([sql.end({ timeout: 5 }), racePool.end({ timeout: 5 }), observer.end()]);
}
