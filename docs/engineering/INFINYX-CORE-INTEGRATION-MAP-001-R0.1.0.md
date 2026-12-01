# INFINYX Core Integration Map and Baseline Audit

- Document ID: INFINYX-CORE-INTEGRATION-MAP-001
- Version: R0.1.0
- Review date: 2026-12-01
- Status: DRAFT — DOCUMENTATION-ONLY TECHNICAL ASSESSMENT
- Repository: hamidyaghobi70-beep/infinyx
- Intended audience: Founder, architecture reviewers, implementation owners
- Scope: read-only repository inspection and integration planning
- Authorization boundary: no source-code, schema, database, runtime, credentials, production configuration, merge, release, or deployment changes authorized

## 1. Executive conclusion

The repository has a usable Core Runtime candidate and a separate Identity/Tenant Membership foundation, but these are not yet one integrated, production-ready platform. The best current Core Runtime candidate identified in this review is branch `fix/infinyx-audit-remediations`, based on the prior Integration Runtime work and containing the PR #78 remediation set. The Identity/Tenant Membership work in PR #70 is a controlled-transfer candidate, not a branch to merge wholesale.

The next engineering priority is to establish a trusted identity-to-Core boundary and a verifiable PostgreSQL transaction foundation. Do not start the Ledger or Commission Engine before those foundations have durable semantics and real database integration tests.

This document is a planning map, not proof of implementation readiness. CI success on a branch does not establish production readiness, and no new tests were run as part of this read-only review.

## 2. Repository baseline and comparison snapshot

The following SHAs were observed during the review. Some branch values below are abbreviated because the review notes retained only their short prefixes; re-fetch full refs before using them in a commit, review, or release decision.

| Ref | Observed SHA / status | Interpretation |
|---|---|---|
| `main` | `b2c861c290b66f2a1f0046e45a1db1850155deab` | Protected baseline; must not be changed without explicit Founder approval |
| `integration/infinyx-core-runtime-v1` | `ef309b7…` | Earlier integrated Core Runtime candidate |
| `work/core-engine-v1-hardening` | `5153886…` | Historical predecessor; same tree as Integration branch in the observed comparison, 133 commits behind |
| `feature/core-engine-v1` | `4b231a7…` | Earlier Core Engine foundation |
| `feat/pr2-tenant-membership-foundation` | `00754a3…` | PR #70 identity, tenant membership and PostgreSQL foundation |
| `fix/infinyx-audit-remediations` | `79a2ea69b462d20012065929150a9033eb442611` | Current preferred Core Runtime candidate in this review; PR #78 head |

### 2.1 Branch relationship findings

- Integration Runtime was observed 215 commits ahead and 4 commits behind `main`; it therefore needs deliberate reconciliation with the newer main changes before any authoritative integration decision.
- `work/core-engine-v1-hardening` was observed 133 commits behind Integration with no changed files in the direct tree comparison. Treat it as a historical predecessor rather than a second independent integration candidate.
- `fix/infinyx-audit-remediations` was observed 17 commits ahead of Integration and is the preferred Core Runtime candidate for continued review.
- PR #78 is open and Draft. Its reviewed head is `79a2ea69b462d20012065929150a9033eb442611`. The four reported checks were successful: Ubuntu, macOS, Windows, and Dependency Security Audit. This does not close the residual security and durability gaps described below.
- PR #69 (Project Foundation) and PR #70 (Tenant Membership Foundation) were observed open and Draft, not merged. PR #70 is based on PR #69 and is substantially behind the Integration Runtime branch; port selected capabilities rather than merging the old branch wholesale.

## 3. Target integration architecture

The following is the intended integration flow, not a claim that all components currently exist or are connected:

```text
HTTP / API
   |
   v
OIDC / JWKS token verification
   |
   v
External identity -> internal user resolution
   |
   v
Authenticated Principal
   |
   v
Tenant / store membership and scoped authorization
   |
   v
Core Runtime protected-operation boundary
   |
   v
PostgreSQL transaction boundary
   |-- durable idempotency
   |-- domain aggregate locks / version checks
   |-- append-only audit
   |-- transactional outbox
   |
   v
Domain DAL
   |
   +--> Ledger (future; not present in reviewed baseline)
           |
           v
       Commission Engine (future; not present in reviewed baseline)
```

The identity envelope at trusted ingress should be server-resolved and include the authenticated internal actor, selected tenant/legal entity/accounting scope, authorization and policy versions, command ID, correlation ID, and idempotency identity. Client-supplied actor, tenant, merchant, or role values are data, not proof of authority.

## 4. Component disposition

| Capability | Current evidence | Recommended treatment |
|---|---|---|
| Core Engine lifecycle, module registry and dependency checks | Present in Core Runtime branches | Preserve from `fix/infinyx-audit-remediations`; reconcile with main before adoption |
| Protected Operation Executor and agent lifecycle hardening | Present in PR #78 candidate | Preserve; retain residual trusted-actor and durable-idempotency gates |
| OIDC/JWKS verifier | Present in PR #70 branch | Controlled transfer and independent security review |
| Internal user and external identity mapping | Present in PR #70 migrations | Controlled transfer after migration and identity model review |
| Tenant membership / invitations / lifecycle | Present in PR #70 | Reconcile with Single-Tenant v1 policy; retain future multi-tenant readiness without activating broader business tenancy |
| PostgreSQL Pool and tenant transaction helper | Present in PR #70 | Controlled transfer; extend for financial transaction semantics |
| API composition | Runtime API exists; identity/persistence integration is incomplete | Adapt deliberately; do not overwrite package files wholesale |
| Durable financial Unit of Work | Not established by reviewed integration | Design and implement as a separate foundation |
| Financial DAL, immutable Ledger, Commission Engine | Not present in reviewed Core Runtime baseline | New design and implementation after foundation gates |

## 5. Material integration conflicts and risks

### 5.1 Trusted principal is not yet the Core caller authority

PR #70 defines an `AuthenticatedPrincipal` created after OIDC/JWKS verification and internal user resolution. The Core Runtime protected-operation executor still receives a caller object and reads `caller.actorId`; the inspected executor does not itself require or validate the PR #70 authenticated-principal brand.

**Required outcome:** API middleware must establish a verified principal, and the Core protected-operation boundary must accept a trusted server-created identity context rather than trusting a caller-supplied actor ID. Tests must prove that forged, missing, expired, or cross-request principals are denied. Preserve the separation between authentication, membership authorization, and operation policy.

### 5.2 Tenant transaction helper is not a financial Unit of Work

PR #70's tenant transaction helper provides a useful base: validate principal, begin a transaction, set tenant context transaction-locally, verify active membership, lock the membership row, run the callback, then commit or roll back.

That is not sufficient for financial posting. The reviewed implementation attempts rollback after a failed commit path; a connection loss during COMMIT can leave the outcome unknown. A generic thrown error does not represent this state safely.

**Required outcome:** explicitly model `UNKNOWN_OUTCOME` for ambiguous commit/provider outcomes; preserve the original operation identity; do not blindly retry; resolve via authoritative database/provider evidence. Uncertain connections must be discarded safely rather than returned to the pool as healthy. The final design must define how the operation's durable status is recovered after process restart.

### 5.3 Idempotency is not durable

The Core Protected Operation Executor documents its duplicate suppression as in-memory, per-process object-identity suppression only. It explicitly does not provide durable replay protection or exactly-once semantics.

**Required outcome:** add a durable idempotency record with a globally unique operation identity, canonical request fingerprint, stable stored outcome, and atomic relationship to the business transaction, audit record, and outbox event. Same key with a different canonical payload must be rejected and audited. Corrections/refunds must be new linked operations, never mutation of the original.

### 5.4 Audit and Outbox are not yet proven atomic

The in-memory Event Bus is process-local and non-durable. It cannot replace a transactional outbox. The reviewed baseline does not prove that a financial journal post, idempotency result, audit event, and outbox record commit atomically.

**Required outcome:** persist audit and outbox records in the same database transaction as the business state transition, with stable event IDs, correlation IDs, replay controls, and independent delivery/reconciliation. Consumers must be idempotent.

### 5.5 PostgreSQL RLS integration tests can be skipped in CI

The PR #70 RLS integration test selects `describe.skip` when `INFINYX_TEST_DATABASE_URL` is absent. The inspected CI workflow installs dependencies, checks migration syntax, typechecks, runs unit tests and builds, but does not provision a PostgreSQL service or set that database variable.

Therefore, a green CI result does not prove that PostgreSQL RLS integration tests ran.

**Required outcome:** CI must provision a real supported PostgreSQL instance, apply migrations, configure the integration database URL, run the RLS integration suite, and fail if the required integration suite is skipped. Report the executed test count and database version.

### 5.6 Identity contract collision with main

The reviewed main baseline contains a different `src/core/authenticated-principal.ts` implementation based on a static PEM JWT verifier and tenant claim. PR #70 uses OIDC/JWKS, maps issuer/subject to an internal user ID, and treats tenant selection/membership as a separate authorization step.

**Recommended direction:** use the PR #70 OIDC/internal-identity architecture as the design baseline, subject to security review, but integrate it with Core Runtime deliberately. Do not merge either implementation over the other without a documented contract decision and migration plan.

### 5.7 Package and migration integration must be deliberate

PR #70 introduces `pg`, `openid-client`, and `node-pg-migrate`; the Integration Runtime has a different package/dependency set. Combine dependencies and lockfiles intentionally. Do not replace `package.json` or the lockfile wholesale.

Review migrations for ordering, prerequisites, rollback safety, RLS policy correctness, application DB roles, migration ownership, and production-safe backfill. The presence of migration files is not proof they have been applied or tested against a real PostgreSQL service.

### 5.8 Process isolation is not an OS sandbox

PR #78 improves process-isolated policy execution and graceful shutdown, but a child process is not an operating-system security sandbox. Cooperative cancellation does not guarantee termination of a non-cooperative provider or external operation. Keep these limitations explicit in threat models and runtime policy.

## 6. Ordered implementation gates

### Gate 1 — Trusted Identity to Core Runtime

- Choose and document one canonical principal contract.
- Verify OIDC issuer, audience, authorized party, signature, key rotation, expiry and clock handling.
- Resolve external issuer/subject to immutable internal user identity.
- Resolve tenant/store membership independently from authentication.
- Bind the verified principal to API request context and Core protected operations.
- Reject caller-supplied actor/tenant/role as authority.
- Add negative tests for forged identity, expired token, inactive membership, cross-tenant access and privilege escalation.
- Reconcile main's existing principal file without changing main.

**Exit evidence:** reviewed contract, migration plan, security tests, exact commit SHA, CI run IDs and independent review.

### Gate 2 — PostgreSQL integration and RLS proof

- Deliberately combine PostgreSQL dependencies and lockfiles.
- Define pool lifecycle, startup/shutdown behavior, TLS policy and least-privilege application roles.
- Review migration ordering and rollback/backfill behavior.
- Configure CI with a real PostgreSQL service.
- Run RLS tests without skip; test missing tenant context, cross-tenant reads/writes, connection reuse and transaction-local context reset.
- Verify tenant membership checks and concurrency behavior against PostgreSQL, not only mocks.

**Exit evidence:** migration logs, PostgreSQL version, test run/job IDs, executed test count, no skipped required integration tests, and exact SHA.

### Gate 3 — Financial Transaction Foundation

- Define a financial Unit of Work with explicit transaction boundaries.
- Add durable idempotency and canonical request fingerprints.
- Add immutable append-only audit records.
- Add transactional outbox.
- Define aggregate locks, deterministic lock order, version checks and revalidation after lock acquisition.
- Define ambiguous commit handling and `UNKNOWN_OUTCOME` recovery.
- Test process restart, duplicate requests, conflicting payloads, deadlocks, serialization races, partial failures and connection loss around commit.
- Preserve immutable original financial records; corrections use linked compensating entries.

**Exit evidence:** database-backed integration tests, concurrency tests, process-restart recovery evidence, audit/outbox atomicity proof, independent review and documented failure semantics.

### Gate 4 — Ledger

Only after Gates 1–3 are accepted: implement append-only double-entry journal, currency/book balancing, immutable posted entries, linked reversals, projections/rebuild, accounting periods, approval separation and reconciliation. No real payment or production financial activity is implied.

### Gate 5 — Commission Engine

Only after Ledger and policy reconciliation: implement versioned commission rules, attribution, deterministic assessments, payable lifecycle, refund reservations, settlement orchestration, provider capability checks, unknown outcomes and reconciliation. Commission R0.5 remains a historical baseline until an approved successor explicitly resolves open commercial mechanics.

## 7. Founder policy constraints to preserve

- Single-Tenant v1 with future Multi-Tenant readiness; do not activate broader tenant/store business flows without separate approval.
- The global five-unsettled-product-unit admission cap is platform-wide across all stores/merchants; do not reinterpret it as a per-store cap.
- Customer five-unit purchase cycles (24-hour clock from fifth unit; 72-hour incomplete-cycle eligibility review) are separate from the global admission cap, recurring settlement cycles, and Commission R0.5 settlement SLA.
- Shared identifier changes must not reset or bypass the global counter.
- Store liabilities remain attributable to the relevant store; no implicit cross-store netting.
- Financial originals are immutable; returns/refunds and corrections are linked compensating operations.
- AI may analyze and recommend, but cannot independently approve financial outcomes or execute payments.
- Sensitive actions require least privilege, human authorization, four-eyes controls where specified, and immutable audit.
- Unknown outcomes remain unknown until authoritative evidence resolves them; no blind retries.
- NATS remains optional unless an evidence-based architecture decision requires it.
- Blockchain Intelligence remains read-only in v1.
- Shutdown v6.2 remains HOLD.
- RPO <= 5 minutes and RTO <= 1 hour are architecture targets only; they are not demonstrated operational performance or an SLA. Restore tests and measured recovery evidence remain outstanding.

## 8. Explicit non-goals and non-authorization

This map does not authorize or claim:
- source-code implementation or refactoring;
- database/schema changes or migration execution;
- Core/agent activation or runtime configuration;
- provider connection, credential creation, or secret rotation;
- merchant onboarding, financial ledger activation, credit issuance/redemption, or real transfers/payouts;
- changes to `main`;
- merging, closing, retargeting or approving existing PRs;
- release, deployment, or production activity.

PR #78's reported green checks are limited to that PR head and its configured jobs. They do not prove the unimplemented financial, identity-integration, durable-idempotency, RLS-in-CI, or production controls described here. No tests were run during this documentation audit.

## 9. Evidence inventory and limitations

Selected exact file blob SHAs read during this review:

| Ref | File | Blob SHA |
|---|---|---|
| `feat/pr2-tenant-membership-foundation` | `src/core/authenticated-principal.ts` | `bf7247808f05f2a185bcf82e4c61bbaf57dd0029` |
| `feat/pr2-tenant-membership-foundation` | `src/core/oidc-jwks-verifier.ts` | `74effb180585eddae10a41a4bd14e2771e0ac700` |
| `feat/pr2-tenant-membership-foundation` | `src/persistence/postgres-pool.ts` | `bd72aec82ae1b1f5b17256e78fb3292638014b2f` |
| `feat/pr2-tenant-membership-foundation` | `src/persistence/tenant-transaction.ts` | Read during prior audit; re-fetch exact blob SHA before implementation |
| `feat/pr2-tenant-membership-foundation` | `src/persistence/postgres-rls.integration.test.ts` | Read during prior audit; re-fetch exact blob SHA before implementation |
| `feat/pr2-tenant-membership-foundation` | `.github/workflows/ci.yml` | `dff0a77d1f2ec6d531c5b9c2112953ae197c96d7` |
| `feat/pr2-tenant-membership-foundation` | `migrations/001_initial_tenant_schema.cjs` | `9eec3188f68dbd51b53e68b04869d28794c1d1fd` |
| `feat/pr2-tenant-membership-foundation` | `migrations/004_internal_identity_foundation.cjs` | `53019abbfac8ac6f8dc75174a885b513ba09629d` |
| `feat/pr2-tenant-membership-foundation` | `migrations/005_internal_user_membership_mapping.cjs` | `efa8dc86ad72018dad9fbd88f1afaf6bfd07ae76` |
| `fix/infinyx-audit-remediations` | `src/core/protected-operation-executor.ts` | `ef10590e3897cef669116a98ba5207ce1994119c` |
| `fix/infinyx-audit-remediations` | `src/core/event-bus.ts` | `a635fd0ae8956df42fd5336e992616c1dfb96da0` |

Limitations:
- This was a read-only inspection, not an independent security audit or full code review.
- Full branch SHAs for some historical refs were not retained in the review notes; re-fetch them before any future exact comparison.
- The RLS CI behavior was inferred from the inspected test and workflow configuration; no CI rerun was performed.
- No local test, build, migration, or database command was run in this review.
- A green CI report from an earlier PR run is not proof that skipped PostgreSQL integration tests executed.

## 10. Decision requested

Founder review is requested on this proposed sequence:

1. Approve Gate 1 and Gate 2 as the first implementation slice, on a dedicated non-main branch, after source reconciliation and explicit implementation authorization.
2. Keep Gates 3–5 blocked until the preceding gate evidence is reviewed and accepted.
3. Preserve all existing PRs as Draft until their individual evidence and disposition are reviewed.
4. Keep `main` unchanged; no merge, release, deployment or production financial action is included in this proposal.

**Current disposition:** DRAFT FOR FOUNDER / INDEPENDENT REVIEW. This document itself does not grant implementation authority.
