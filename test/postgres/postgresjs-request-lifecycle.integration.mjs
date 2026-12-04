import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");
const dir = ".stage10-request-lifecycle-evidence";
fs.mkdirSync(dir, { recursive: true });
const file = dir + "/results.txt";
fs.writeFileSync(file, "Stage 10 — Postgres.js 4.2.0 reserved-lease request lifecycle harness\n");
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
  application_name: "infinyx-stage10-observer"
});
const sql = postgres({
  ...common, max: 4, max_pipeline: 1,
  application_name: "infinyx-stage10-request-lifecycle"
});
const stats = { acquired: 0, released: 0, active: 0, settled: 0 };

async function runRequest({ signal, marker, seconds = 0.25 }) {
  let lease;
  let released = false;
  try {
    lease = await sql.reserve().signal(signal);
    stats.acquired++;
    if (signal.aborted) {
      const error = new Error("request aborted after lease acquisition");
      error.name = "AbortError";
      throw error;
    }
    stats.active++;
    try {
      const result = await lease.unsafe(
        "SELECT pg_sleep(" + Number(seconds) + "), '" + marker + "' AS marker, pg_backend_pid() AS pid"
      ).signal(signal);
      return { marker: result[0]?.marker, pid: Number(result[0]?.pid) };
    } finally {
      stats.active--;
    }
  } finally {
    if (lease && !released) {
      released = true;
      lease.release();
      stats.released++;
    }
    stats.settled++;
  }
}

async function waitActive(marker, timeoutMs = 10000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const result = await observer.query(
      "SELECT pid, query FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND query LIKE $1",
      ["%" + marker + "%"]
    );
    if (result.rows.length) return result.rows[0];
    await sleep(10);
  }
  throw new Error("observer did not see active request " + marker);
}

try {
  // Prove cancellation of requests still waiting for a lease under full saturation.
  const held = await Promise.all([sql.reserve(), sql.reserve(), sql.reserve(), sql.reserve()]);
  const queuedControllers = Array.from({ length: 4 }, () => new AbortController());
  const queued = queuedControllers.map((controller, i) =>
    settle(sql.reserve().signal(controller.signal), 1000, "queued request cancellation " + i)
  );
  await sleep(60);
  queuedControllers.forEach(controller => controller.abort());
  const queuedResults = await Promise.all(queued);
  assert(queuedResults.every(result => result.kind === "rejected"),
    "all queued reservations must reject on request abort while capacity is held");
  const heldHealth = await Promise.all(held.map(lease => lease`SELECT 1 AS healthy`));
  assert(heldHealth.every(rows => Number(rows[0].healthy) === 1));
  held.forEach(lease => lease.release());
  record("four requests waiting behind a saturated Pool were promptly cancelled; held leases stayed healthy");

  // Exercise the full request lifecycle: acquire, execute on a dedicated lease,
  // abort selected active requests, settle all others, and release each lease once.
  const requests = Array.from({ length: 12 }, (_, i) => ({
    controller: new AbortController(),
    marker: "stage10-request-" + i,
    seconds: i < 2 ? 30 : i < 4 ? 5 : 0.25
  }));
  const pending = requests.map(request => settle(
    runRequest({ signal: request.controller.signal, marker: request.marker, seconds: request.seconds }),
    15000,
    request.marker
  ));

  const active = await Promise.all(requests.slice(0, 4).map(request => waitActive(request.marker)));
  const activePids = active.map(row => Number(row.pid));
  assert.equal(new Set(activePids).size, 4, "four concurrently active requests must own four distinct backend sessions");
  record("four simultaneous request handlers ran on four distinct reserved backend sessions");

  requests[0].controller.abort();
  requests[1].controller.abort();

  const results = await Promise.all(pending);
  for (let i = 0; i < results.length; i++) {
    if (i < 2) {
      assert.equal(results[i].kind, "rejected", "aborted active request " + i + " must reject");
      assert.equal(codeOf(results[i].error), "57014", "aborted active request must carry SQLSTATE 57014");
    } else {
      assert.equal(results[i].kind, "fulfilled", "unaborted request " + i + " must complete");
      assert.equal(results[i].value.marker, requests[i].marker);
    }
  }
  record("active cancellation affected only the two signaled requests; the other ten requests completed");

  assert.equal(stats.acquired, 12, "all twelve request handlers must eventually acquire a lease");
  assert.equal(stats.released, 12, "every acquired lease must be released exactly once");
  assert.equal(stats.active, 0, "no request query may remain active after settlement");
  assert.equal(stats.settled, 12, "all request handlers must settle");
  record("request lifecycle accounting: 12 acquired, 12 released exactly once, zero active, 12 settled");

  const recovered = await settle(sql.reserve(), 3000, "final pool recovery");
  assert.equal(recovered.kind, "fulfilled");
  const health = await recovered.value`SELECT 1 AS healthy`;
  assert.equal(Number(health[0].healthy), 1);
  recovered.value.release();
  record("Pool recovered after mixed queued and active request cancellation");

  fs.appendFileSync(file, "SUMMARY: " + JSON.stringify(stats) + "\n");
  fs.appendFileSync(file, "RESULT: Stage 10 request lifecycle checks passed\n");
} catch (error) {
  fs.appendFileSync(file, "FAIL: " + (error?.stack ?? String(error)) + "\n");
  throw error;
} finally {
  await Promise.all([sql.end({ timeout: 5 }), observer.end()]);
}
