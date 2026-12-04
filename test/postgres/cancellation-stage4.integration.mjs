import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { Pool as PostgreJsPool } from "postgrejs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");
const ca = fs.readFileSync(process.env.INFINYX_STAGE2_TLS_CA);
const common = {
  host: "127.0.0.1",
  port: 55432,
  database: "infinyx_tls_test",
  user: "infinyx_tls_test",
  password: "stage1-test-only"
};
const evidenceDir = ".stage4-cancellation-evidence";
fs.mkdirSync(evidenceDir, { recursive: true });
const evidence = evidenceDir + "/results.txt";
fs.writeFileSync(evidence, "Stage 4 — completion races, queued abort, and broken-session behavior\n");
const observer = new ObserverPool({
  ...common,
  max: 2,
  application_name: "infinyx-stage4-observer",
  ssl: { ca, rejectUnauthorized: true }
});
const outcomes = [];

function record(id, driver, status, detail) {
  const line = [id, driver, status, detail].join(" | ");
  fs.appendFileSync(evidence, line + "\n");
  console.log(line);
  outcomes.push({ id, driver, status });
}
function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
async function settle(promise, label, timeoutMs = 10000) {
  let timer;
  try {
    return await Promise.race([
      promise.then(value => ({ kind: "fulfilled", value }), error => ({ kind: "rejected", error })),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + " timed out")), timeoutMs); })
    ]);
  } finally { clearTimeout(timer); }
}
async function waitForPid(marker, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await observer.query(
      "SELECT pid, state, query FROM pg_stat_activity WHERE state = 'active' AND query LIKE $1",
      ["%" + marker + "%"]
    );
    if (result.rows[0]) return Number(result.rows[0].pid);
    await delay(20);
  }
  throw new Error("active candidate backend not observed for marker: " + marker);
}
async function terminateOwnedBackend(pid, marker) {
  const result = await observer.query(
    "SELECT pg_terminate_backend(pid) AS terminated FROM pg_stat_activity WHERE pid = $1 AND query LIKE $2",
    [pid, "%" + marker + "%"]
  );
  assert.equal(result.rows[0]?.terminated, true, "could not terminate the exact test-owned backend");
}
async function prepareMarker() {
  await observer.query("CREATE TABLE IF NOT EXISTS stage4_queue_probe (driver text NOT NULL, marker text NOT NULL)");
  await observer.query("TRUNCATE stage4_queue_probe");
}
async function markerCount(driver) {
  const result = await observer.query("SELECT count(*)::int AS count FROM stage4_queue_probe WHERE driver = $1", [driver]);
  return Number(result.rows[0].count);
}

async function runPostgresJs() {
  const app = "infinyx-stage4-postgresjs";
  const sql = postgres({
    ...common,
    username: common.user,
    ssl: { ca, rejectUnauthorized: true },
    max: 1,
    connect_timeout: 5,
    idle_timeout: 5,
  });
  let reserved;
  try {
    // S4-RACE-01/02: alternate immediate and near-completion aborts. Either
    // normal completion or SQLSTATE 57014 is valid; the connection must remain sound.
    let fulfilled = 0;
    let cancelled = 0;
    for (let i = 0; i < 20; i++) {
      const controller = new AbortController();
      const query = sql.unsafe("SELECT pg_sleep(0.01)").signal(controller.signal).then(value => value);
      if (i % 2 === 0) controller.abort();
      else setTimeout(() => controller.abort(), 8);
      const result = await settle(query, "Postgres.js completion race " + i);
      if (result.kind === "fulfilled") fulfilled++;
      else {
        const code = result.error?.code;
        assert.equal(code, "57014", "unexpected Postgres.js race error: " + (code ?? result.error?.name));
        cancelled++;
      }
      const health = await sql.unsafe("SELECT 1 AS value");
      assert.equal(Number(health[0].value), 1);
    }
    record("S4-RACE-01/02", "postgres@4.2.0", "PASS", "20 bounded completion/abort races; fulfilled=" + fulfilled + ", cancelled=" + cancelled + "; health query succeeded after every settlement");

    await prepareMarker();
    reserved = await sql.reserve();
    const queuedController = new AbortController();
    const queued = sql.unsafe(
      "INSERT INTO stage4_queue_probe(driver, marker) VALUES ('postgresjs', 'must-not-run')"
    ).signal(queuedController.signal).then(value => value);
    await delay(100);
    queuedController.abort();
    const queuedResult = await settle(queued, "Postgres.js queued abort");
    assert.equal(queuedResult.kind, "rejected", "queued Postgres.js query unexpectedly fulfilled");
    assert.equal(queuedResult.error?.code, "57014", "queued Postgres.js query did not reject with 57014");
    await reserved.release();
    reserved = null;
    await delay(100);
    assert.equal(await markerCount("postgresjs"), 0, "aborted queued Postgres.js SQL executed after capacity became available");
    record("S4-QUEUE-01/02", "postgres@4.2.0", "PASS", "queued query rejected with 57014 and marker remained absent after pool capacity was released");

    const brokenMarker = "stage4:postgresjs:broken";
    const broken = sql.unsafe("/* " + brokenMarker + " */ SELECT pg_sleep(30)").then(value => value);
    const brokenPid = await waitForPid(brokenMarker);
    await terminateOwnedBackend(brokenPid, brokenMarker);
    const brokenResult = await settle(broken, "Postgres.js broken backend");
    assert.equal(brokenResult.kind, "rejected", "Postgres.js query unexpectedly survived backend termination");
    const fresh = await sql.unsafe("SELECT 41 AS value");
    assert.equal(Number(fresh[0].value), 41);
    record("S4-BROKEN-01", "postgres@4.2.0", "PASS", "terminated active backend rejected; pool supplied a healthy session for the next query");

    const cancelController = new AbortController();
    const cancelMarker = "stage4:postgresjs:cancel-loss";
    const duringCancel = sql.unsafe("/* " + cancelMarker + " */ SELECT pg_sleep(30)").signal(cancelController.signal).then(value => value);
    const cancelPid = await waitForPid(cancelMarker);
    cancelController.abort();
    await terminateOwnedBackend(cancelPid, cancelMarker);
    const cancelResult = await settle(duringCancel, "Postgres.js connection loss during cancellation");
    assert.equal(cancelResult.kind, "rejected", "Postgres.js cancellation/loss unexpectedly fulfilled");
    const afterLoss = await sql.unsafe("SELECT 42 AS value");
    assert.equal(Number(afterLoss[0].value), 42);
    record("S4-BROKEN-02", "postgres@4.2.0", "PASS", "connection loss during cancellation rejected original operation; subsequent pooled query used a healthy session");
  } finally {
    if (reserved) { try { await reserved.release(); } catch {} }
    await sql.end({ timeout: 5 });
  }
}

async function runPostgreJs() {
  const app = "infinyx-stage4-postgrejs";
  const pool = new PostgreJsPool({
    ...common,
    ssl: { ca, rejectUnauthorized: true },
    max: 1,
    acquireTimeoutMillis: 5000,
  });
  let held;
  try {
    // S4-RACE-01/02: AbortSignal is supported by QueryOptions. Accept either
    // legitimate race winner, but require settlement and a healthy next query.
    let fulfilled = 0;
    let cancelled = 0;
    for (let i = 0; i < 20; i++) {
      const controller = new AbortController();
      const query = pool.query("SELECT pg_sleep(0.01)", { signal: controller.signal });
      if (i % 2 === 0) controller.abort();
      else setTimeout(() => controller.abort(), 8);
      const result = await settle(query, "PostgreJS completion race " + i);
      if (result.kind === "fulfilled") fulfilled++;
      else {
        const cancellationCode = result.error?.cause?.code;
        const errorMessage = String(result.error?.message ?? "");
        const isAbortError = result.error?.name === "AbortError";
        // PostgreJS 3.17.1 can surface PostgreSQL's cancellation response as a
        // plain Error rather than preserving SQLSTATE 57014 on the wrapper.
        // In the completion/abort race, the driver may deliver the server's
        // cancellation response after the AbortSignal callback has completed.
        // This isolated fixture has no other cancellation source; accept only
        // PostgreSQL's exact cancellation response as the cancellation winner.
        const isServerCancellation =
          errorMessage === "canceling statement due to user request";
        assert.ok(
          cancellationCode === "57014" || isAbortError || isServerCancellation,
          "unexpected PostgreJS race error: name=" + (result.error?.name ?? "unknown") + ", message=" + errorMessage.slice(0, 120) + ", code=" + (cancellationCode ?? "none")
        );
        cancelled++;
      }
      const health = await pool.query("SELECT 1 AS value", { objectRows: true });
      assert.equal(Number(health.rows[0].value), 1);
    }
    record("S4-RACE-01/02", "postgrejs@3.17.1", "PASS", "20 bounded completion/abort races; fulfilled=" + fulfilled + ", cancelled=" + cancelled + "; health query succeeded after every settlement");

    await prepareMarker();
    held = await pool.acquire();
    const queuedController = new AbortController();
    const queued = pool.query(
      "INSERT INTO stage4_queue_probe(driver, marker) VALUES ('postgrejs', 'must-not-run')",
      { signal: queuedController.signal }
    );
    await delay(100);
    queuedController.abort();
    const beforeRelease = await Promise.race([
      queued.then(value => ({ kind: "fulfilled", value }), error => ({ kind: "rejected", error })),
      delay(250).then(() => ({ kind: "pending" }))
    ]);
    // Pool.acquire() itself has no documented AbortSignal parameter. The query
    // may remain pending until capacity returns; after that, its already-aborted
    // signal must prevent SQL execution. Record the wait separately from safety.
    await held.close();
    held = null;
    const queuedResult = beforeRelease.kind === "pending"
      ? await settle(queued, "PostgreJS queued query after release")
      : beforeRelease;
    assert.equal(queuedResult.kind, "rejected", "PostgreJS queued query unexpectedly fulfilled after abort");
    await delay(100);
    assert.equal(await markerCount("postgrejs"), 0, "aborted queued PostgreJS SQL executed after capacity became available");
    record("S4-QUEUE-01/02", "postgrejs@3.17.1", "PASS", "aborted queued query did not execute; rejected " + (beforeRelease.kind === "rejected" ? "before" : "after") + " pool capacity was released (acquire queue is not directly abortable via documented API)");

    const brokenMarker = "stage4:postgrejs:broken";
    const broken = pool.query("/* " + brokenMarker + " */ SELECT pg_sleep(30)");
    const brokenPid = await waitForPid(brokenMarker);
    await terminateOwnedBackend(brokenPid, brokenMarker);
    const brokenResult = await settle(broken, "PostgreJS broken backend");
    assert.equal(brokenResult.kind, "rejected", "PostgreJS query unexpectedly survived backend termination");
    const fresh = await pool.query("SELECT 41 AS value", { objectRows: true });
    assert.equal(Number(fresh.rows[0].value), 41);
    record("S4-BROKEN-01", "postgrejs@3.17.1", "PASS", "terminated active backend rejected; pool supplied a healthy session for the next query");

    const cancelController = new AbortController();
    const cancelMarker = "stage4:postgrejs:cancel-loss";
    const duringCancel = pool.query("/* " + cancelMarker + " */ SELECT pg_sleep(30)", { signal: cancelController.signal });
    const cancelPid = await waitForPid(cancelMarker);
    cancelController.abort();
    await terminateOwnedBackend(cancelPid, cancelMarker);
    const cancelResult = await settle(duringCancel, "PostgreJS connection loss during cancellation");
    assert.equal(cancelResult.kind, "rejected", "PostgreJS cancellation/loss unexpectedly fulfilled");
    const afterLoss = await pool.query("SELECT 42 AS value", { objectRows: true });
    assert.equal(Number(afterLoss.rows[0].value), 42);
    record("S4-BROKEN-02", "postgrejs@3.17.1", "PASS", "connection loss during cancellation rejected original operation; subsequent pooled query used a healthy session");
  } finally {
    if (held) { try { await held.close(); } catch {} }
    await pool.close(5000);
  }
}

try {
  const tls = await observer.query("SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()");
  assert.equal(tls.rows[0]?.ssl, true, "Stage 4 observer did not use TLS");
  await runPostgresJs();
  await runPostgreJs();
  const required = ["S4-RACE-01/02", "S4-QUEUE-01/02", "S4-BROKEN-01", "S4-BROKEN-02"];
  for (const id of required) {
    const rows = outcomes.filter(item => item.id === id);
    assert.equal(rows.length, 2, id + " did not report both candidates");
    assert.ok(rows.every(item => item.status === "PASS"), id + " did not pass for both candidates");
  }
  fs.appendFileSync(evidence, "RESULT: Stage 4 candidate matrix passed for both pinned candidates\n");
  console.log("Stage 4 candidate matrix passed for both pinned candidates");
} catch (error) {
  const safe = error?.code ?? error?.cause?.code ?? error?.name ?? "Error";
  fs.appendFileSync(evidence, "FAIL: Stage 4 stopped (" + safe + ")\n");
  console.error("Stage 4 failed (" + safe + "): " + String(error?.message ?? "no diagnostic message").slice(0, 240));
  process.exitCode = 1;
} finally {
  try { await observer.end(); } catch {}
}
