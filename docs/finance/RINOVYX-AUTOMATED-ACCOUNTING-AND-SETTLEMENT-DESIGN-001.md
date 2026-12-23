# RINOVYX Automated Accounting & Deposit Settlement Design

**Status:** Engineering design / implementation gate — not a live-money authorization  
**Date:** 2026-12-20  
**Target:** `integration/rinovyx-v1-staged-assembly-20261220`  
**Related:** Founder-approved current model; Issue #338; migrations 108 and 116–120.

## Implementation status — 2026-12-21

The integration branch contains the accounting foundation, approved two-hour timeout settlement path, and the first buyer-authorized V1 card-to-card deposit declaration path:

- Migrations 121–127 provide tenant/currency-scoped double-entry journals, idempotent 7% commission recognition, settlement holds, a durable commission-settlement outbox, full-deposit reversal, null-safe timeout guards, notification-writer least privilege, and tenant-scoped settlement context.
- Migration 128 adds `rinovyx_submit_buyer_deposit_payment_declaration`. It validates the existing order-bound buyer bearer credential, derives tenant and exact 7% amount from the immutable order snapshot, stores an immutable declaration and appends `payment_reported` in one database transaction. It never writes `deposit_verified`; the buyer's transfer reference is an assertion, not bank evidence.
- The public endpoint `POST /api/public/storefront/orders/deposit-payment-declaration` accepts only the bearer token, idempotency key and transfer reference. It does not accept an order ID, amount or destination account reference from the browser. The destination alias is server-configured through `RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF`.
- The migration 128 API, migration-source and live PostgreSQL tests are included in candidate `ecf0eedd0d5f06d02a770c40fb394376652ec8d7`. On that exact candidate, Push CI, Core Engine v1 and Browser E2E all completed successfully. This is code/test evidence only; it does not prove a bank or staging connection.
- The buyer-facing display of the approved RINOVYX card/IBAN and account-holder details is not yet configured. The internal destination alias is not itself a bank account number.
- Finance review/MFA, trusted bank observation or controlled manual bank attestation, the narrowly authorized `deposit_verified` writer, duplicate bank-transaction detection, refund dispatch/reconciliation and unknown-outcome recovery are still missing. The legacy `/finance/payment-submissions` route is not evidence that the new deposit ledger is verified.
- The separate Core recovery worker remains opt-in through `RINOVYX_FINANCIAL_WORKER_DATABASE_URL` and requires a distinct login restricted to `rinovyx_financial_worker`. The ordinary app role cannot execute cross-tenant recovery.

**Not accepted for live money:** no actual bank observation/attestation has been connected, no real payment has been processed, and no private staging acceptance or independent security/accounting review has been completed. Keep collection, refunds, public checkout activation, production migrations, merge and deployment disabled until the complete lifecycle and exact-head acceptance gates pass.

## 1. Product contract

Routine accounting and settlement are automatic. People do not calculate commissions, post routine journal entries, release deposits, reconcile ordinary payments, or retry failed background work manually. Human intervention is reserved for genuine exceptions: disputes, fraud signals, legal review, provider/bank ambiguity, and operational incidents.

The V1 commercial flow is:

- Buyer pays a 7% deposit to the designated RINOVYX collection account.
- The remaining 93% is paid directly by the buyer to the seller at handoff. RINOVYX does not receive, hold, or settle that remainder.
- The deposit remains a refundable buyer liability until the successful-completion condition is met.
- The deposit is then applied to settle the seller's 7% commission. RINOVYX must not charge a second 7% commission for the same order.
- A valid seller delivery notice starts a server-timestamped two-hour buyer response window.
- A timely buyer objection blocks ordinary settlement and opens the case workflow.
- If neither confirmation nor objection is recorded by the deadline, the system closes the ordinary response window and automatically applies the deposit to the seller's 7% commission.
- Statutory withdrawal, return, warranty, chargeback, and consumer-protection rights remain available. Silence is not proof of actual receipt and does not waive those rights.

## 2. Current implementation facts and blockers

Migration 108 provides the append-only, order-scoped financial event history and immutable deposit snapshots. Migration 121 adds the separate balanced double-entry journal; Migration 122 adds the restricted full-refund reversal path; Migration 124 updates the two independent recognition guards for the approved timeout rule. Migration 128 adds buyer-bound V1 card-to-card payment declaration only; it creates `payment_reported` and cannot verify bank settlement.

Migration 116's deadline routine still closes the ordinary response window operationally by moving the workflow to `auto_confirmed`. Migration 124 permits financial recognition only when that persisted state and its deadline are valid. The worker polls the deadline/recovery routines; successful database transitions and financial postings remain atomic.

Therefore:
- Do not treat `auto_confirmed` as a buyer statement, proof of actual receipt, or bank observation.
- Do not enable live-money settlement until the positive PostgreSQL timeout fixture, pre-deadline rejection, timely objection, race serialization, duplicate retry, full-refund reversal, provider reconciliation and independent reviews pass.
- Do not merge the child payment-attestation PR as-is: its explicit-attestation gate conflicts with the approved two-hour no-objection settlement rule. A buyer's direct-payment assertion is not bank verification and is not required for RINOVYX to settle its own deposit/commission obligation.

## 3. Accounting model: immutable, balanced journal

Keep the existing operational deposit events as business evidence. Add a separate, append-only accounting journal; do not overload operational events as debit/credit entries.

### 3.1 Minimum journal records

- **Account catalog:** versioned account codes and account type (asset, liability, equity, revenue, contra-revenue, expense); no user-defined posting to protected control accounts.
- **Journal batch:** immutable batch ID, tenant, order, currency, source event, posting type, policy version, idempotency key, effective timestamp, created timestamp, and correlation ID.
- **Journal lines:** immutable account, currency, debit minor units, credit minor units, and order/source references. Exactly one side is non-zero per line.
- **Unique posting source:** one journal batch per source event + posting type; unique idempotency key. A retry returns the prior posting result and never creates another batch.
- **Provider observations/reconciliation:** immutable external transaction ID, amount, currency, destination account reference, provider status, settlement timestamp, source payload digest, and reconciliation outcome. Never trust a buyer-submitted payment declaration as bank verification.
- **Outbox/job records:** durable work state, attempt count, next retry time, last safe error code, and completion reference. External calls must use stable provider idempotency keys.

Every posted batch must balance per currency: total debits = total credits. Amounts are integer minor units. No floating-point money arithmetic, silent FX conversion, mutation/deletion, or cross-currency balancing.

### 3.2 Required posting patterns

The final chart of accounts and tax treatment require accounting/legal review. The following are the control-accounting shape, not a declaration of final statutory account names:

| Business event | Debit | Credit |
|---|---|---|
| Verified deposit received | Bank / PSP clearing asset | Buyer deposit liability |
| Successful explicit confirmation or eligible two-hour timeout | Buyer deposit liability | Seller commission revenue |
| Refund before commission recognition | Buyer deposit liability | Bank / PSP refund-clearing asset |
| Valid post-recognition refund/reversal | Commission reversal (contra-revenue) | Buyer refund payable / bank clearing, according to provider execution |
| Refund paid by provider | Buyer refund payable | Bank / PSP clearing asset |

The 93% paid directly to the seller is outside RINOVYX's custody and must not be recorded as RINOVYX cash received or as a RINOVYX payout. A buyer's optional declaration about that direct payment is evidence of the buyer's statement only.

## 4. Automatic settlement command

The deadline worker must call one database-owned settlement command, not update workflow state alone.

Within one transaction, the command must:

1. Lock the order row first; use the same lock order as buyer responses and case creation.
2. Lock and verify the delivery workflow and immutable deposit snapshot.
3. Re-check the authoritative server deadline and current state.
4. Require a verified deposit for the exact snapshot amount and currency, accepted seller terms/policy version, valid seller delivery notice, and an eligible order.
5. Reject settlement if a timely objection, cancellation, seller rejection, open qualifying case, pending refund, chargeback/hold, or other policy-defined blocker exists.
6. Confirm no prior settlement journal batch or `platform_share_recognized` event exists.
7. Append the timeout event and platform-share recognition evidence, and post one balanced journal batch from the immutable snapshot.
8. Mark the workflow settled/closed using a distinct financial state; do not mislabel it as buyer-confirmed.
9. Write an outbox notification/audit record in the same transaction.
10. Commit all effects atomically. If any step fails, none of the settlement effects may commit.

A buyer response that acquires the order lock before the deadline worker and is timestamped before the deadline must win and create the objection hold. If the worker acquires the lock after the deadline, a response received after the deadline is a late objection and must enter the post-settlement/exception policy; it must not rewrite history or erase the already-posted journal.

Multiple worker replicas use bounded batches and `FOR UPDATE SKIP LOCKED`. Retries must be safe after process crash, database disconnect, transaction timeout, and lost response.

## 5. Refund and commission-reversal lifecycle

A lawful post-settlement remedy cannot be implemented by deleting or editing the original recognition entry.

Add compensating, append-only evidence:
- a separately authorized dispute/case resolution;
- a refund/reversal obligation linked to the original order, settlement batch, and amount;
- a balanced commission-reversal journal batch, limited to the recognized amount and never duplicated;
- a provider refund request with stable idempotency key;
- an immutable provider success/failure/unknown observation;
- reconciliation and retry handling for unknown outcomes;
- a final refund-completed event only after trusted provider/bank confirmation.

The system must distinguish **refund requested**, **refund pending**, **refund failed**, **refund outcome unknown**, and **refund completed**. An unknown provider result must not trigger a second payment request with a new key. Reconciliation must resolve it first.

Late objections and statutory claims must be accepted into a case workflow even after timeout settlement. A late claim may place a policy-defined hold on further related activity, but it must not silently reverse the original posting. The authorized resolution determines whether a compensating reversal/refund is due.

Partial delivery, partial return, partial refund, chargeback allocation, and any non-full reversal need explicit versioned rules before activation. Do not invent pro-rata calculations.

## 6. Automation, observability, and recovery

- Durable jobs/outbox: no in-memory-only financial work.
- Retry classification: transient errors retry with bounded exponential backoff; permanent validation/policy failures go to an exception queue; unknown provider outcomes reconcile before retry.
- Idempotency: unique business source + operation + provider key; replay returns the prior result.
- Reconciliation: compare internal verified deposits/refunds against trusted bank/PSP statements and flag amount, currency, reference, duplicate, timing, and missing-record mismatches.
- Monitoring: overdue eligible settlements, oldest pending refund, provider unknown outcomes, unbalanced journal attempts, retry exhaustion, reconciliation exceptions, and outbox lag.
- Audit: actor/system identity, policy version, source event, immutable snapshot, timestamps, decision reason, and correlation ID.
- Security: tenant isolation, least-privilege SECURITY DEFINER functions, fixed search_path, RLS/FORCE RLS where applicable, no direct app writes to journal tables, and no secret/PII in logs.
- Recovery: restart-safe workers, replay-safe commands, backup/restore drills, and a reconciliation job that detects missing or duplicate effects without mutating historical entries.

## 7. Required forward-only migration and test gates

Implement the schema and state-machine changes in forward-only migrations. Preserve migrations 108 and 115–120 as historical evidence; do not rewrite them. Reconcile or supersede migration 121 from the child PR before choosing the next migration number.

Required automated evidence:
- migration from the historical baseline and a second idempotent migration check;
- balanced journal invariant, per-currency;
- tenant isolation and denied direct application writes;
- immutable journal/event rows and policy snapshots;
- verified deposit exact amount/currency/account matching;
- one-time settlement and commission recognition;
- worker retry/restart/lost-response idempotency;
- buyer objection vs deadline worker in both lock interleavings on live PostgreSQL;
- open case, pending refund, cancellation, rejection, and invalid delivery notice block settlement;
- pre-settlement full refund;
- post-settlement commission reversal and refund, including provider failure and unknown outcome;
- duplicate provider webhook/statement reconciliation;
- late objection after settlement preserves the original journal and enters the approved remedy path;
- API/Core/browser end-to-end coverage;
- independent security review and accounting/legal acceptance before live-money activation.

## 8. Release gates

This design does not authorize live payments, production migrations, merge, or deployment. Keep the integration PR Draft. Keep checkout and money movement disabled until the complete lifecycle is implemented, staging provider/bank connections are verified, all tests pass on the exact candidate SHA, and the required accounting/legal and independent security reviews are recorded.



## 9. Implementation status — 2026-12-20

The integration branch now contains the first executable accounting foundation in forward-only migration 121:

- Tenant- and currency-scoped chart-of-account records, immutable journal batches and lines, a deferred per-batch debit/credit balance constraint, forced RLS, and no direct journal writes from the application role.
- A trusted `deposit_verified` ledger event posts **Dr bank/payment clearing / Cr buyer deposit liability** in the same database transaction.
- A delivery workflow transition to `buyer_confirmed` or to `auto_confirmed` after the persisted two-hour deadline attempts commission settlement in the same transaction. The settlement command re-locks the order and workflow, validates the immutable deposit snapshot and exact verified amount, requires seller acceptance and a delivered event, requires buyer-receipt evidence for the explicit-confirmation path, and blocks on any refund event, open buyer case, or active financial hold.
- Eligible settlement posts **Dr buyer deposit liability / Cr seller commission revenue** for the snapshotted 7% deposit, once per order. The 93% direct buyer-to-seller remainder is never posted to RINOVYX custody accounts.
- Full-deposit refund initiation posts either a liability reclassification before settlement or a commission-reversal obligation after settlement; provider-confirmed refund completion clears the refund payable against bank/payment clearing. Partial refunds are rejected until a separately approved partial-return policy exists.
- A durable accounting outbox records the settlement result. The existing deadline worker now runs a bounded settlement-recovery scan every cycle, in addition to processing expired two-hour windows.

### Remaining blockers — do not activate live money

This is an executable accounting foundation, not a completed or externally verified payment service:

1. Migration 108 intentionally has no buyer-facing trusted path for inserting `deposit_verified`; a real bank/PSP statement or webhook adapter with signature/identity verification and reconciliation must be implemented before deposit accounting can receive live events.
2. The outbox is durable but does not yet have a provider/notification dispatcher. The application role cannot mark financial outbox work complete.
3. Financial-hold creation/release governance and chargeback ingestion are not yet connected. Open buyer cases currently block settlement; statutory and late-claim resolution still requires the approved case-resolution and funded reversal workflow.
4. The full refund journal path is present, but trusted provider refund initiation, unknown-outcome reconciliation, duplicate webhook handling, and bank-confirmed completion are not yet connected end to end.
5. The migration and new PostgreSQL/worker tests must pass on the exact candidate SHA; accounting/legal acceptance and independent security review remain mandatory.

The child Draft PR #345 also contains a different migration numbered 121 and implements the superseded explicit-attestation-only policy. It must not be merged or cherry-picked. This integration branch's migration 121 is the accounting implementation described above; reconcile the child PR by porting only any independently valid, non-conflicting pieces after review.

No real payment was sent, no production migration was run, and no merge or deployment was performed. Checkout and all live-money flows remain disabled.


### Accounting implementation hardening

- A post-settlement commission reversal stores an immutable `reversal_of_batch_id` link to the original commission-settlement batch; the database verifies tenant, order and currency alignment before it accepts the reversal.
- The global recovery scan is not exposed to `infinyx_app`. Migration 121 provisions a separate `NOLOGIN`, non-superuser, non-BYPASSRLS `rinovyx_financial_worker` role for a separately credentialed worker. The ordinary delivery worker does not receive cross-tenant finance authority.
- Normal settlement remains atomic in the database trigger during explicit buyer confirmation or the two-hour deadline worker's `auto_confirmed` transition. If the trigger transaction fails, the workflow transition itself rolls back and the deadline worker can retry the expired transition.


- A `reconciliation_exception` deposit-ledger event now opens a tenant-scoped settlement hold and appends an immutable `opened` audit event. Release requires a bounded reason, is exposed only to the separate finance-worker role, appends an immutable `released` event, locks the order first, and immediately retries settlement if the remaining gates are clear.
- The hold lifecycle is not yet connected to a live bank/PSP reconciliation adapter or chargeback source; those sources must be verified before they can open or release real-money holds.

### Subsequent migration hardening — 122, 124 and 125

- Migration 122 permits only a full-deposit post-settlement refund and links the commission reversal to the original settlement batch; partial post-settlement refunds remain blocked.
- Migration 124 updates both independent financial-release gates to accept either a persisted buyer-confirmed workflow or an operational `auto_confirmed` workflow whose stored two-hour deadline is at or before the recognition event timestamp. It also inserts the idempotent `platform_share_recognized` ledger event before posting the commission journal batch.
- Migration 125 closes a PostgreSQL three-valued-logic gap in the delivery financial-release trigger. A missing workflow row produces NULL state/deadline values; the prior negated boolean expression could evaluate to NULL and skip the exception. The replacement uses explicit `IS DISTINCT FROM` and NULL checks so a storefront release fails closed unless the persisted workflow is buyer-confirmed or is auto-confirmed with an elapsed deadline.
- The exact-head CI run for commit `e1c04013cb620610f858aefb7c53ac02a79192b4` completed 26 RINOVYX/Core checks successfully, including historical migration upgrade (36 → 120), PostgreSQL RLS, dependency audit, Keycloak, cross-platform verification and RTL browser E2E. The separate Workers Build check is outside RINOVYX scope and is not a release gate.
- Migration 125 and its regression assertion are newer than that successful CI run. The historical-upgrade expected count has been advanced to 121; CI must rerun on the new exact head.
- Migration 126 grants the isolated notification writer SELECT only on the two conflict-key columns required by its idempotent INSERT path; table-level SELECT remains revoked from PUBLIC and `infinyx_app`.
- Migration 127 scopes the trusted settlement function's transaction-local `app.tenant_id` to the validated order tenant around ledger/journal/outbox writes and restores the caller's prior context on normal and null-batch returns.
- Exact-head PostgreSQL RLS Integration on commit `26fc62ac18924e6a1e6cea2ad9f54dc3ec27af9a` passed: 15 test files, 112 tests, including the three live PostgreSQL two-hour settlement cases (elapsed deadline, timely objection, active financial hold), notification integration, ledger guards, and delivery-worker/buyer-objection concurrency cases.
- Important remaining boundary: the delivery-worker/buyer-objection race suite alone verifies workflow/order-lock behavior, not financial journal/outbox exactly-once behavior under the same interleaving. A dedicated two-case financial race test has now been added to `test/security/rinovyx-two-hour-financial-settlement.integration.test.ts`: worker-first holds the settlement transaction while buyer response blocks, then asserts one recognized event, one balanced journal batch, one outbox item and a preserved late-objection case; buyer-first asserts the objection wins and creates no settlement artifacts. The dedicated two-case financial race coverage passed on exact commit `360262396dbb09a9fcd2a7a2b6966d72e309e6a3`: PostgreSQL RLS Integration ran 15 files / 114 tests successfully, including both worker-first and buyer-first interleavings. Worker-first assertions verified exactly one recognition event, one balanced journal batch, one outbox item and a preserved late-objection complaint; buyer-first assertions verified zero settlement artifacts.
- The same exact-head CI run has dependency audit, PostgreSQL RLS, macOS and Ubuntu 24 verification green. Ubuntu 22, Windows, Keycloak/BFF interoperability and historical migration upgrade were still running when this note was updated. Exact-head full CI completion is still required.
- No real payment was sent, no production migration was run, and no merge or deployment was performed. Checkout and all live-money flows remain disabled.


## 10. V1 controlled manual bank-attestation path — implementation contract

The current finance API is not the verifier for the new deposit ledger. Its `/finance/payment-submissions` endpoints call the legacy `platform_verify_payment` function and must not be reused or presented as verification of migration-128 buyer declarations. The current ledger already requires a declaration-bound `deposit_verified` event with a bank transaction ID, settlement timestamp, destination alias and matching transfer reference; migration 121 atomically posts the deposit-received journal and migration 123 creates the internal notification from that event. What is missing is a trusted, least-privilege writer and the controlled review workflow.

For V1, where there is no payment gateway or bank API integration, implement a two-person manual bank-attestation workflow. This is a controlled human attestation against the receiving account's bank statement/transaction history, not automated bank observation. A buyer-uploaded receipt, screenshot, self-reported reference or typed transaction ID alone is never sufficient.

### Required workflow

1. The buyer's immutable declaration remains the queue item. Finance staff can read a minimized queue: declaration ID, order reference, declared amount, currency, destination alias, transfer reference and submitted timestamp. Do not expose buyer credentials or unrelated tenant data.
2. An authorized finance verifier opens the corresponding receiving-account bank statement/transaction record in the bank's own authenticated channel, checks the settled/posted status, exact amount and currency, receiving account alias, bank transaction identifier, timestamp and normalized transfer reference, then records an attestation draft. The application stores only a private evidence-object reference and SHA-256 digest plus the structured observation; raw evidence must live in private, access-controlled storage with retention controls, never a public URL.
3. A different authorized finance approver independently reviews the evidence and observation. The maker and checker must be distinct active staff identities; both actions require fresh, verified MFA step-up. A single operator cannot approve their own attestation.
4. Approval invokes one narrowly scoped SECURITY DEFINER command. It derives tenant, order, declaration and immutable amount from the declaration; locks the order/declaration; rechecks the bank transaction's global uniqueness, exact snapshot amount/currency, destination alias, normalized transfer reference, settled timestamp, maker/checker identities and evidence digest; then appends exactly one `deposit_verified` ledger event. The existing accounting and notification triggers must execute in the same transaction. No API caller may directly insert ledger rows or choose tenant/order/amount.
5. Any mismatch, duplicate transaction, pending/reversed bank entry, stale evidence, missing MFA, same-person approval, open exception or uncertain result fails closed and creates a review exception/hold. Never resolve an unknown outcome by creating a second verification event.

### Migration 129 and acceptance tests

Implement this as a forward-only migration after 128. Add immutable attestation records and append-only review decisions, with unique bank transaction identifiers and unique declaration verification. Store the evidence digest and private object reference, not bank credentials or raw statement contents. Enforce least privilege and deny direct application writes. Extend the platform finance permission model with separate read, attest and approve permissions; both mutating actions require fresh MFA and append-only audit records. Keep the existing legacy payment-submission endpoints explicitly separate.

Required tests: verifier cannot self-approve; inactive or underprivileged staff are denied; stale/missing MFA is denied before mutation; buyer receipt alone cannot verify; exact amount/currency/account/reference mismatch is rejected; pending/reversed bank transactions are rejected; duplicate bank transaction IDs across declarations are rejected; cross-tenant selectors are impossible; replay returns the original result; concurrent approvals create one event, one journal batch and one notification; transaction rollback leaves none of those effects; private evidence references cannot be fetched publicly; and the full historical migration-upgrade suite passes.

This is an implementation specification, not a claim that manual verification is already available. Until migration 129, its API/UI, real MFA provider acceptance, private evidence storage, PostgreSQL concurrency tests and independent review are complete, the V1 deposit must remain unverified and live-money collection/settlement disabled.


## 9. Post-settlement complaint, seller liability and financial classification

The approved two-hour no-response rule is the ordinary settlement trigger, not a waiver of post-sale rights. Before explicit buyer satisfaction or no-response expiry, the 7% deposit is a refundable customer-fund liability. After either valid trigger, the same 7% is recognized as RINOVYX commission revenue. The seller-direct 93% never enters RINOVYX custody, revenue or refund liabilities.

A timely objection before settlement holds the deposit and commission recognition. A genuine complaint, warranty claim or legally valid return after settlement remains a separate post-sale remedy. The seller remains responsible for product quality, conformity, delivery and any remedy owed on the 93% received directly. Any legally required reversal of RINOVYX's 7% must use the linked immutable deposit/commission reversal path. A complaint is not a refund; a refund request is not a transfer; a transfer is not complete until independently reconciled. Partial refunds remain blocked until a separately approved policy exists.

## Founder override — immediate 7% platform revenue (2026-12-23)

This section supersedes earlier timeout-based revenue-recognition steps and accounting descriptions in this design:

- When the authorized manual V1 review confirms actual receipt of the buyer's 7% deposit and commits `deposit_verified`, RINOVYX immediately recognizes the entire 7% as platform commission revenue.
- The balanced entries are: (1) on verified receipt, debit bank/payment clearing and credit deposit clearing/liability; (2) immediately thereafter, debit deposit clearing/liability and credit RINOVYX commission revenue. Both are committed atomically with immutable event and outbox evidence.
- The 72-hour delivery commitment and two-hour buyer response/objection window are operational order/case workflows only. They do not defer revenue recognition or create a second seller commission.
- A valid full-deposit refund is a separately governed, audited reversal linked to the original commission journal. The existing full-deposit reversal path is reused; partial refunds remain blocked.
- The seller-direct 93% and all seller expenses, shipping, packaging and commercial arrangements remain outside RINOVYX custody and accounting. Shipping is agreed only between buyer and seller; RINOVYX does not set, collect or settle it.
- Migration 156 in PR #365 implements the forward-only immediate-recognition path. Exact-head PostgreSQL/RLS and accounting integration tests are required before acceptance. Historical journal batches are never rewritten.

This document does not authorize live transfers, production migrations, merge, deployment or live-money activation.
