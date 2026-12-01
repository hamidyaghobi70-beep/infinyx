# INFINYX — Architecture Consolidation & Conflict Register R0.1

- Document ID: INFINYX-ARCH-CONSOLIDATION-CONFLICT-REGISTER-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — READ-ONLY RECONCILIATION
- Repository: hamidyaghobi70-beep/infinyx
- Working branch: docs/founder-architecture-documentation-bundle-r0.1.0
- Main baseline: b2c861c290b66f2a1f0046e45a1db1850155deab
- Source-preservation checkpoint before this register was created: a8b50d75d0a22a7eddce4f0748f3df9619fd516a

## 1. Purpose and evidence boundary

This register reconciles the architecture documents and pull-request evidence available on 2026-12-01. It identifies precedence, contradictions, missing evidence, and decisions that remain open. It is not a source-code audit, legal/accounting opinion, independent review, Founder approval, implementation authorization, or production-readiness declaration.

Evidence was read from exact Git refs and file blobs. PR states are reported as returned by GitHub at the time of this review. A document copied into the working documentation branch retains its original source content and blob identity; copying does not merge its source PR or change its approval status.

## 2. Repository and PR baseline

### 2.1 Repository baseline

| Item | Observed value |
|---|---|
| Repository | hamidyaghobi70-beep/infinyx |
| Default branch | main |
| Main HEAD | b2c861c290b66f2a1f0046e45a1db1850155deab |
| Working documentation branch | docs/founder-architecture-documentation-bundle-r0.1.0 |
| Working branch comparison | 49 commits ahead / 0 behind main before this reconciliation pass; five source-preserved copies and this register were then added |
| Latest reconciliation-pass commit | a8b50d75d0a22a7eddce4f0748f3df9619fd516a |

The working documentation branch is not main. Its contents are not automatically canonical for main.

### 2.2 Relevant PR snapshot

| PR | Subject | Head branch / SHA | State at review | Disposition |
|---|---|---|---|---|
| #117 | Commission technical baseline R0.4 | docs/commission-architecture-r0.4-decision-baseline / f0554fdf7ee9458674903ac794baa027d24ddb6a | Open, Draft, unmerged | R0.4 document states Founder approval of technical architecture only |
| #118 | Commission commercial baseline R0.5 | docs/commission-architecture-r0.5-founder-commercial-baseline / 57127e3b9e221ec34c6e1aad40cbc61ae7be02f7 | Open, Draft, unmerged | Founder-directed commercial/domain supplement to R0.4 |
| #119 | Stage 4 consolidated findings CF-01..CF-06 | docs/stage4-consolidated-findings-001 / 7be957364c6db5218a355b36010f2ab57bb5d579 | Open, Draft, unmerged | All six findings remain open; Implementation Gate closed |
| #121 | Architecture Consolidation R1 | docs/architecture-consolidation-r1 / 5a3db319a8a40d631539b98617f707b5464f2df1 | Open, Draft, unmerged | Records global architecture, D6-B, experimental D7 and open decisions |
| #122 | Stage 4 Architecture Decision Baseline R1 | docs/stage4-arch-decision-baseline-r1 / 9f4ea250313030eae99ddbc896713e20e1693502 | Open, Draft, unmerged | Records D6-B and D7 boundaries and acceptance requirements |
| #70 | Tenant membership / OIDC / PostgreSQL foundation | feat/pr2-tenant-membership-foundation / 00754a36a4e7bf4b1ac6c9685a79f2b3d00354f2 | Open, Draft, unmerged | Candidate identity/membership foundation; not integrated into main |
| #78 | Core runtime audit remediations | fix/infinyx-audit-remediations / 79a2ea69b462d20012065929150a9033eb442611 | Open, Draft, unmerged | Candidate Core runtime branch; not integrated into main |
| #110 | Authenticated-principal regex correction | fix/stage4-h01-auth-regex-validation / a1345bbaa6fd9e614bd626dde14b7ddf7143883e | Open, Draft, unmerged | Exact updated head has no check run claimed in its PR description |

PR metadata, branch comparisons, and file lists were re-fetched for this reconciliation. No PR was merged or modified.

## 3. Architecture source precedence

For the Commission capability, the documented working precedence should be:

1. **INFINYX-COMMISSION-ARCH-002 R0.4** — technical architecture baseline. Its status says Founder-approved on 2026-11-30 for technical architecture scope only. It selects PostgreSQL, READ COMMITTED with explicit row locking, deterministic lock order, durable idempotency, transactional audit/outbox, and UNKNOWN_OUTCOME recovery. It does not approve commercial, tax, accounting, legal, or jurisdictional policy.
2. **INFINYX-COMMISSION-ARCH-003 R0.5** — later Founder-directed first-release commercial/domain supplement. It explicitly supersedes earlier conflicting commercial drafts for first release while retaining R0.4 technical controls.
3. **INFINYX-ARCH-CONSOLIDATION-R1 and INFINYX-STAGE4-ARCH-DECISION-BASELINE-R1** — global architecture and Stage 4 decision records. D6-B is selected as an architectural design; D7 values are experimental only. Both remain Draft PR documents, not merged into main.
4. **Earlier R0.1 conceptual drafts and conversation-derived summaries** — useful historical design material only. They must be corrected or marked superseded wherever they contradict the higher-precedence documents above.

This precedence is a reconciliation recommendation grounded in the later documents' explicit precedence language. Final Founder acceptance of the consolidated package remains pending.

## 4. Conflict register

### C-001 — Progressive commission versus merchant-specific flat contractual rates

- **Severity:** High — commercial correctness.
- **Earlier draft:** INFINYX-COMMISSION-ENGINE-001-R0.1 describes progressive commission policy.
- **Later source:** R0.5 §4.2 (blob c149960f32e9b7449741a94aa6e7d841fec55590) requires a merchant-specific flat contractual rate and prohibits progressive, tiered, marginal, volume-band, retroactive-tier, and threshold-triggered models in first release.
- **Working disposition:** R0.5 governs first-release commercial design. The R0.1 Commission Engine draft is superseded on this point and must not be used as an implementation specification.
- **Open:** Commissionable basis, exclusions, currency, rounding, contract changes and qualifying-sale maturity details.

### C-002 — Five-unsettled-unit global cap and customer 24h/72h cycle versus R0.5 exclusions

- **Severity:** Critical — sales admission and customer/merchant obligations.
- **Earlier draft/register:** Global five-unit cap; 24-hour customer cycle and 72-hour incomplete-cycle review; 24-hour per-obligation settlement target. The current R0.2 Architecture Draft Register repeats these as cross-cutting constraints.
- **Later source:** R0.5 §6 and §12 explicitly exclude the five-item cap, counter, sales pause/admission stop, debt cap, and automatic suspension/penalty. R0.5 defines a recurring 24-hour settlement operating cycle, not a rolling 24-hour deadline for every payable. R0.5 does not adopt the earlier customer 24h/72h cycle.
- **Working disposition:** These earlier rules are not valid first-release Commission requirements under R0.5. Remove them from the current cross-cutting baseline and mark their older drafts as superseded for R0.5 first release. Do not silently preserve their implementation implications.
- **Open:** If the Founder wishes to restore any cap or customer-cycle rule, it requires a new explicit decision and versioned successor.

### C-003 — 24-hour settlement SLA versus recurring 24-hour settlement cadence

- **Severity:** High — financial operations.
- **Earlier draft:** Settlement R0.1 describes a 24-hour settlement SLA target.
- **Later source:** R0.5 §6 and §13 FD-C09 define a recurring 24-hour process cycle and explicitly prohibit treating it as a floating per-payable deadline.
- **Working disposition:** Use recurring-cycle semantics. No per-obligation 24-hour SLA, automatic penalty, or suspension is implied.
- **Open:** Cycle anchor, timezone, cutoff, scheduler ownership, holiday/calendar rules and operational provider capabilities.

### C-004 — Global Treasury model conflates Merchant Receivables with Partner Payables

- **Severity:** High — accounting and domain ownership.
- **Earlier draft:** INFINYX-FINANCIAL-TREASURY-001-R0.1 lists Merchant Payables as a conceptual bucket and does not adequately distinguish amounts owed by merchants to INFINYX from amounts owed by INFINYX to partners/payees.
- **Later source:** R0.5 §11 explicitly separates Merchant Receivables & Billing from Partner Payables & Settlement and prohibits implicit netting between them absent separately approved accounting policy.
- **Working disposition:** Model merchant receivables, platform commission revenue, partner payables, customer purchase credits, refunds and provider-clearing positions as distinct obligations/accounts with explicit ownership. No cross-category or cross-merchant netting by default.
- **Open:** Chart of Accounts, legal entity, accounting book, recognition timing, tax and jurisdictional treatment.

### C-005 — Integer minor units versus R0.4 fixed-precision accounting representation

- **Severity:** High — monetary correctness.
- **Earlier draft:** INFINYX-LEDGER-ARCHITECTURE-001-R0.1 requires integer minor units.
- **Later source:** R0.4 §7 and related accounting controls require explicit currency precision and fixed-precision decimal representation; currency-specific precision and rounding are versioned.
- **Working disposition:** R0.4 is the Commission technical baseline. The generic integer-minor-unit statement must be revised to a currency-aware representation consistent with R0.4. Do not assume every currency has two decimal places.
- **Open:** Exact decimal storage/serialization format, currency metadata source, rounding stages and FX policy.

### C-006 — RPO/RTO presented as targets versus R1 open decision

- **Severity:** High — resilience claims.
- **Earlier draft:** INFINYX-BCDR-ARCH-001-R0.1 presents RPO ≤5 minutes and RTO ≤1 hour as architecture targets.
- **Later source:** Architecture Consolidation R1 §16 lists RPO/RTO as open decisions.
- **Working disposition:** The earlier values are candidate proposals only, not an accepted baseline, measured capability, SLA or production commitment. BCDR must label them OPEN / PROPOSED until explicitly re-approved.
- **Open:** Recovery objectives, criticality tiers, dependency analysis, backup retention/location, restore evidence and service-specific recovery sequencing.

### C-007 — PostgreSQL described as merely proposed in generic data draft

- **Severity:** Medium — technical consistency.
- **Earlier draft:** INFINYX-DATABASE-DATA-ARCH-001-R0.1 describes PostgreSQL as proposed and Prisma as a candidate.
- **Later source:** R0.4 §8 and §9 select PostgreSQL for Commission technical architecture and specify READ COMMITTED, explicit row-level locks, deterministic lock ordering, unique constraints and version-checked updates.
- **Working disposition:** Record PostgreSQL as selected for the Commission technical baseline. Do not infer that ORM, hosting, global platform deployment or production database operations have been selected or implemented.
- **Open:** ORM/SQL boundary, exact supported PostgreSQL major version at implementation, migrations, roles/grants, backup strategy and platform-wide adoption scope.

### C-008 — Single-Tenant v1 confused with merchant/tenant/legal-entity identity

- **Severity:** High — authorization and data isolation.
- **Earlier drafts:** Some R0.1 conceptual models use store, merchant, customer and tenant too interchangeably.
- **Later source:** R0.4 §3 explicitly distinguishes Tenant, Merchant, Legal Entity and Accounting Book. R0.5 supports multiple participating merchants and merchant-scoped contracts.
- **Working disposition:** Single-Tenant v1 does not mean one merchant, and merchantId must not be substituted for tenantId. Model and authorize each scope distinctly. Tenant scope must be enforced across queries, caches, jobs, events, exports, reports, inbox/outbox and integrations.
- **Open:** Final legal-entity/accounting-book mapping, tenant selection and membership model, and exact single-tenant deployment semantics.

### C-009 — Main authenticated-principal contract versus OIDC/JWKS internal identity proposal

- **Severity:** Critical — trusted identity.
- **Main evidence:** main HEAD b2c861c290b66f2a1f0046e45a1db1850155deab contains src/core/authenticated-principal.ts, blob 8c478b8250d95e429cbb0c7522107c0e31536245. It uses a configured static PEM RS256 verifier and accepts tenant_id as a token claim.
- **Alternative evidence:** PR #70 proposes OIDC/JWKS, external identity keyed by (issuer, subject), internal user resolution, and membership as a separate authorization step. PR #70 is Open/Draft/Unmerged.
- **Additional evidence:** PR #110 proposes a Bearer parsing correction to the main principal file, but its exact head a1345bbaa6fd9e614bd626dde14b7ddf7143883e has no exact-head check run claimed in the PR description.
- **Working disposition:** Do not merge either identity implementation wholesale. Define one canonical principal contract and migration plan; separate authentication, internal user mapping, membership, tenant authorization and operation authorization. Client-supplied tenant/actor/role values must never establish authority.
- **Open:** Identity provider, JWKS/key rotation, internal identity lifecycle, membership registry, request-context propagation, revocation freshness and failure behavior.

### C-010 — Trusted identity design is not wired into the protected Core runtime

- **Severity:** Critical — security boundary.
- **Evidence:** Core Integration Map blob 3f603400c569879e783ca1c98fb6d8858c565ea7 identifies PR #78 as a Core Runtime candidate and PR #70 as a separate identity/membership candidate. PR #78 remains Open/Draft/Unmerged at head 79a2ea69b462d20012065929150a9033eb442611. The main baseline does not contain src/server.ts or src/core/protected-operation-executor.ts at the paths inspected; the Core executor is on the separate candidate branch.
- **Working disposition:** Gate 1 remains a design/verification gate, not a completed integration. A trusted principal must flow from verified ingress through membership authorization to the Core operation boundary; no caller-supplied actorId is sufficient.
- **Open:** Selected integration branch, exact source baseline, composition wiring, runtime enforcement, durable operation identity and negative security tests.

### C-011 — R0.1 Trusted Operation capability does not fully encode Founder D6-B

- **Severity:** High — revocation/effect ordering.
- **Earlier draft:** Gate 1 conceptual design proposes opaque server-internal operation capabilities.
- **Later source:** Architecture Consolidation R1 §11 and Stage 4 Decision Baseline R1 §3 select D6-B: EFFECT_START_AUTHORIZED is committed in a separate transaction immediately before protected effect start; revocation and authorization serialize against authoritative common database state.
- **Working disposition:** Capability design must be subordinate to D6-B and must not imply that issuing a capability proves execution. An authorization marker is not evidence that a handler ran or an external effect occurred.
- **Open:** Immutable deadline, execution budget, durable lifecycle, locking/isolation details and unknown-outcome recovery.

### C-012 — D7 values confused with production limits

- **Severity:** High — runtime safety and capacity.
- **Later source:** Architecture Consolidation R1 §12 and Stage 4 Decision Baseline R1 §4 record experimental values only: 64 concurrent operations/runtime, queue 128, admission wait 2 seconds, execution deadline 30 seconds, child depth 16, aggregate child activity 60 seconds.
- **Working disposition:** These values may be used only as a measurement baseline. They are not production policy, not implementation authorization, and not proof of enforced limits.
- **Open:** Representative workload, reproducible load/recovery measurements and separately approved production values.

### C-013 — Shutdown v6.2 and Agent/Tool boundary

- **Severity:** Critical — privileged execution.
- **Later source:** Architecture Consolidation R1 §12 records Shutdown v6.2 as HOLD. R0.4 and R0.5 restrict Agent capabilities and prohibit autonomous financial approval/execution.
- **Working disposition:** Preserve Shutdown v6.2 HOLD. Agent/Tool execution remains disabled. AI may assist/recommend but cannot independently approve contracts, post Ledger entries, issue credits, initiate transfers/refunds, or bypass authorization.
- **Open:** Any future capability requires a separate scoped design, authorization, security review and runtime evidence.

### C-014 — Independent audit and Stage 4 implementation gate

- **Severity:** Critical — governance.
- **Later source:** PR #119 records CF-01 through CF-06 as open. CF-01 transaction-aware Unit of Work; CF-02 trusted principal; CF-03 PostgreSQL serialization; CF-04 D6-B completion; CF-05 D7 production evidence; CF-06 independent audit. Its document states Implementation Gate CLOSED.
- **Working disposition:** Keep all six findings OPEN until exact evidence is produced and independently assessed. Design documents, owner-authored comments, branch CI, and copied files do not close these findings.
- **Open:** Haniyeh independent review against refreshed exact source/PR snapshots, critical/high finding disposition, real PostgreSQL concurrency/failure tests, and separate Founder authorization for any named implementation slice.

## 5. Confirmed alignment — no conflict identified in this pass

The following principles are mutually consistent across the higher-precedence documents reviewed:

- Modular Monolith remains the default; extraction requires evidence.
- Immutable financial history with linked reversals/adjustments.
- Durable idempotency and canonical payload binding.
- UNKNOWN_OUTCOME must remain explicit; no blind retry.
- Provider submission/acceptance is not settlement finality.
- AI is not an autonomous financial operator.
- Blockchain Intelligence v1 is read-only.
- No direct access to Core private internals or Core persistence from Commission modules.
- Separate approval, execution and reconciliation duties.
- Documentation, implementation, testing, independent review, Founder approval, merge, release and deployment are separate gates.

## 6. Required document corrections

The following R0.1 documents must be treated as superseded on the conflicting points until a reviewed successor is prepared:

| Existing document | Required correction |
|---|---|
| INFINYX-COMMISSION-ENGINE-001-R0.1 | Remove progressive tiers and five-item cap from first-release baseline; align to R0.5 flat merchant-specific contract rate |
| INFINYX-GLOBAL-SALES-ADMISSION-001-R0.1 | Mark five-unit global cap as excluded from R0.5 first release; no sales stop/cap behavior |
| INFINYX-SETTLEMENT-RECONCILIATION-001-R0.1 | Replace rolling 24-hour SLA interpretation with recurring 24-hour cycle; preserve R0.4 provider evidence and UNKNOWN_OUTCOME controls |
| INFINYX-BCDR-ARCH-001-R0.1 | Mark RPO/RTO values OPEN / proposed, not accepted targets |
| INFINYX-LEDGER-ARCHITECTURE-001-R0.1 | Align money representation with R0.4 currency precision and fixed-precision accounting rules |
| INFINYX-FINANCIAL-TREASURY-001-R0.1 | Separate Merchant Receivables & Billing from Partner Payables & Settlement; prohibit implicit netting |
| INFINYX-DATABASE-DATA-ARCH-001-R0.1 | State PostgreSQL is selected for Commission R0.4 technical baseline; keep ORM/platform-wide choices appropriately open |
| INFINYX-DOMAIN-MODEL-ER-ARCH-001-R0.1 | Distinguish Tenant, Merchant, Legal Entity, Accounting Book, Store and Customer |
| INFINYX-TRUSTED-IDENTITY-SECURE-CORE-GATE1-001-R0.1 | Integrate D6-B semantics and reconcile against main, PR #70 and PR #78 evidence |
| INFINYX-ARCHITECTURE-DRAFT-REGISTER-001-R0.2 | Replace outdated five-unit cap, 24h/72h customer cycle, 24h SLA and RPO/RTO assertions with the precedence and status in this register |

No historical source document should be silently rewritten. Corrections must be issued as versioned successors with explicit supersession notes.

## 7. Open decision register

| ID | Decision | Current status / required owner |
|---|---|---|
| OD-01 | Commissionable basis: tax, shipping, discounts, coupons and fees | OPEN — Founder + accounting adviser |
| OD-02 | Attribution clock start, identity resolution, direct purchases and conflict handling | OPEN — Founder + privacy/legal adviser |
| OD-03 | Settlement cycle anchor, timezone, cutoff and holiday rules | OPEN — Founder |
| OD-04 | Customer purchase-credit amount, caps, expiry and redemption | OPEN — Founder + accounting/legal adviser |
| OD-05 | Merchant referral rate reduction, duration and stacking | OPEN — Founder |
| OD-06 | Currency, FX, precision, rounding and accounting/tax treatment | OPEN — Founder + accounting adviser |
| OD-07 | Chart of Accounts, legal entity and accounting book ownership | OPEN — Founder + accounting adviser |
| OD-08 | Canonical identity provider and principal contract | OPEN — Founder / security architecture |
| OD-09 | Membership lifecycle, tenant selection and revocation propagation | OPEN — Founder / security architecture |
| OD-10 | D6-B immutable deadline and execution budget | OPEN — Founder |
| OD-11 | D6-B PostgreSQL lock/serialization protocol and recovery semantics | OPEN — engineering proposal + independent verification |
| OD-12 | D7 production capacity limits | OPEN — measured proposal + Founder |
| OD-13 | RPO/RTO, backup retention and recovery objectives | OPEN — Founder / operations |
| OD-14 | Core integration branch and exact source baseline | OPEN — repository owner / architecture review |
| OD-15 | CF-01..CF-06 closure and independent audit | OPEN — Haniyeh independent review + Founder disposition |
| OD-16 | Hosting, observability and deployment tooling | OPEN — Founder / engineering |

No default is inferred for an OPEN item.

## 8. Required next sequence

1. Correct the Architecture Draft Register and documentation index to reflect the precedence in this document.
2. Produce reviewed successors for the nine conflicting R0.1 domain drafts listed in §6; retain historical versions unchanged.
3. Reconcile R0.4, R0.5, R1 and Stage 4 decisions into one traceable decision matrix.
4. Refresh exact source, PR heads, file lists, diffs, CI and PostgreSQL evidence immediately before independent review.
5. Obtain Haniyeh's independent report against the frozen exact-SHA snapshot. Shima and DeepSeek may provide complementary reviews; neither substitutes for the independent audit or Founder decision.
6. Present unresolved decisions and proposed dispositions to the Founder.
7. Keep Implementation Gate CLOSED until independent findings are dispositioned and the Founder separately authorizes a named implementation scope.

## 9. Explicit non-authorization

This register is documentation-only. It does not authorize source-code changes, schema/DDL/migrations, database changes, runtime activation, provider connection, financial execution, Agent/Tool execution, main modification, PR merge, release, deployment, or production operations. No tests were run as part of this reconciliation.
