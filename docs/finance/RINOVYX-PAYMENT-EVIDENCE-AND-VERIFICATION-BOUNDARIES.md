# RINOVYX Payment Evidence and Verification Boundaries

Status: design specification; not an authorization to enable payment, receipt upload, commission collection, settlement, suspension, or production database changes.

## Purpose

Keep four distinct financial events separate. A record for one event must never be treated as proof of another.

1. Buyer-to-seller payment evidence.
2. Seller assertion that the buyer's payment was received.
3. Independent verification of buyer-to-seller receipt, where authoritative evidence and an authorized reviewer exist.
4. Seller-to-RINOVYX commission settlement and independent verification of that settlement.

## Current implementation findings

The following findings were checked against the current PR #189 head at the time this document was written.

### A. Seller assertion

- `POST /store/orders/:orderId/payment-receipt` records a seller's assertion that the full customer payment was received.
- The database assigns `received_at`; the route derives a 24-hour due time and writes a commission-suspension outbox item.
- The response explicitly identifies `assertionType: seller_full_payment`.
- The outbox item is documented in code as dormant: insertion does not start a worker, scheduler, or automatic suspension.
- Migration 041 constrains `assertion_type` to `seller_full_payment`, makes the event immutable, and checks order amount/currency. It does not store a buyer-uploaded bank receipt or prove that funds arrived.

### B. Commission assessment

- `POST /commission/orders/:orderId/assess` currently requires a matching row in `rinovyx_order_payment_receipts`.
- The commission router describes that prerequisite as an explicit seller attestation.
- Migration 049 adds financial-snapshot provenance and checks that the receipt amount/currency and snapshot match.
- These checks establish consistency and provenance of the seller assertion; they do not independently verify the buyer's payment.
- Therefore a seller assertion must not be represented in UI, reporting, audit language, or policy as independent bank verification.

### C. Seller-to-RINOVYX settlement

- The tenant commission route accepts a payment submission against a closed daily commission statement, including amount, currency, optional reference/note, and idempotency key.
- The platform finance route lists and verifies/rejects those submissions through platform-only permissions and fresh MFA.
- The legacy tenant-facing verify/reject endpoints are disabled.
- This platform verification concerns the seller's payment to RINOVYX for commission settlement. It is not verification of the buyer's payment to the seller.

### D. Buyer evidence gap

- The inspected order receipt route accepts an idempotency key and creates a seller assertion; it does not accept a buyer receipt file.
- No evidence in these inspected routes establishes a complete buyer-upload, private storage, malware scanning with trusted attestation, reviewer retrieval, and independent buyer-payment verification workflow.
- A screenshot or uploaded receipt image, by itself, is not proof of funds received.

## Required target lifecycle

Use separate records, permissions, state transitions, and audit events for each event:

1. **Buyer evidence submitted** — immutable metadata references a securely stored buyer-provided artifact. Submission is unverified.
2. **Seller receipt assertion** — immutable statement by an authenticated seller, with actor and server timestamp. It remains an assertion.
3. **Buyer-payment review** — an authorized independent RINOVYX reviewer records verified, rejected, or disputed, with reviewer identity, timestamp, evidence references, and reason. Only authoritative evidence may support verified status.
4. **Commission eligibility** — may be assessed only after all existing order/financial-snapshot requirements and the Founder-approved payment-verification policy are met. Do not infer verification from the seller assertion or file upload.
5. **Seller commission settlement submission** — separate record tied to a closed daily statement.
6. **Independent settlement verification** — platform finance reviewer with the existing platform permission and MFA verifies/rejects seller-to-RINOVYX settlement. This must never mutate buyer-payment review state.

If an authoritative independent verification method is not available for the buyer-to-seller payment rail, keep the buyer-payment state unverified/disputed and do not finalize commission eligibility under a policy that requires independent verification.

## Security and accounting requirements

- Do not store receipt files in public web roots or expose direct public object URLs.
- Require private durable storage, strict tenant/order authorization, content-type and size limits, malware scanning, and a verifiable scanner attestation that the application role cannot forge.
- Preserve original evidence and immutable audit metadata; define retention, deletion, backup, and restore behavior before production use.
- Enforce idempotency and concurrency at the database boundary.
- Separate buyer evidence, seller assertions, independent reviews, commission assessments, and seller settlement submissions by type and state.
- Record actor, role, timestamp, correlation ID, evidence references, decision, and reason for every privileged transition.
- A receipt image upload must never automatically transition to verified.
- Do not activate the 24-hour suspension outbox or automatic suspension. Existing policy requires notice/manual independent review; any suspension behavior needs a separate approved implementation.
- Do not assume unknown tax, shipping, discount, or other financial components are zero. Respect DEC-OFG-03-01 and only issue a COMPLETE snapshot when required evidence is authoritative and complete.
- Preserve the narrow legacy subtotal-only behavior only with its existing limited meaning.

## Acceptance criteria before any live financial use

- Tests prove a seller assertion alone cannot satisfy an independent-verification requirement.
- Tests prove buyer evidence upload alone cannot satisfy it either.
- Tests prove buyer-payment verification and seller-to-RINOVYX settlement verification are separate permissions, tables/states, and audit events.
- Tests cover cross-tenant access, unauthorized reviewer access, tampered evidence references, replay/idempotency, concurrent review, rejection, dispute, and immutable audit history.
- Scanner attestation cannot be forged by the normal application database role.
- Private storage, malware scanning, reviewer retrieval, retention, backup, and restore are operationally tested.
- Financial snapshot migration ancestry/conflicts are reconciled before adding or applying migrations; do not add a new migration on top of unresolved 048/049 ancestry.
- Commission rules, payment rail, review authority, dispute handling, refunds/returns, and customer-facing disclosures are explicitly approved before activation.
- No production DB migration, deployment, payment collection, settlement, or suspension is authorized by this document.

## Immediate implementation order

1. Keep all real payment and suspension actions disabled.
2. Resolve and document migration ancestry for 048/049 before schema work.
3. Specify the buyer-evidence storage and reviewer boundary without reusing the seller assertion table as buyer evidence.
4. Implement independent buyer-payment review and negative tests.
5. Change commission eligibility to require the approved verification state, not merely the seller assertion.
6. Keep seller-to-RINOVYX settlement verification as a separate platform-finance workflow.
7. Run CI and security/integration tests; keep changes in Draft PRs until reviewed and separately approved.


## Migration-lineage clarification (verified against current branch refs)

The migration blocker is a cross-PR integration collision, not a content difference between PR #189 and its immediate base branch.

The following independent migration lines use overlapping numeric prefixes:

| Prefix | Buyer-checkout/media line | Subscription line | OFG-02 financial line |
|---|---|---|---|
| 047 | `047_rinovyx_buyer_capability_status.cjs` (PR #174/#175 lineage) | `047_rinovyx_subscription_billing_foundation.cjs` (PR #180) | `047_rinovyx_order_financial_snapshots.cjs` |
| 048 | `048_rinovyx_product_images.cjs` (PR #175) | — | `048_rinovyx_order_financial_evidence.cjs` |
| 049 | `049_rinovyx_buyer_receipt_upload.cjs` (PR #175) | — | `049_rinovyx_order_financial_consumer_provenance.cjs` |

The buyer-checkout/media and OFG-02 branches cannot be combined unchanged because prefixes 047, 048 and 049 collide. The subscription branch adds a separate 047 collision. Do not rename or renumber any migration until the complete intended branch ancestry and applied migration ledger are established.

A direct content-SHA comparison on PR #189's current head and its immediate base branch found identical files for OFG migrations 047, 048 and 049. Thus those three files are internally consistent across that particular base/head pair; this does not resolve their collisions with PR #174/#175 or PR #180.

The safe next step is a single integration manifest covering the exact intended predecessor PRs and all migration files, followed by reconciliation against a disposable PostgreSQL migration ledger. No production database should be used for this work.



## Exact migration inventory and CI-checker gap — 2026-12-11

A fresh GitHub Contents API inventory was taken from the current branch refs. This is a filename inventory only; it does not establish which migrations have been applied to any database.

| PR / branch | Migration files | Duplicate prefixes | Relevant result |
|---|---:|---|---|
| PR #174 `feat/rinovyx-buyer-checkout-payments` | 42 | none | Ends at buyer capability migration 047 |
| PR #175 `feat/rinovyx-product-image-upload` | 46 | none | Adds media/receipt migrations 048–051 on top of the buyer-checkout line |
| PR #177 `feature/rinovyx-hybrid-revenue-architecture` | 44 | 030 (two files) | Contains both daily settlement ledger and lead conversion tracking as prefix 030 |
| PR #180 `feature/rinovyx-zarinpal-subscription-verification-adapter` | 45 | 030 (two files) | Inherits the duplicate 030 and adds subscription migration 047 |
| OFG-02 `feature/rinovyx-ofg-02-calculation-engine` | 47 | 030 (two files) | Contains OFG-02 migrations 047, 048 and 049 |
| PR #183 audit branch | 45 | none | Contains a generated checker, but it is not present on PR #189's current branch |
| PR #189 `feat/rinovyx-v1-pilot-product-entitlement` | 47 | 030 (two files) | Includes both 030 files plus OFG-02 migrations 047–049 |

### Newly confirmed blocker on PR #189

PR #189's current tree contains both:
- `030_rinovyx_daily_settlement_ledger.cjs`
- `030_rinovyx_lead_conversion_tracking.cjs`

Its current `package.json` `db:migrate:check` script syntax-checks the daily settlement migration but omits the lead-conversion migration. The generated `scripts/check-migrations.mjs` checker from PR #183 is absent from PR #189. Consequently, the successful CI result on PR #189 does **not** establish that its migration manifest has unique numeric prefixes or that every migration is covered by the current syntax-check command.

This is a real migration integration defect, not merely a future-proofing concern. Do not execute `db:migrate:up` or merge this migration-bearing line until the duplicate prefix is resolved using the complete intended ancestry and the checker runs against the exact integrated candidate.

### Prefix collision map

- Prefix 030: two files coexist in PR #177, PR #180, OFG-02 and PR #189.
- Prefix 047: buyer capability (PR #174/#175), subscription billing (PR #180), and OFG-02 financial snapshots (OFG-02/PR #189) are distinct migrations.
- Prefix 048: product images (PR #175) and OFG-02 financial evidence are distinct migrations.
- Prefix 049: buyer receipt upload (PR #175) and OFG-02 consumer provenance are distinct migrations.

The PR #175 current branch inventory also includes 050 buyer receipt finance review and 051 app scan-transition EXECUTE revocation. These must be included in any eventual combined manifest.

### Safe resolution procedure

1. Freeze the exact intended predecessor graph and record each branch head/base SHA.
2. Determine the canonical order of all intended migrations from that graph; do not select numbers based only on the highest visible prefix.
3. Check every migration name against the actual migration ledger in a fresh disposable PostgreSQL database and, where applicable, the authoritative applied ledger of any shared non-production environment.
4. Resolve duplicate prefixes without renaming any migration that may already have been applied. If an identity has been applied, use a reviewed forward-only corrective migration.
5. Add the generated full-directory checker to the actual integration candidate and make it fail on duplicate prefixes and uncovered files.
6. Run full migration-up, a repeat status/idempotency check, PostgreSQL role/RLS tests and exact-head CI on that same candidate SHA.

No migration, DDL, database ledger, role/grant, production setting, payment or deployment was changed by this inventory. All financial and migration execution gates remain closed.


**Ownership clarification:** The two prefix-030 files are already present in PR #189's exact base branch at SHA `800764693450ff7743c718b7a609af6d77f52a77`, with the same 47-file migration inventory. PR #189 does not introduce this duplicate; it inherits it. The remediation therefore belongs to the shared migration-bearing base/integration line, not to the pilot-entitlement feature change alone. Keep PR #189's feature work separate from any migration renumbering.


## Branch ancestry verification — 2026-12-11 (follow-up)

The PR metadata and commit-compare endpoints were checked again. These are exact commit-graph facts, not assumptions based on PR titles or migration filenames:

| Relationship checked | Result | Meaning |
|---|---|---|
| PR #174 head `4b42cd6` vs PR #175 base `0c61a57` | PR #175 base is 44 commits behind PR #174 head | PR #175 is based on an older point; its base does not include the latest PR #174 head. |
| PR #175 head `67f89ca` vs PR #183 base `07dac10` | PR #183 base is 4 commits behind PR #175 head | PR #183 is also based on an older point of the media branch. |
| PR #177 head `c7f6ab0` vs PR #180 base `2030826` | PR #180 base is 10 commits behind PR #177 head | PR #180 does not include the latest PR #177 head. |
| PR #174 head `4b42cd6` vs PR #177 base `4bdc889` | Diverged; merge base `cbbdb70`; 208 commits ahead and 174 behind | Buyer-checkout and hybrid-revenue lines are not a simple linear predecessor chain. |

These results confirm that the PRs cannot be integrated by treating their current base/head labels as a single clean sequence. The branch graph must be frozen and reconciled before choosing a canonical migration set. In particular, a filename inventory from one head must not be treated as the inventory of a future merge candidate.

The private-demo/pilot feature line is different: PR #189 head `883df35` is exactly 7 commits ahead of PR #187 head `3a15d3a`, with PR #187 head as its merge base. Thus PR #189 includes the current PR #187 ancestry. CI run 5723 on PR #189's exact head completed successfully across all 9 jobs, including PostgreSQL RLS, Keycloak/BFF/PostgreSQL interoperability, dependency audit, and platform verification. PR #187's exact current head has a separate run still queued; do not report that run as completed. The successful PR #189 run validates the combined feature head, but does not resolve the unrelated migration-lineage collisions described above.

No branch was retargeted, rebased, merged, or force-updated during this verification. No migration or database was changed.
