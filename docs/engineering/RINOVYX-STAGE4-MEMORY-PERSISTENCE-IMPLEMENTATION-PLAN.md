# RINOVYX — Stage 4 Memory Persistence Implementation Plan

- **Document ID:** `RINOVYX-PLAN-STAGE4-001`
- **Version:** 1.0
- **Status:** PRE-IMPLEMENTATION PLAN — FOUNDER ARCHITECTURE APPROVED
- **Related architecture:** `RINOVYX-ARCH-STAGE4-001`
- **Related baseline:** `docs/security/memory-boundary-stage4.md`
- **Implementation authorization:** NOT GRANTED
- **Execution boundary:** Planning and evidence preparation only

## 1. Objective

Define a controlled, evidence-driven sequence for implementing durable SQLite-backed Memory persistence behind the existing guarded Memory boundary.

This plan does not authorize code changes, dependency installation, database creation, migration execution, runtime activation, merge, release, or deployment.

## 2. Current baseline and constraints

The existing Stage 4 reference boundary documents:
- `MemoryPort` as the module-facing abstraction;
- `GuardedMemoryPort` as the policy, tenant-scope, validation, and audit guard;
- `InMemoryMemoryStore` as a non-durable reference implementation;
- M1–M7 as implemented reference controls;
- M8–M13 as not implemented: encryption, key lifecycle, retention/deletion/backup, durable audit, data classification, and migration strategy.

The reference boundary states that the current MemoryPort contract is not changed by the guarded-memory work. The approved Stage 4 architecture requires a versioned persistence representation and additional controls. Any apparent contract or schema change must therefore be resolved explicitly before implementation; it must not be silently introduced by an adapter.

The F-01 Audit SQLite store is a separate workstream and must remain separate from Memory persistence.

## 3. Work packages and order

### WP0 — Exact-head inventory and compatibility confirmation

**Status: COMPLETE (read-only).** Evidence is recorded in [RINOVYX-STAGE4-WP0-READ-ONLY-INVENTORY.md](RINOVYX-STAGE4-WP0-READ-ONLY-INVENTORY.md). The existing SQLite/CAS adapter is already merged into `integration/infinyx-core-runtime-v1`; it must be assessed and hardened rather than recreated. The declared Node.js minimum (`>=22.12.0`) is not proven compatible with `node:sqlite` without a flag across the full range; the CI run used Node `v22.23.5`. This compatibility floor must be resolved before runtime acceptance.

Before any code change:
1. Identify the exact source branch and commit selected for Stage 4 work.
2. Read the current MemoryPort contract, GuardedMemoryPort, reference store, Core composition root, package/runtime constraints, and all related tests from that exact commit.
3. Identify existing persistence-related code or dependencies, if any.
4. Confirm the supported Node.js version and evaluate SQLite driver compatibility without installing or changing dependencies.
5. Reconcile the MemoryPort contract, stored-value semantics, versioned envelope, null/missing behavior, and error mapping.
6. Confirm that the proposed Memory database path and lifecycle do not overlap the F-01 Audit database or its operator contract.

**Exit evidence:** source inventory, exact commit SHA, compatibility matrix, and a concise list of decisions requiring Founder input. No implementation in WP0.

### WP1 — Data contract and classification

**Status: FOUNDER POLICY/DEFAULTS APPROVED — INITIAL ALLOWLIST EMPTY; OPERATIONAL IDENTIFIERS PENDING.** See [RINOVYX-STAGE4-MEMORY-DATA-CONTRACT-PROPOSAL.md](../architecture/RINOVYX-STAGE4-MEMORY-DATA-CONTRACT-PROPOSAL.md). The Founder approved on 2026-12-07 the conservative boundary of non-sensitive, system-generated operational state only, with explicit prohibition of personal/customer data, raw messages/conversations, credentials/tokens/sessions, bank/payment/financial data, health/biometric/special-category data, and unknown/unclassified data. The initial record allowlist is intentionally empty; no record type is approved for persistence. Envelope v1, mandatory expiry, default TTL 7 days, maximum TTL 30 days, and no implicit refresh-on-read are approved.

Define before schema implementation:
- the permitted Memory record fields and explicit allowlist;
- data classification and prohibited fields;
- tenant, namespace, key, actor, and module scope semantics;
- versioned record envelope and canonical serialization rules;
- maximum record size and validation behavior;
- retention and deletion semantics;
- behavior for null values and missing records, consistent with the approved port contract.

**Exit evidence:** reviewed data contract and schema proposal. No real customer data.

### WP2 — Persistence and security design

Specify:
- SQLite schema, indexes, constraints, and transaction boundaries;
- one-writer/single-process ownership model;
- file permissions and filesystem assumptions;
- encryption-at-rest approach and independently managed key custody;
- key provisioning, rotation, revocation, and recovery;
- failure handling for disk-full, I/O errors, corruption, locks, and unavailable storage;
- no volatile-memory fallback after durable-store failure.

**Exit evidence:** design review and threat/failure analysis. No database file or key material created.

### WP3 — Adapter implementation (requires separate authorization)

Only after WP0–WP2 are accepted and explicit implementation authorization is granted:
- implement the SQLite adapter behind the approved MemoryPort boundary;
- preserve GuardedMemoryPort enforcement and tenant scoping;
- keep the database handle private to the adapter;
- implement versioned serialization and controlled schema initialization;
- keep Memory storage physically separate from F-01 Audit storage;
- fail closed on persistence errors and never claim uncommitted writes succeeded.

No implementation may activate Agents or Tools.

### WP4 — Automated verification (requires implementation authorization)

Add tests for:
- tenant isolation and cross-tenant denial against the actual SQLite adapter;
- default-deny and invalid-scope behavior through the guarded boundary;
- allowlist enforcement and sensitive-field rejection;
- serialization, versioned envelopes, size limits, and null/missing semantics;
- transaction atomicity and concurrent calls within the single-process model;
- restart persistence and recovery from interrupted operations;
- disk-full, I/O, lock, corruption, and unavailable-store behavior;
- encryption and key separation;
- retention and deletion behavior;
- migration from representative prior schema versions;
- confirmation that no fallback to InMemoryMemoryStore occurs on persistent-store failure;
- explicit proof that Memory and F-01 Audit files, permissions, and lifecycle are separate.

Tests must run against the exact reviewed commit and supported runtime matrix.

### WP5 — Operational evidence and independent review (requires separate authorization)

Before any release consideration:
- validate host directory ownership and restrictive permissions;
- execute and verify encrypted backup and restore on the intended host profile;
- document retention, deletion, key rotation, recovery ownership, and incident procedures;
- capture exact-head CI evidence;
- complete independent technical/security review;
- reconcile all findings and rerun required tests.

Passing unit tests alone does not establish operational readiness.

## 4. Mandatory stop conditions

Stop the work and request a decision if:
- the current MemoryPort contract conflicts with the proposed envelope or semantics;
- tenant identity cannot be derived from a trusted principal;
- the selected SQLite driver is incompatible with the supported runtime;
- encryption/key custody cannot be implemented without embedding secrets in code or the database;
- filesystem locking or durability assumptions cannot be demonstrated;
- the design requires combining Memory and Audit stores;
- data classification or the permitted-field allowlist is unresolved;
- a failure could produce false success or silent volatile fallback.

## 5. Approval gates

| Gate | Required approval/evidence | Current status |
|---|---|---|
| Architecture direction | Founder decision | APPROVED |
| WP0 exact-head inventory | Read-only evidence | COMPLETE; Node minimum compatibility remains an explicit finding |
| WP1 data contract/classification | Empty initial allowlist; envelope v1; mandatory expiry; TTL 7/30 days | FOUNDER DEFAULTS APPROVED; technical field/schema constraints pending |
| WP2 persistence/security design | Approved crypto, size, serialization, key, backup and filesystem profile | DESIGN DEFAULTS APPROVED; detailed implementation spec pending |
| WP3 adapter implementation | Separate explicit Founder authorization | NOT AUTHORIZED |
| WP4 automated verification | Exact-head test evidence | NOT STARTED |
| WP5 operational readiness/review | Host evidence and independent review | NOT STARTED |
| Merge/release/deployment | Separate explicit Founder authorization | HOLD |

## 6. Non-authorizations

This plan does not authorize:
- edits to application source code or package manifests;
- dependency installation or lockfile changes;
- database or key creation;
- schema migration execution;
- customer-data ingestion;
- Agent or Tool activation;
- Provider connection;
- merge, release, deployment, or production operation.

## 7. Immediate next action

WP0 is complete. WP1/WP2 Founder defaults were approved and recorded on 2026-12-07. The initial allowlist remains empty. The provider-neutral technical specification is registered at [RINOVYX-STAGE4-MEMORY-PERSISTENCE-TECHNICAL-SPEC-PROPOSAL.md](RINOVYX-STAGE4-MEMORY-PERSISTENCE-TECHNICAL-SPEC-PROPOSAL.md). A focused read-only compatibility review is now registered at [RINOVYX-STAGE4-PERSISTENCE-COMPATIBILITY-REVIEW.md](RINOVYX-STAGE4-PERSISTENCE-COMPATIBILITY-REVIEW.md), and an operational runbook draft is registered at [RINOVYX-STAGE4-MEMORY-PERSISTENCE-RUNBOOK-DRAFT.md](../operations/RINOVYX-STAGE4-MEMORY-PERSISTENCE-RUNBOOK-DRAFT.md).

The compatibility review findings have been incorporated into version 1.1 of [RINOVYX-STAGE4-MEMORY-PERSISTENCE-TECHNICAL-SPEC-PROPOSAL.md](RINOVYX-STAGE4-MEMORY-PERSISTENCE-TECHNICAL-SPEC-PROPOSAL.md) and revision 0.2 of the [operational runbook draft](../operations/RINOVYX-STAGE4-MEMORY-PERSISTENCE-RUNBOOK-DRAFT.md). The revised design proposes HMAC-derived opaque SQLite addresses with a separate index key, binds AAD to those opaque addresses, documents the serialized-string boundary and exact atomic CAS delegation, limits encryption-key rotation to an exclusive reviewed maintenance procedure, and preserves GuardedMemoryPort's public MEMORY_BACKEND_FAILED error with redacted internal causes. Index-key rebuild/recovery, cryptographic parameters/test vectors, size proofs, and exact-head verification remain open. The next bounded action is targeted cryptographic/security review of the revised address derivation, AAD framing, and key lifecycle—not implementation. The host secret facility, named recovery custodian, service identity, concrete filesystem path, and backup destination remain operational prerequisites. WP3 still requires separate explicit Founder authorization. Do not start WP3 without that authorization.


## 8. Founder decision update — 2026-12-07

The Founder approved the initial Memory data-policy boundary: only explicitly allowlisted, non-sensitive, system-generated operational state may be persisted. Personal/customer-identifying data; raw messages, DMs, emails, transcripts, uploads, and unrestricted conversation histories; passwords, API keys, tokens, sessions, private/signing/encryption keys, authentication assertions, MFA secrets/recovery codes; bank/payment/payout/financial records; health, biometric, special-category data; and unknown/unclassified data are prohibited. Unknown record types/classifications must be denied by default.

This closes the prohibited-data policy boundary. The Founder subsequently approved the empty initial allowlist, envelope v1, mandatory expiry, TTL defaults, backup defaults, and tombstone rule on 2026-12-07. No record type is approved for persistence. WP3 implementation remains unauthorized; no code or runtime changes are permitted by these decisions.


## 9. Founder decision update — 2026-12-07

The Founder approved the consolidated WP1/WP2 decision package. The initial record allowlist is empty; no application record type is currently authorized for persistence. The logical envelope is v1, expiry is mandatory, default TTL is 7 days, maximum TTL is 30 days, and implicit refresh-on-read is prohibited. Node.js 22.13.0 or later is the approved minimum target, with an exact-floor CI job required. Key material is supplied through a host-managed secret facility, separately protected recovery copy and staged rotation are required, and keys must never be stored in source control or beside the database. Backup policy is seven daily encrypted recovery points; RPO 24h and RTO 4h are planning targets pending restore drills. The database uses a dedicated service-owned local path, restrictive permissions, and a single owning process, separate from F-01 Audit. Expired/deleted data must age out of backups under a documented purge policy; restores must enforce expiry before serving data. Tombstones remain until stale-writer risk is bounded.

The exact secret facility, named recovery custodian, service identity, and filesystem path remain operational prerequisites. This decision does not authorize implementation. WP3/WP4/WP5 remain gated by separate explicit authorization and evidence.


## 10. Focused cryptographic review outcome — 2026-12-07

The focused review is registered at [RINOVYX-STAGE4-CRYPTOGRAPHIC-DESIGN-REVIEW.md](RINOVYX-STAGE4-CRYPTOGRAPHIC-DESIGN-REVIEW.md). The persistence technical specification is now version 1.2 and supersedes earlier less-specific HMAC/AAD/nonce wording.

Key findings and required design constraints:
- Key/address HMAC token derivation must include both the fully scoped namespace and key; key-only derivation leaks equality across namespaces.
- HMAC framing must specify fixed domain/version labels, 32-bit big-endian length prefixes, exact UTF-8 bytes, malformed-Unicode rejection, no implicit normalization, full 256-bit output, and strict canonical base64url.
- AAD must bind the exact opaque SQLite address tokens, envelope/AAD versions, algorithm identifier, and key ID in a frozen byte format with test vectors.
- AES-GCM nonce uniqueness is probabilistic. A process-local counter resets on restart; a SQLite-only counter can roll back on restore. Durable, rollback-aware per-key usage accounting and explicit invocation/block ceilings are blocking and remain unresolved.
- After restore, writes stay disabled until key-use accounting is reconciled; if safe reconciliation cannot be proven, a new encryption key is required before writes resume.
- The 98,304-byte envelope cap remains provisional until exact worst-case proof includes both JSON serialization layers.

**Current WP2 status:** Founder-approved architecture/policy defaults remain approved, but the detailed cryptographic design is NOT CLOSED and is not implementation-ready. The next documentation-only action is to design and compare rollback-safe nonce-accounting options, then reconcile the technical spec and runbook. Do not start WP3 or alter code, tests, package files, database, keys, migrations, runtime wiring, or live operations.

WP3 remains NOT AUTHORIZED. Merge/release/deployment and Agent/Tool/Provider activation remain HOLD.


## 11. Nonce-accounting options and current decision — 2026-12-07

Options are recorded in [RINOVYX-STAGE4-NONCE-ACCOUNTING-DESIGN-OPTIONS.md](RINOVYX-STAGE4-NONCE-ACCOUNTING-DESIGN-OPTIONS.md).

A process-local counter is rejected. A database-only counter is not sufficient across restore/rollback or writable clones. The provisional candidate is CSPRNG 96-bit nonces plus durable reservation-first per-key invocation/block accounting, with failed writes consuming reservations, and a mandatory fresh encryption key/key ID after every restore/clone/rollback before writes resume. This is conditional on an enforceable recovery-generation gate outside the database backup/clone rollback domain. If the selected host facility cannot provide that guarantee, a truly external monotonic allocator is required or WP3 remains blocked.

No numeric nonce ceiling or host mechanism is selected yet. The candidate is not certified and does not close the crypto gate. Next action: validate the host facility's actual atomicity/rollback contract and independently review the nonce construction and limits. WP3 remains NOT AUTHORIZED.


## 12. NIST nonce-limit reconciliation — 2026-12-07

A focused review identified the NIST SP 800-38D §8.3 outer limit for the proposed 96-bit RBG-based IV construction: no more than 2^32 authenticated-encryption invocations per key, aggregated across all instances using that key. This is not the operational target. The lower stop/rotation threshold and an independent cumulative-block ceiling remain to be selected and justified. The technical specification, nonce options, and runbook now record this constraint.

The usage authority must account for every use of a key across all instances and failed writes with consumed reservations. A secret-injection service alone does not establish aggregate accounting or rollback detection. If global accounting and an external recovery-generation gate cannot be proven, do not share the key across instances and do not resume writes after restore/clone; keep WP3 blocked.

**Next bounded action:** define the host/control-plane capability contract and evaluate candidate facilities against documented atomicity, durability, rollback-domain separation, concurrent-startup, outage, and stale-generation rejection guarantees. Do not select a provider based on product labels alone. No implementation, key operation, or runtime activation is authorized.


## 13. Host recovery-control contract — 2026-12-07

The host-neutral capability contract is registered at [RINOVYX-STAGE4-HOST-RECOVERY-CONTROL-CONTRACT.md](../architecture/RINOVYX-STAGE4-HOST-RECOVERY-CONTROL-CONTRACT.md). It separates secret custody, external recovery-generation control, and aggregate nonce/key-use accounting. A secret manager alone does not satisfy the latter two capabilities.

The runtime must start LOCKED and become writable only after database identity, external generation, key availability, aggregate invocation/block budget, and integrity checks succeed. Restore/clone requires an externally authorized newer generation; if prior key-use history cannot be proven complete, a fresh encryption key/key ID is required before writes. Ambiguous or unavailable control-plane outcomes fail closed.

**Next action:** compare candidate host facilities against this contract using their actual documented APIs and guarantees. No candidate can be selected from product naming alone. The exact host/platform choice is not yet available in the evidence reviewed, so no provider comparison or selection is claimed.

WP3 remains NOT AUTHORIZED. This documentation update does not authorize implementation, tests, key operations, provider connection, runtime activation, merge, release, or deployment.


## 14. Preliminary host control-plane candidate assessment — 2026-12-07

Registered [RINOVYX-STAGE4-HOST-CONTROL-PLANE-CANDIDATE-ASSESSMENT.md](RINOVYX-STAGE4-HOST-CONTROL-PLANE-CANDIDATE-ASSESSMENT.md). The documentation-only shortlist covers DynamoDB single-Region, Cloud Spanner, and Azure Cosmos DB for NoSQL. It records each transaction boundary and explicitly leaves provider selection OPEN. Vendor transaction guarantees alone do not prove rollback-resistant generation state, ambiguous-outcome reconciliation, or global nonce accounting.

Next bounded action: establish the intended hosting provider/region and deployment topology, then assess only the corresponding managed control-plane and key-management services for availability, data residency, pricing, identity, restore behavior, and documented API guarantees. No provider or account is selected or connected.

WP3 remains NOT AUTHORIZED. No cloud resources, keys, code, tests, migrations, runtime wiring, merge, release, or deployment were created or changed.


## 15. Free host candidate — Cloudflare Durable Objects — 2026-12-07

Registered [RINOVYX-STAGE4-FREE-HOST-CLOUDFLARE-ASSESSMENT.md](RINOVYX-STAGE4-FREE-HOST-CLOUDFLARE-ASSESSMENT.md). Cloudflare Workers Free with SQLite-backed Durable Objects is the leading free candidate for a low-volume transactional control-ledger feasibility review. Published quotas include 100,000 DO requests/day, 13,000 GB-s/day, 5 million SQL rows read/day, 100,000 rows written/day, and 5 GB storage.

The storage API documents strong consistency and transactions. However, Durable Objects support point-in-time recovery of their embedded SQLite state; therefore administrative rollback of the control plane itself remains a material unresolved risk. Separate KMS/secret custody and an independent rollback witness are also unproven. Free quota exhaustion must result in LOCKED/HOLD, never bypass.

**Disposition:** conditional candidate only; provider not approved or connected. Founder clarification that no RINOVYX project exists in Cloudflare is preserved; no project or namespace was created. Next action is a threat-model review of control-plane administrative rollback and whether an independent non-rollbackable witness can be obtained without introducing a paid dependency. If not, reject Cloudflare as a standalone authoritative anti-rollback service.

WP3 remains NOT AUTHORIZED. No cloud account/resource, namespace, key, code, tests, migration, runtime wiring, merge, release, or deployment was created or changed.


## 16. Free anti-rollback witness assessment — 2026-12-07

Registered [RINOVYX-STAGE4-FREE-ANTIROLLBACK-WITNESS-ASSESSMENT.md](RINOVYX-STAGE4-FREE-ANTIROLLBACK-WITNESS-ASSESSMENT.md). The existing connected GitHub repository was verified as public, so GitHub Free's public-repository branch protection/rulesets are a possible zero-cost append-only generation-witness mechanism. It must not be used as a per-encryption nonce counter. It can only witness authorized recovery-generation events.

A separate custodian/administrative principal is mandatory; otherwise the same owner can alter both the Cloudflare control plane and GitHub protections, defeating independence. No ruleset or branch protection was configured. Upstash Redis Free (250 MB/500K commands/month) is recorded as a secondary ledger candidate, but its backup restore feature means persistence alone is not anti-rollback. Neon Free and Supabase Free have additional rollback/availability limitations.

**Next gate:** Founder must identify an independent recovery custodian or reject the GitHub witness design. Do not configure rulesets, create repositories, connect providers, or create cloud resources until that authority decision is explicit.

Cloudflare mobile app installation is not evidence that a Workers account, project, or Durable Object namespace exists. The existing instruction that no RINOVYX Cloudflare project exists remains in force. WP3 remains NOT AUTHORIZED.


## 17. Founder approval — independent recovery custodian requirement — 2026-12-07

Founder approved the requirement for an independent recovery custodian in principle. This is a governance approval, not an appointment: the person's identity and exact access/recovery scope remain pending. The GitHub witness is not an active anti-rollback control until separation of duties and protections are established and verified. No ruleset, branch protection, provider connection, or resource was configured. WP3 remains NOT AUTHORIZED.


## 18. Access-control and separation-of-duties design — 2026-12-07

Registered [RINOVYX-STAGE4-ACCESS-CONTROL-SEPARATION-OF-DUTIES.md](RINOVYX-STAGE4-ACCESS-CONTROL-SEPARATION-OF-DUTIES.md), document ID `RINOVYX-DESIGN-STAGE4-SOD-001`.

The matrix defines Founder/System Owner, Independent Recovery Custodian, Runtime Operator/Service Identity, GitHub Witness Maintainer, Key Custodian, and read-only Audit Observer roles. It prohibits the Runtime Operator from controlling witness protections or key material, requires witness administration to be independent of runtime administration, and requires two distinct human approvals for restore/clone/rollback, recovery-generation changes, witness bypass, key rotation/revocation, and re-enabling writes after uncertain recovery state.

The previously approved independent-custodian requirement remains an approval in principle only. No person is appointed; identity, role mapping, provider-specific permission feasibility, and emergency delegation remain pending. The matrix is a proposal, not an enforced access-control configuration. Different usernames do not establish independence if the same person controls both underlying accounts.

**Next bounded action:** once the independent custodian and intended hosting topology are identified, perform a documentation-only feasibility check against actual GitHub and host permission models. Do not configure permissions, rulesets, provider connections, resources, or credentials. WP3 remains NOT AUTHORIZED; code, tests, migrations, runtime wiring, merge, release, and deployment remain HOLD.


## 19. Recovery tabletop exercise plan — 2026-12-07

Registered [RINOVYX-STAGE4-RECOVERY-TABLETOP-EXERCISE-PLAN.md](RINOVYX-STAGE4-RECOVERY-TABLETOP-EXERCISE-PLAN.md), document ID `RINOVYX-TESTPLAN-STAGE4-RECOVERY-TTX-001`.

The plan defines nine discussion scenarios: stale restored backup, witness outage/freshness uncertainty, witness ahead of the control ledger, missing/revoked key, missing or ambiguous nonce accounting, duplicate writable clone, ambiguous witness-write response, unavailable/conflicted recovery custodian, and free-tier quota exhaustion. Each scenario requires explicit fail-closed decisions, evidence, and role approvals. Scoring distinguishes PASS, PARTIAL, FAIL, and NOT TESTABLE; critical NOT TESTABLE items cannot be counted as passed.

The plan is **NOT EXECUTED**. A real role-based exercise is blocked on naming the Independent Recovery Custodian, selecting the intended hosting topology, obtaining provider-specific contracts, defining numeric nonce/block ceilings, and documenting role identities/delegation. A paper walkthrough before those prerequisites is procedure review only, not validation of operational controls.

**Next bounded action:** resolve the governance/topology entry criteria: Founder to identify the independent recovery custodian and intended hosting topology. After those inputs exist, perform a documentation-only provider-specific permission and contract feasibility review. No live exercise, restore, key operation, provider connection/configuration, code, tests, migration, runtime wiring, merge, release, or deployment is authorized. WP3 remains NOT AUTHORIZED.


## 20. Zero-cost hosting and recovery-control candidate decision — 2026-12-07

Registered [RINOVYX-STAGE4-ZERO-COST-HOSTING-RECOVERY-DECISION.md](RINOVYX-STAGE4-ZERO-COST-HOSTING-RECOVERY-DECISION.md), document ID `RINOVYX-DECISION-STAGE4-FREE-HOST-001`.

Following the Founder delegation to select on a zero-cost basis, the preferred **conditional evaluation topology** is Cloudflare Workers Free + SQLite-backed Durable Objects for a separate recovery-control ledger, GitHub Free public-repository ruleset/protected-branch witness for recovery-generation commitments, and the existing local file-backed SQLite Memory store retained as a separate layer on the eventual managed host. Durable Objects are not treated as a drop-in replacement for Node.js `node:sqlite`. Key custody remains a separate unresolved host-managed requirement.

Current official plan evidence records Workers Free limits of 100,000 requests/day and 10 ms CPU/request, and SQLite Durable Objects Free limits of 5 GB storage, 5 million SQL rows read/day, and 100,000 rows written/day. GitHub rulesets/protected branches are available for public repositories on Free, but repository administrators retain ruleset administration authority; GitHub is not treated as immutable. Any quota, outage, or ambiguous control-plane outcome must leave the service LOCKED. Official references are listed in the decision document and must be rechecked before implementation.

This is a candidate topology decision only. Cloudflare remains unconnected and no project/namespace/resource or GitHub ruleset has been created. The Independent Recovery Custodian remains **PENDING**; no person can be appointed without Founder identification/confirmation. Provider-specific permission, restore/rollback, witness freshness, key custody, and aggregate nonce accounting remain open gates. WP3, code, tests, migration, runtime wiring, merge, release, and deployment remain NOT AUTHORIZED / HOLD.

**Next bounded action:** documentation-only provider-contract and permission feasibility review. Separately, the Founder must appoint the IRC before a real role-based tabletop exercise or operational recovery workflow can be validated.

## 21. Provider contract and permission feasibility review — 2026-12-07

Registered [RINOVYX-STAGE4-PROVIDER-CONTRACT-FEASIBILITY-REVIEW.md](RINOVYX-STAGE4-PROVIDER-CONTRACT-FEASIBILITY-REVIEW.md), document ID `RINOVYX-REVIEW-STAGE4-PROVIDER-FEASIBILITY-001`.

The review confirms Cloudflare Workers Free + SQLite-backed Durable Objects as a conditional low-cost recovery-control candidate only. Durable Objects provide transactional storage but their 30-day PITR can restore prior ledger state; they are therefore not an independent anti-rollback witness. GitHub Free supports public-repository rulesets/protected branches, but administrators can manage protections and eligible actors may bypass them. The existing owner-administered RINOVYX repository is not an independent witness against that same owner. Keep local SQLite Memory, remote recovery control, and independently administered witness as separate trust domains.

The review records fail-closed behavior for quota exhaustion, outage, PITR/restore uncertainty, stale/unavailable witness, and ambiguous control-plane outcomes. GitHub is an asynchronous commitment channel, not a per-write nonce allocator. Independent custodian appointment, separately owned witness domain, host-managed key custody, deployment/filesystem ownership, nonce budgets, witness cadence, and recovery drills remain open.

No provider connection, account, cloud resource, Worker, Durable Object, ruleset, credential, key, permission, or runtime configuration was created or changed. The review does not appoint a custodian or authorize production provider selection. WP3 implementation remains NOT AUTHORIZED; code, tests, migration, runtime wiring, restore, merge, release, and deployment remain HOLD.

## 22. Founder nomination of Independent Recovery Custodian — 2026-12-07

Registered [RINOVYX-STAGE4-INDEPENDENT-RECOVERY-CUSTODIAN-NOMINATION.md](RINOVYX-STAGE4-INDEPENDENT-RECOVERY-CUSTODIAN-NOMINATION.md), document ID `RINOVYX-GOV-STAGE4-IRC-NOM-001`.

Founder nominated the Founder's brother as the intended Independent Recovery Custodian. The Founder subsequently confirmed the nominee's acceptance and reported that the nominee has a separate GitHub account under his own control. These are Founder-reported facts; identity/account mapping, independent recovery-channel control, permission scope, and demonstrable separation from runtime/key administration remain pending. No identity details were inferred or stored. A family relationship or separate username alone does not establish technical independence.

No account, repository, organization, permission, ruleset, provider connection, secret, key, or infrastructure was created or changed. WP3 remains NOT AUTHORIZED; provider configuration, code, tests, migration, runtime wiring, restore, merge, release, and deployment remain HOLD.

**Next gate:** obtain the nominee's public GitHub username through a non-secret channel, verify account mapping and recovery independence, then document exact permission boundaries. Do not request or store credentials in the repository.

## 23. Nominee acceptance — Independent Recovery Custodian — 2026-12-07

The Founder confirmed that the previously nominated brother has accepted the Independent Recovery Custodian responsibility. The nomination record was updated to **FOUNDER-NOMINATED / NOMINEE ACCEPTED / IDENTITY AND ACCESS VERIFICATION PENDING**.

This confirms acceptance only. Operational appointment remains pending identity/account mapping, a separately controlled GitHub owner/account and recovery channel, explicit permission boundaries, emergency delegation, and evidence that the nominee's administrative control is independent of the runtime operator and key custodian. No credentials or personal identifiers are stored in the repository.

No account, repository, organization, permission, ruleset, provider connection, secret, key, or infrastructure was created or changed. WP3 remains NOT AUTHORIZED; provider configuration, code, tests, migration, runtime wiring, restore, merge, release, and deployment remain HOLD.

**Next bounded action:** document the nominee's separate account/ownership and permission model through a secure process, without sharing passwords, tokens, recovery codes, or private keys in chat or repository.

## 24. Separate GitHub account reported for nominated custodian — 2026-12-07

The Founder reports that the nominated Independent Recovery Custodian has a separate GitHub account under his own control. This is recorded as a Founder-reported fact, not as independently verified account ownership or recovery independence.

Pending: obtain the nominee's GitHub username through an appropriate non-secret channel; verify the account is distinct from the Founder's connected accounts; confirm the nominee independently controls its recovery channel; then define the least-privilege permission scope and separation from runtime/key administration. Do not request or store passwords, personal access tokens, MFA codes, recovery codes, or private keys.

No account connection, invitation, repository permission, organization, ruleset, provider resource, secret, key, or infrastructure was created or changed. WP3 implementation remains NOT AUTHORIZED; all execution remains HOLD.

## 25. Documentation-only permission model for the Independent Recovery Custodian — 2026-12-07

This section defines the proposed least-privilege model while the nominee's public GitHub username is awaited. It does not grant access or appoint the nominee operationally.

### Required separation
- **Independent Recovery Custodian (IRC):** independently reviews recovery-generation changes, witness state, restore/rollback requests, and recovery evidence; participates in two-person approval before writes resume after uncertain recovery state.
- **Runtime Operator/service identity:** operates the application and local SQLite Memory store; must not administer the external witness, change witness protections, or control the IRC's account/recovery channel.
- **Key Custodian:** controls encryption/index-key custody and rotation under a separate documented process; must not be able to unilaterally alter the witness history or authorize recovery alone.
- **Founder:** approves governance and material recovery decisions; approval alone does not substitute for independent execution and evidence.

### Proposed permission boundaries
1. Do not add the IRC to the existing RINOVYX application repository or grant organization-wide access merely because the nominee has a separate GitHub account.
2. Prefer a separately owned witness administrative domain, with the IRC controlling its own account and recovery channel. The exact GitHub organization/repository structure and Free-plan enforcement limits require a separate feasibility check before selection.
3. Runtime credentials must have no administrative capability over witness protections, repository ownership, branch rules, or the IRC account.
4. The IRC must not receive production runtime credentials, application secrets, encryption keys, or routine write access to the application runtime.
5. Any witness change, recovery-generation reset, restore authorization, or exception requires recorded two-person approval and an immutable/out-of-band evidence trail where technically available. A GitHub commit alone is not proof of immutability against account administrators.
6. Use read-only access for audit observers. Grant no permission until the identity and provider permission model have been verified and separately authorized by the Founder.
7. Define offboarding, account-recovery failure, nominee unavailability, and emergency delegation before activation.

### Current gate status
- Nominee acceptance: **REPORTED CONFIRMED BY FOUNDER**.
- Separate GitHub account: **REPORTED BY FOUNDER; NOT TECHNICALLY VERIFIED**.
- Public GitHub username: **AWAITED**.
- Independent recovery-channel control: **PENDING VERIFICATION**.
- Permission mapping/provider feasibility: **DOCUMENTATION ONLY; PENDING**.
- Operational appointment and access grants: **NOT ACTIVE / NOT GRANTED**.
- WP3 implementation, provider connection, resource creation, keys, code, tests, migration, runtime wiring, restore, merge, release, and deployment: **NOT AUTHORIZED / HOLD**.

No passwords, tokens, MFA/recovery codes, private keys, or other secrets may be sent in chat or stored in repository documents.

## 26. Recovery authorization state machine — 2026-12-07

Created [RINOVYX-STAGE4-RECOVERY-AUTHORIZATION-STATE-MACHINE.md](../architecture/RINOVYX-STAGE4-RECOVERY-AUTHORIZATION-STATE-MACHINE.md), document ID `RINOVYX-PROTOCOL-STAGE4-RECOVERY-001`, commit `8fd633ff9eae26f2d02793f2a7c260d1f184c49a`.

The protocol defines explicit `NORMAL`, `DEGRADED_READ_ONLY`, `LOCKED`, `RECOVERY_PREPARED`, `RESTORE_IN_PROGRESS`, `VALIDATION_PENDING`, and `REOPEN_APPROVED` states; allowed transitions; fail-closed exceptional handling; isolated restore validation; two-person approval; single-writer fencing; and a secret-free recovery evidence record.

This is architecture documentation only. It does not authorize implementation, provider connection/configuration, account invitations, permissions, keys, restore, code, tests, migration, runtime wiring, merge, release, or deployment. IRC identity/account mapping and recovery independence remain pending; tabletop exercise remains unexecuted; WP3 remains NOT AUTHORIZED.

## 27. WP3 encrypted Memory adapter — implementation started — 2026-12-07

Registered WP3 implementation report: RINOVYX-STAGE4-WP3-ENCRYPTED-MEMORY-IMPLEMENTATION-REPORT.md, document ID RINOVYX-REPORT-STAGE4-WP3-ENCRYPTED-001.

Implementation branch: feat/stage4-memory-persistence-v1. Draft PR #160 targets release/core-engine-b01-baseline at b51ddb532cf8a8ad7a1b0d44caaa796a6302b49b. The first implementation slice adds AES-256-GCM encrypted storage, HMAC-SHA-256 opaque namespace/key tokens, AAD binding, distinct encryption/index key enforcement, a strict record envelope, an empty-by-default type allowlist, required expiry, 7-day helper default, 30-day maximum TTL, atomic expiry tombstones, aggregate invocation/block reservation interface, POSIX file-permission hardening, versioned SQLite schema migration with fail-closed future/incompatible schema checks, bounded opaque-address expiry scanning and CAS tombstone cleanup, and tests. Node engine floor is raised to >=22.13.0 with an exact-floor CI job. The SQLite backing path is hardened to require a private service-owned POSIX directory, mode-0600 database file, and rejection of symlink/special-file paths; Windows ACLs remain a host deployment responsibility.

Initial CI at implementation head e9d59aac484e6b4caca948c146500e23273656dd passed Ubuntu, macOS, Windows, and dependency audit. Exact Node.js 22.13.0 CI passed on 371a3b9722b0afb11c1f1154576a50f3dcb3178f. POSIX filesystem hardening passed Linux CI on 98931d4a893fc3342b333c0d62a4982ac5564574. Further GCM block-budget accounting, ciphertext address-binding, nonce-authority outage, and key-separation tests advanced the live PR head to bf9aef171ef695eee4c20f3d3028d0a65978af5f; CI run 47875936085 passed all five jobs on head bf9aef171ef695eee4c20f3d3028d0a65978af5f. Schema-version migration changes advanced the current head to 6900b4afaef53c567926d458fa714df781fba991; the subsequent expiry-sweep and schema-migration fix head 530c52f0bc88fbfcd3ab4a42aa0d03358fc64350 has passed Ubuntu, Windows, exact Node.js 22.13.0, and Dependency Security Audit; macOS remains queued.

Critical external dependencies remain deliberately unimplemented: host-managed key provider, durable global anti-rollback nonce-budget authority that accounts for both invocation count and aggregate GCM block usage, independent witness ownership, key custody/recovery, and approved record-type validators. The allowlist remains empty. No runtime wiring, production Memory writes, provider resource, secret, account permission, migration, restore, merge, release, or deployment is included.

**Status:** WP3 implementation IN PROGRESS; PR OPEN / DRAFT / NOT MERGED; runtime activation HOLD; production readiness NO-GO. Founder implementation authorization does not imply merge or deployment approval.
