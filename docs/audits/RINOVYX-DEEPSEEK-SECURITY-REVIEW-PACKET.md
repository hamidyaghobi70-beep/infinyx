# RINOVYX V1 — Independent DeepSeek Security Review Packet

**Purpose:** independent adversarial review of the current RINOVYX V1 candidate. This packet is for review only; it does not authorize merge, deployment, Neon migration, or real-money operations.

## Candidate and scope

- Repository: `hamidyaghobi70-beep/infinyx`
- Branch: `integration/rinovyx-v1-staged-finance-20261222`
- Review against the current branch head when the reviewer opens it. The last fully validated application-code candidate was `9e59ccabf990ba6a66150dde9fd4046ca7d1de0c`; subsequent commits primarily add workflow safeguards, tests and audit/operations documentation.
- Active PR: #365 — https://github.com/hamidyaghobi70-beep/infinyx/pull/365
- PR #365 remains Draft and unmerged.

Review the complete current diff against the PR base, not only the files listed below. Give special attention to:

1. PostgreSQL migration ownership and privilege lifecycle, especially migrations 039, 074, 078, 119, 121, 123 and 167–187.
2. SECURITY DEFINER functions, fixed search paths, RLS/BYPASSRLS boundaries, role memberships, SET ROLE/RESET ROLE ordering, grants to PUBLIC, and temporary EXECUTE grants to SESSION_USER used for trigger creation.
3. Buyer wallet accounting, fee checkout capture, idempotency, ledger immutability, seller acceptance, cancellation/non-delivery/dispute/refund boundaries, and the separation between RINOVYX fees and direct buyer-to-seller settlement.
4. Seller acceptance and fee-checkout trigger path in migration 185, including the column-limited SELECT grants to `infinyx_rinovyx_fee_checkout_executor`.
5. Fee cash declaration timeout/review path in migration 186.
6. Product image cleanup queue, worker membership and cleanup executor in migration 187.
7. Guarded Neon staging workflow: `.github/workflows/rinovyx-neon-staging-migrations.yml`, including the repository-variable gate, exact manual confirmation, NOLOGIN `infinyx_app` role provisioning, and fail-closed behavior.
8. Tenant isolation, concurrency/race conditions, replay attacks, privilege escalation, audit-event integrity, and operational failure handling.

## Product and security constraints

- RINOVYX is a marketplace platform; seller pricing, discounts, shipping, packaging, delivery costs and the seller's direct collection of the remaining purchase amount are outside platform control.
- V1 has no online payment gateway or live-money transaction path.
- The platform fee is 7% across categories.
- The buyer deposit/fee belongs to RINOVYX under the current model; do not silently reinterpret it as seller funds or escrow.
- Statutory refund rights and valid dispute handling must remain possible. No wallet credit may extinguish a legal right to a cash refund.
- `infinyx_app` is intended as a NOLOGIN, non-privileged privilege-group role. A separate low-privilege LOGIN runtime identity must inherit its grants; it must not be the Neon admin migration credential.
- `rinovyx_app` on Neon is a privileged migration-only credential. It is a member of Neon-managed `neon_superuser` and must never be used by the application runtime.
- The Neon staging migration workflow has not been run. No Neon or Production migrations have been applied by this work.
- Cloudflare service `infinyx` is unrelated legacy infrastructure and must not be introduced into RINOVYX.

## Automated evidence already observed

- PostgreSQL 17 full-chain rehearsal on candidate `9e59ccabf990ba6a66150dde9fd4046ca7d1de0c`: run `51712174610`, success; 187 migrations applied, ordered ledger verified, rerun idempotency verified.
- CI on the same candidate: run `51712174709`, all jobs succeeded, including PostgreSQL RLS integration, historical migration upgrade, Keycloak OIDC/PostgreSQL BFF interoperability and dependency security audit.
- Browser E2E: run `51712174618`, RTL and WebKit/Safari-engine jobs succeeded.
- Core Engine v1: run `51712181300`, Ubuntu, Windows and macOS jobs succeeded.
- Authenticated-principal security tests: run `51712181355`, success.
- A later change added scoped seller-acceptance ledger/tenant-membership grants after an RLS integration failure; the subsequent RLS integration run passed.
- A later change hardened the Neon workflow with a second explicit approval gate and pre-migration role provisioning. Latest fully validated branch head: `59c15a22b0b2d6fcd8476fd22aab8a2a6d0dcd4e` (the subsequent review-packet update is documentation-only). On that head, PostgreSQL 17 migration rehearsal run `51713849519`, CI run `51713855333`, Browser E2E run `51713855320`, Core Engine v1 run `51713855351`, and authenticated-principal security run `51713855412` all succeeded.

Automated tests are evidence, not proof of security. Independently inspect the SQL and application code.

## Required review questions

For each item, answer **Pass**, **Finding**, or **Not verifiable**:

1. Can any untrusted user, tenant, seller, buyer or worker obtain privileges beyond its intended role?
2. Can any SECURITY DEFINER function be exploited through search_path manipulation, unsafe dynamic SQL, owner confusion, default PUBLIC EXECUTE or a lingering membership/CREATE/EXECUTE grant?
3. Are temporary role memberships and SESSION_USER EXECUTE grants always revoked on every successful path, and are failures transactionally rolled back?
4. Are trigger functions owned by dedicated least-privilege roles rather than the migration login?
5. Do the buyer wallet and fee journals preserve double-entry/accounting invariants, immutable history, exact idempotency and tenant isolation under concurrency?
6. Can cancellation, seller non-delivery, buyer complaint or statutory refund paths strand or incorrectly recognize buyer funds?
7. Does migration 185 grant only the exact columns required by seller acceptance and its confirmation trigger?
8. Does migration 187 prevent arbitrary users from claiming or completing image-cleanup work, and can it delete only eligible product-image objects?
9. Can the Neon workflow run without both explicit gates? Can it accidentally use the migration credential as runtime? Does its preflight fail closed on unexpected role attributes?
10. What is missing from tests, monitoring, backups, key/secret rotation, incident response or legal review before a controlled staging pilot?

## Required output format

Return a concise but evidence-rich report:

- **Overall verdict:** Pass / Conditional pass / Fail.
- **Critical findings:** each with exact file and line range, severity, concrete attack/failure scenario, impact, and minimum safe correction.
- **High/medium/low findings:** same evidence format.
- **False-positive risks:** explain why any suspected issue is not exploitable, with code evidence.
- **Missing tests:** exact regression tests needed.
- **Release blockers:** ordered by severity.
- **What you could not verify:** explicitly list missing runtime, environment, secret, legal or production evidence.

Do not modify the repository, run migrations, change secrets, dispatch workflows or perform external actions during this review. Do not treat a green CI result as a substitute for inspecting the code.

 
## Superseding staging evidence — 2026-12-25

This section supersedes earlier statements in this packet that Neon staging migrations have not been run.

- Exact candidate at the time of this audit: PR #365 head `a3a83c83ac107bf5147f0d8d4101acfcf4fef327`, open/Draft/unmerged.
- Neon staging migration run `51714955686`: success. The dedicated Neon branch `rinovyx-v1-staging-20261225` / `br-winter-queen-bglz74wu`, database `rinovyx_test`, now contains 183 unique applied migrations. Ordered ledger verification and rerun idempotency passed.
- PostgreSQL 17 migration rehearsal run `51714955702`: success.
- Exact-head push CI `51714955680`, Browser E2E `51714955669`, Core Engine v1 `51714960148`, authenticated-principal security `51714960152`, and pull_request CI `51714960156`: all completed successfully.
- Direct read-only catalog audit: 146 public tables; 119 have RLS enabled and forced; 27 do not have RLS, but the NOLOGIN runtime privilege-group `infinyx_app` has no direct CRUD privileges on those 27. The separate Neon login `rinovyx_app` is a highly privileged migration identity (including Neon administrative membership) and must never be used by application runtime.
- The intended runtime login `rinovyx_runtime` and separate secret are not yet provisioned. The Render inventory contains only a live static-site preview, not the backend/worker runtime. Neon private object storage has an empty private bucket; provider-backed PUT/HEAD/GET/DELETE and durable cleanup acceptance remain outstanding.
- The direct SQL review found 194 SECURITY DEFINER functions with fixed search_path; 104 are executable by `infinyx_app`. Review the complete definitions, grants, ownership, tenant scoping, authorization checks and side effects function-by-function. A fixed search_path alone is not sufficient proof of safety.
- No production migration, merge, backend deployment, live payment, real SMS or real-money movement has occurred.

The reviewer must inspect the current branch head rather than assuming this recorded SHA remains current after subsequent documentation or code commits. Automated results above apply only to the exact SHA named above.


## Follow-up code and staging review — 2026-12-25 (candidate ecb13f60625770913ad1ef167fb244d4bd784e8a)

This is an evidence update for the independent reviewer, not an independent security verdict.

### Exact-head automated evidence
- PR #365 head: `ecb13f60625770913ad1ef167fb244d4bd784e8a`; PR remains open, Draft and unmerged.
- Push CI run `51795732133`: all 9 jobs completed successfully, including macOS/Node 24, Ubuntu and Windows matrix, PostgreSQL RLS integration, historical migration upgrade, dependency audit and Keycloak OIDC/BFF interoperability.
- PostgreSQL 17 migration rehearsal run `51795731962`: success.
- Browser E2E run `51795731968`: success.
- These results apply only to the named SHA.

### Function-level review evidence
- Read the live staging definitions (as `rinovyx_runtime`) for `platform_verify_deposit_payment_declaration`, `platform_complete_manual_refund`, `platform_record_manual_refund_beneficiary`, and `platform_approve_buyer_wallet_credit`.
- The reviewed functions are SECURITY DEFINER with fixed `search_path = pg_catalog, public`; each checks that the supplied actor matches transaction-local `app.user_id` and independently checks active platform staff / permission before privileged work.
- Deposit verification locks the order row, verifies the declaration amount against the persisted deposit snapshot, requires a payment-reported event, refuses a previously reviewed declaration, and writes a privileged audit event alongside the verified ledger event.
- Manual refund completion checks the exact persisted deposit amount/currency, requires a matching pending refund initiation and a previously recorded beneficiary confirmation, validates evidence metadata, serializes order/idempotency operations, and writes the refund evidence review, ledger completion event and security audit event in one database transaction.
- Buyer wallet credit approval requires a claimed buyer order, active buyer case, exact recognized platform-fee amount, and no pending/completed cash refund. It writes an immutable approval record; the separate buyer remedy-election path remains disabled pending the legal cash-refund exception.
- The API currently hard-disables buyer fee checkout reservation, cash declaration review and checkout capture. The wallet API comments and route guards confirm that mutating wallet operations are not exposed pending complete vertical-slice acceptance.
- Platform finance transaction middleware enforces permission checks and fresh MFA for payment verify/reject and refund completion. API tests include unauthenticated, malformed-input and stale-MFA rejection cases.

### Residual findings / not independently verifiable
- The refund-beneficiary record stores an operator-entered confirmation method, opaque buyer confirmation reference and reason. The database validates their shape and actor permission, but does not itself prove that the buyer actually supplied that confirmation. Before any real refund operation, the operational procedure must retain verifiable buyer-consent evidence and the independent reviewer must decide whether the evidence reference is sufficient.
- Manual refund bank transaction identifiers, transfer references, settlement timestamps and uploaded evidence are operator-supplied. The current workflow records and audits them; it does not independently query a bank or PSP. Reconciliation against the receiving bank statement remains an operational control, not a code-proven fact.
- Live OIDC provider behavior, signed MFA claims from a real OTP challenge, provider-backed private object-storage PUT/HEAD/GET/DELETE, and actual Render runtime behavior remain unverified.
- **Superseding live staging check (2026-12-25):** the Neon ledger now contains 195 unique migrations and ends at `199_rinovyx_bind_seller_referral_to_authenticated_context`. Migrations 198 and 199 are applied. Direct read-only ACL checks confirmed `rinovyx_runtime`, `infinyx_app` and PUBLIC cannot execute `rinovyx_auto_confirm_expired_delivery_windows(integer)`. The applied referral function binds both owner and tenant to authenticated transaction context (`app.user_id` and `app.tenant_id`). Migration 200 is a newer code-branch cleanup that removes obsolete delivery-deadline fields from buyer order status; it is not applied to Neon. The full function-by-function review remains incomplete.
- Runtime can also execute the reviewed SECURITY DEFINER finance functions. This is not, by itself, proof of an exploitable route: the API and function bodies apply actor/permission checks. Continue the complete function-by-function review, especially verifying that every route sets a verified actor context and requires the appropriate MFA where applicable.

### Release implications
- Do not enable buyer wallet credit election, fee checkout capture, or live-money processing for the pilot.
- Do not accept the manual refund process as bank-verified until its external evidence/reconciliation procedure is documented and tested.
- Keep the two-hour deadline worker disabled in the application configuration; its database privilege remains a separate hardening task.
- No Neon privilege change, merge, deployment, paid resource, or real-money transaction was performed during this review.
