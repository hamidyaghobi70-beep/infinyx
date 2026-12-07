# RINOVYX — Stage 4 WP0 Read-Only Repository Inventory

- **Document ID:** `RINOVYX-REPORT-STAGE4-WP0-001`
- **Version:** 1.0
- **Status:** READ-ONLY INVENTORY COMPLETE — IMPLEMENTATION NOT AUTHORIZED
- **Work package:** WP0 — Exact-head inventory and compatibility confirmation
- **Inventory date:** 2026-12-07
- **Repository:** `hamidyaghobi70-beep/infinyx`

## 1. Reviewed baseline

The Stage 4 SQLite implementation is already present in the integration history.

- **Integration branch:** `integration/infinyx-core-runtime-v1`
- **Exact integration head reviewed:** `c7e029b0916ec178ec636fb0efcb8ff5720bc327`
- **Implementation PR:** #136 — merged
- **Versioned contract PR:** #135 — merged
- **Implementation source branch:** `fix/sqlite-versioned-memory-implementation-2026-12-03`
- **Implementation head:** `bc078d4b5c95052ee452191d58c4249f10eef94d`
- **Merge commit:** `c7e029b0916ec178ec636fb0efcb8ff5720bc327`

This inventory does not imply that the integration branch is approved for release or production.

## 2. Existing implementation

The reviewed integration tree contains:
- `src/core/sqlite-memory-store.ts` — `SQLiteVersionedMemoryStore`;
- `src/core/guarded-memory-port.ts` — guarded authorization/audit boundary with versioned operations;
- `src/core/contracts.ts` — `MemoryPort` and `VersionedMemoryPort` contracts;
- `src/core/in-memory-memory-store.ts` — non-durable reference store;
- SQLite and guarded-SQLite tests, including CAS and process-lock scenarios.

The adapter uses Node's built-in `node:sqlite` `DatabaseSync`; no third-party SQLite dependency is declared in `package.json` or the lockfile.

The adapter:
- opens a file-backed database and rejects `:memory:`;
- restricts duplicate opens of the same resolved path within the process;
- configures `journal_mode=DELETE`, `synchronous=FULL`, `locking_mode=EXCLUSIVE`, and `busy_timeout=5000`;
- uses `BEGIN IMMEDIATE` transactions for mutations and compare-and-set operations;
- retains per-address revision tombstones after deletion;
- exposes versioned reads, conditional writes, and conditional deletes through the guarded boundary when supported.

The adapter's `version` column is a per-address mutation revision for compare-and-set semantics. It is **not** a schema-versioned data envelope and does not by itself implement a schema migration strategy.

## 3. Exact-head CI evidence

GitHub Actions run **47028582700** was associated with implementation head `bc078d4b5c95052ee452191d58c4249f10eef94d`.

Recorded jobs:
- Ubuntu verification — success;
- macOS verification — success;
- Windows verification — success;
- Dependency Security Audit — success.

The Ubuntu job log records Node.js **v22.23.5** and successful SQLite adapter and guarded-SQLite test files. The CI workflow selects Node.js major version 22; it does not explicitly test the declared minimum `22.12.0`.

This is evidence for the exact implementation commit and the CI-resolved runtime, not a local test claim and not production-readiness evidence.

## 4. Runtime compatibility finding

The repository declares:

`"node": ">=22.12.0"`

The implementation imports `DatabaseSync` from `node:sqlite`.

Official Node.js documentation states that `node:sqlite` was added in Node 22.5.0 and that it was no longer behind `--experimental-sqlite` starting in Node 22.13.0; it remains experimental in the Node 22 line.

- [Node.js v22.13.0 SQLite documentation](https://nodejs.org/download/release/v22.13.0/docs/api/sqlite.html)
- [Node.js v22.23.0 SQLite documentation](https://nodejs.org/download/release/v22.23.0/docs/api/sqlite.html)

**Finding:** The declared minimum includes Node 22.12.x, while the CI evidence only proves execution on Node 22.23.5. The minimum-version contract is therefore not demonstrated. Before implementation is treated as runtime-compatible, either:
1. raise the declared minimum to Node 22.13.0 or later and test that floor; or
2. explicitly support Node 22.12.x with the required experimental runtime flag and test that launch configuration.

No package manifest or runtime setting was changed as part of this inventory.

## 5. Runtime wiring

The reviewed `src/server.ts` constructs `new CoreEngine()` without a Memory factory and starts the server runtime. Therefore:
- the SQLite adapter is present as an opt-in component;
- it is not wired into the server composition root;
- no tenant/actor identity source, policy, or audit sink is configured for persistent Memory by this server entry point;
- runtime activation is not established and remains unauthorized.

## 6. Gaps against the Founder-approved Stage 4 architecture

The following are not established by the merged adapter and its reviewed tests:

1. **Encryption:** values are plaintext JSON; encryption at rest is not implemented.
2. **Key custody:** no independent key provisioning, rotation, revocation, or recovery mechanism is provided.
3. **Data classification/allowlist:** no approved field-level classification or persisted-data allowlist is implemented.
4. **Schema envelope/migrations:** per-address CAS revisions exist, but a versioned schema envelope and controlled migration framework are not established.
5. **Retention/deletion policy:** adapter delete semantics exist, but retention schedules, legal holds, and lifecycle policy are not implemented.
6. **Backup/restore:** no operational encrypted backup and restore procedure is evidenced.
7. **Filesystem permissions:** the adapter creates the parent directory recursively but does not itself establish a restrictive owner/mode policy; host-level permissions remain unverified.
8. **Failure injection:** tests cover statement failure/rollback and process locking, but the operational note explicitly leaves power loss, disk-full, filesystem corruption, and ambiguous commit outcomes untested.
9. **Runtime composition:** the server does not supply the adapter or trusted Memory dependencies.

The F-01 durable Audit store remains a separate workstream and must not be conflated with this Memory adapter.

## 7. WP0 exit decision

**WP0 read-only inventory: COMPLETE.**

The existing SQLite/CAS implementation should be treated as an existing candidate to assess and harden, not as work to recreate.

**WP0 unresolved compatibility item:** the declared Node.js minimum and the `node:sqlite` flag boundary require a documented resolution and exact-floor verification.

**Next package:** WP1 — data contract and classification. This must define an explicit initial allowlist, prohibited fields, versioned schema envelope, size/serialization rules, retention/deletion semantics, and null/missing behavior before further implementation is considered.

## 8. Governance record

- Repository inspection only.
- No source code, package manifest, lockfile, runtime configuration, database, or migration was changed.
- No database or key was created.
- No real customer data was used.
- No Agent or Tool was activated.
- No Provider was connected.
- No merge, release, deployment, or runtime activation was performed or authorized.
- Implementation authorization remains **NOT GRANTED**.
