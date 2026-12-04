import assert from "node:assert/strict";
import fs from "node:fs";
import { Pool } from "postgrejs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Pool: ObserverPool } = require("pg");
const dir = ".stage6-postgrejs-pipeline-evidence";
fs.mkdirSync(dir, { recursive: true });
const file = dir + "/results.txt";
fs.writeFileSync(file, "Stage 6 — PostgreJS 3.17.1 completion-boundary cancellation matrix\n");
const record = (s) => { fs.appendFileSync(file, "PASS: " + s + "\n"); console.log("PASS: " + s); };
const failRecord = (s) => { fs.appendFileSync(file, "FAIL: " + s + "\n"); console.error("FAIL: " + s); process.exitCode = 1; };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const codeOf = error => error?.cause?.code ?? error?.code;
const ca = fs.readFileSync(process.env.INFINYX_STAGE2_TLS_CA);
const common = {
  host: "127.0.0.1",
  port: 55432,
  database: "infinyx_tls_test",
  user: "infinyx_tls_test",
  password: "stage1-test-only",
  ssl: { ca, rejectUnauthorized: true },
  connectTimeoutMs: 5000,
  idleTimeoutMillis: 5000,
  validation: false,
};
const observer = new ObserverPool({
  host: common.host, port: common.port, database: common.database,
  user: common.user, password: common.password, max: 2,
  ssl: { ca, rejectUnauthorized: true },
  application_name: "infinyx-stage6-postgrejs-observer",
});

function settle(promise, label, timeoutMs = 12000) {
  let timer;
  return Promise.race([
    promise.then(value => ({ kind: "fulfilled", value }), error => ({ kind: "rejected", error })),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + " did not settle")), timeoutMs); }),
  ]).finally(() => clearTimeout(timer));
}

async function active(marker) {
  const result = await observer.query(
    "SELECT pid, state, query FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND query LIKE $1",
    ["%" + marker + "%"],
  );
  return result.rows[0];
}

async function waitActive(marker, timeoutMs = 8000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const row = await active(marker);
    if (row) {
      fs.appendFileSync(file, JSON.stringify({ observed_marker: marker, pid: Number(row.pid), query: row.query }) + "\n");
      return row;
    }
    await sleep(15);
  }
  const snapshot = await observer.query(
    "SELECT pid, state, query FROM pg_stat_activity WHERE datname=current_database() AND state='active'",
  );
  fs.appendFileSync(file, JSON.stringify({ wait_timeout_marker: marker, active: snapshot.rows }) + "\n");
  throw new Error("observer did not see active PostgreJS query marker " + marker);
}

function poolFor(maxPipeline, maxConnections) {
  const pool = new Pool({
    ...common,
    max: maxConnections,
    pipeline: maxPipeline > 1,
    autoCommit: maxPipeline > 1,
    pipelineMaxQueries: 4,
    pipelineMaxConnections: maxConnections,
    applicationName: "infinyx-stage6-postgrejs-p" + maxPipeline,
  });
  return pool;
}

async function completionObservedBeforeAbort(maxPipeline, maxConnections, iterations = 8) {
  const label = "P" + maxPipeline + " result-before-abort";
  const pool = poolFor(maxPipeline, maxConnections);
  let passed = 0;
  try {
    for (let i = 0; i < iterations; i++) {
      const marker = "stage6-observed-p" + maxPipeline + "-" + i;
      const controller = new AbortController();
      const a = pool.query(
        "SELECT pg_sleep(0.12), pg_backend_pid() AS pid, '" + marker + "-A' AS marker",
        { signal: controller.signal, rowDecoder: "object" },
      );
      const b = pool.query(
        "SELECT pg_sleep(0.25), pg_backend_pid() AS pid, '" + marker + "-B' AS marker",
        { rowDecoder: "object" },
      );
      const aOutcome = await settle(a, marker + " A");
      assert.equal(aOutcome.kind, "fulfilled", marker + " A must finish before abort");
      assert.equal(aOutcome.value.rows[0].marker, marker + "-A");
      controller.abort();
      const bOutcome = await settle(b, marker + " B");
      assert.equal(bOutcome.kind, "fulfilled", marker + " B must remain independent");
      assert.equal(bOutcome.value.rows[0].marker, marker + "-B");
      const pidA = Number(aOutcome.value.rows[0].pid);
      const pidB = Number(bOutcome.value.rows[0].pid);
      if (maxPipeline > 1) assert.notEqual(pidA, pidB, "signal-bearing Pool query must not share B's pipelined backend");
      fs.appendFileSync(file, JSON.stringify({ case: marker, configuration: label, a: aOutcome.kind, b: bOutcome.kind, a_pid: pidA, b_pid: pidB }) + "\n");
      passed++;
    }
    record(label + ": " + passed + "/" + iterations + " A results observed before abort; B fulfilled in every trial");
  } catch (error) {
    failRecord(label + ": " + error.message);
  } finally {
    await pool.close(0);
  }
}

async function completionBoundaryRace(maxPipeline, maxConnections, iterations = 18) {
  const label = "P" + maxPipeline + " completion-boundary";
  const pool = poolFor(maxPipeline, maxConnections);
  const delays = [0, 50, 100];
  let aFulfilled = 0, aAborted = 0, bFulfilled = 0, bFailed = 0;
  const bFailureCodes = [];
  try {
    for (let i = 0; i < iterations; i++) {
      const marker = "stage6-boundary-p" + maxPipeline + "-" + i;
      const delayMs = delays[i % delays.length];
      const controller = new AbortController();
      const a = pool.query(
        "SELECT pg_sleep(0.12), pg_backend_pid() AS pid, '" + marker + "-A' AS marker",
        { signal: controller.signal, rowDecoder: "object" },
      );
      const b = pool.query(
        "SELECT pg_sleep(0.25), pg_backend_pid() AS pid, '" + marker + "-B' AS marker",
        { rowDecoder: "object" },
      );
      const aOutcomePromise = settle(a, marker + " A boundary");
      const bOutcomePromise = settle(b, marker + " B boundary");
      const activeA = await waitActive(marker + "-A");
      const pidA = Number(activeA.pid);
      let activeB;
      if (maxPipeline > 1) {
        activeB = await waitActive(marker + "-B");
        assert.notEqual(Number(activeB.pid), pidA, "PostgreJS Pool must isolate a signal-bearing query from a shared pipelined backend");
      } else {
        activeB = await active(marker + "-B");
        assert.equal(activeB, undefined, "P1 B must remain queued while A holds the only Pool connection");
      }

      await sleep(delayMs);
      const beforeAbort = await Promise.race([
        aOutcomePromise,
        sleep(10).then(() => ({ kind: "pending" })),
      ]);
      let aOutcome;
      let timing;
      if (beforeAbort.kind === "pending") {
        timing = "abort-requested-while-A-pending";
        controller.abort();
        aOutcome = await aOutcomePromise;
      } else {
        timing = "A-result-observed-before-abort";
        aOutcome = beforeAbort;
        controller.abort();
      }

      if (aOutcome.kind === "fulfilled") {
        assert.equal(aOutcome.value.rows[0].marker, marker + "-A");
        aFulfilled++;
      } else {
        assert.equal(aOutcome.kind, "rejected", "A must settle exactly once");
        assert.equal(aOutcome.error.name, "AbortError", "A must report caller abort");
        assert.equal(codeOf(aOutcome.error), "57014", "A cancellation must retain PostgreSQL SQLSTATE 57014 as cause");
        aAborted++;
      }

      const bOutcome = await bOutcomePromise;
      if (bOutcome.kind === "fulfilled") {
        assert.equal(bOutcome.value.rows[0].marker, marker + "-B");
        const pidB = Number(bOutcome.value.rows[0].pid);
        if (maxPipeline > 1) assert.notEqual(pidA, pidB, "B must execute on a backend distinct from signaled A");
        bFulfilled++;
        fs.appendFileSync(file, JSON.stringify({
          case: marker, configuration: label, delay_ms: delayMs, timing,
          a_outcome: aOutcome.kind, a_sqlstate: codeOf(aOutcome.error) ?? null,
          b_outcome: bOutcome.kind, a_pid: pidA, b_pid: pidB,
          b_was_active_before_abort: Boolean(activeB),
        }) + "\n");
      } else {
        bFailed++;
        bFailureCodes.push(codeOf(bOutcome.error) ?? "NO_SQLSTATE");
        fs.appendFileSync(file, JSON.stringify({
          case: marker, configuration: label, delay_ms: delayMs, timing,
          a_outcome: aOutcome.kind, b_outcome: bOutcome.kind,
          b_sqlstate: codeOf(bOutcome.error) ?? null, b_error: bOutcome.error?.message ?? null,
        }) + "\n");
      }

      const health = await pool.query("SELECT 1 AS ok", { rowDecoder: "object" });
      assert.equal(Number(health.rows[0].ok), 1, label + " pool health after settlement");
    }
    const summary = {
      max_pipeline: maxPipeline,
      max_connections: maxConnections,
      completion_boundary_iterations: iterations,
      a_fulfilled: aFulfilled,
      a_aborted: aAborted,
      b_fulfilled: bFulfilled,
      b_failed: bFailed,
      b_failure_codes: bFailureCodes,
    };
    fs.appendFileSync(file, JSON.stringify(summary) + "\n");
    if (bFailed > 0) failRecord(label + ": B was rejected/canceled in " + bFailed + "/" + iterations + " trials; SQLSTATEs=" + bFailureCodes.join(","));
    else record(label + ": " + iterations + " boundary trials; A fulfilled=" + aFulfilled + ", aborted=" + aAborted + "; B fulfilled=" + bFulfilled);
  } catch (error) {
    failRecord(label + ": " + error.message);
  } finally {
    await pool.close(0);
  }
}

try {
  const pkg = JSON.parse(fs.readFileSync("node_modules/postgrejs/package.json", "utf8"));
  fs.appendFileSync(file, "Package: postgrejs@" + pkg.version + "\n");
  fs.appendFileSync(file, "Node.js: " + process.version + "\n");
  fs.appendFileSync(file, "PostgreSQL fixture: 16.16; strict TLS; rejectUnauthorized=true\n");
  assert.equal(pkg.version, "3.17.1", "Stage 6 must test exact postgrejs@3.17.1");
  const probePool = poolFor(1, 1);
  try {
    const probe = await probePool.query("SELECT version() AS version, pg_backend_pid() AS pid", { rowDecoder: "object" });
    fs.appendFileSync(file, "Server: " + probe.rows[0].version + "\n");
    fs.appendFileSync(file, "Initial backend PID: " + probe.rows[0].pid + "\n");
  } finally {
    await probePool.close(0);
  }
  await completionObservedBeforeAbort(1, 1, 8);
  await completionObservedBeforeAbort(4, 2, 8);
  await completionBoundaryRace(1, 1, 18);
  await completionBoundaryRace(4, 2, 18);
} catch (error) {
  failRecord("Stage 6 harness error: " + (error?.stack ?? error));
} finally {
  await observer.end();
}
