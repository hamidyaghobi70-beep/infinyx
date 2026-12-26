# RINOVYX V1 Finance Operations: Exceptions and Recovery

**Status:** operational procedure for synthetic/private-staging rehearsal only. It does not authorize real-money transfers, production activation, migration, deployment or release.

**Scope:** the buyer's 7% deposit paid to RINOVYX and any governed full-deposit refund. The seller's remaining 93% is paid directly by the buyer to the seller and is outside RINOVYX custody, books and refund workflow.

## 1. Non-negotiable controls

- A buyer declaration, transfer reference or uploaded receipt is a claim/evidence item, not proof that funds arrived.
- Only an authorized finance reviewer may inspect recipient-side account records independently and record an audited approve/reject decision. The committed `deposit_verified` event recognizes the full 7% as RINOVYX revenue immediately.
- No payment gateway, PSP, bank API/feed, webhook verification, automatic payout, automatic refund or seller-balance settlement is part of V1.
- Only a full refund of the verified 7% platform deposit is supported. Partial refunds remain blocked.
- Preserve immutable ledger and journal history. Corrections are new, linked events; never edit or delete posted financial history.
- Do not use the seller's 93% receiving details as the platform's 7% deposit destination or refund beneficiary.
- Do not enter real card/IBAN values, bank credentials, raw evidence, access tokens or secrets in issue comments, logs, screenshots or this runbook.

## 2. Deposit declaration review

1. Open the authenticated platform-finance review queue and verify the order reference, tenant, immutable deposit snapshot, expected amount and currency.
2. Independently inspect the RINOVYX recipient-side account record using the separately approved banking channel. Do not rely solely on buyer-provided screenshots or the declaration's transfer reference.
3. Match the received amount, currency, recipient account and transfer reference against the order snapshot and available recipient-side record.
4. If every required field matches and the actual funds are visible as received, approve through the authorized finance workflow. Confirm that the transaction commits and the immutable `deposit_verified` event is recorded.
5. If any field is absent, delayed, ambiguous or mismatched, reject or leave unresolved according to the actual workflow state. Record a concise, non-sensitive reason. Never manufacture a bank transaction ID, settlement timestamp or verification result.
6. Verify that the platform notification appears only after the verified event commits. A buyer declaration or receipt upload must not create a confirmed-purchase notification.

### Duplicate transfer references

- Search the recipient-side records and existing declarations before taking action.
- A repeated reference is not proof of a second transfer. Do not approve two orders or create a second verification event from the same bank movement.
- If the same order/request is retried, use the original idempotency key and identical payload. Do not create a new key merely to bypass a conflict.
- Escalate ambiguous reuse or a reference collision for manual reconciliation; retain both order references and the non-sensitive bank record locator in the restricted finance case, not in public notes.

### Amount, currency, beneficiary or reference mismatch

- Do not approve. Do not adjust the immutable order amount or currency to force a match.
- Preserve the original declaration and evidence. Record the mismatch category and a masked/non-sensitive reference.
- Resolve through an authorized finance review and, where required, a separately approved customer-contact process. No automatic partial allocation or refund is permitted.

## 3. Refund decision and manual execution

Use the canonical workflow and API contract in `docs/finance/RINOVYX-V1-MANUAL-REFUND-API-CONTRACT.md` and governance rules in `docs/finance/RINOVYX-V1-MANUAL-REFUND-GOVERNANCE-DESIGN-001.md`.

1. Confirm that a trusted `deposit_verified` event exists and that the governed order/case path has created the eligible pending full-deposit refund.
2. Confirm the exact full deposit amount and currency from immutable records. Do not include the seller-direct 93%.
3. Confirm the buyer's refund destination through a verified customer channel and record only the allowed masked/bank-provided account reference and non-sensitive confirmation reference.
4. A separately authorized human operator performs the bank transfer outside RINOVYX. Before recording completion, inspect the sending/recipient-side bank record and match beneficiary, amount, currency, transaction ID, settled timestamp and transfer reference.
5. Upload the evidence only through the private, permission/MFA-gated refund endpoint. The application must verify the private object readback and SHA-256 and then atomically append the evidence review, `refund_completed` event, linked journal reversal and audit record.
6. Confirm the committed result in the restricted finance workspace. A successful file upload alone is not a completed refund.

### Rejection

- If the refund request is not legally/policy eligible, or the beneficiary cannot be independently confirmed, do not transfer money or submit completion evidence.
- Use the governed rejection/exception path that exists in the current finance workflow and record a reason. Do not invent a new API or directly edit ledger rows.
- If the current workflow does not expose a safe rejection transition for the observed state, stop and escalate to the platform finance owner; do not simulate rejection by deleting the request.

### Uncertain transfer or database commit

- If the bank transfer outcome is uncertain, do not initiate another transfer. Reconcile the original transfer reference against the bank's recipient-side record first.
- If the database response is lost after evidence upload/completion, do not delete the object and do not submit a new transfer. Retry only with the same idempotency key and identical payload, then read the refund case and evidence metadata to determine whether the original transaction committed.
- If storage upload/HEAD/readback is uncertain, preserve the deterministic evidence object until the database reference is reconciled. The cleanup worker must recheck references under the evidence-ID lock before deletion.
- If the idempotency key is reused with different content and the API returns conflict, stop. Do not rotate the key to force a second completion.

## 4. Operational recovery and audit

- Every review, authorization denial, beneficiary confirmation, evidence view, completion and recovery action must remain attributable to an authenticated staff actor and its audit/correlation reference.
- Restrict raw evidence viewing to the finance role and fresh MFA; use the evidence read endpoint, which verifies byte count and SHA-256 before recording a successful-view audit event.
- Do not copy private object keys or signed URLs into tickets or browser notes. Failed cleanup remains in the durable cleanup queue for operator follow-up; never delete an object while a committed evidence row references it.
- Reconcile the financial ledger, linked journal and refund evidence by tenant/order/refund reference. Never "fix" a discrepancy by editing posted ledger or journal rows.
- For a discrepancy, freeze further action on that case, preserve request/idempotency references and audit IDs, capture non-sensitive diagnostics, and escalate to the authorized finance and security owners.

## 5. Backup, restore and rollback

Follow `docs/operations/RINOVYX-DATABASE-ROLLBACK-RECOVERY-POLICY.md`.

- Persistent staging is forward-migration-only. Do not run destructive `down` migrations against a database containing retained business or financial data.
- Before any persistent staging rehearsal, take a consistent encrypted backup using the environment's approved backup service and verify its integrity.
- Restore into a separate isolated database, never over the source. Verify migration version, tenant/order counts, deposit ledger and journal counts, refund event/evidence references, notification records and audit continuity against the pre-backup inventory.
- Reconcile private object storage separately: enumerate expected evidence references, verify object size and SHA-256, identify unreferenced objects, and verify cleanup queue state. Do not infer database restore success from object-store availability.
- Test recovery using synthetic records only. Record the backup identifier, restore target, migration version, row-count reconciliation and unresolved differences.
- If a migration partially fails, stop application writes in the affected private test environment, preserve logs and database state, and follow the reviewed forward-recovery plan. Do not run a guessed rollback or manually rewrite immutable financial history.
- A backup/restore rehearsal is not complete until both relational records and referenced private evidence are reconciled.

## 6. Rehearsal record template

For each synthetic scenario, record:

- scenario ID and synthetic tenant/order reference;
- expected and observed state transition;
- idempotency/correlation reference (never the raw bearer token);
- masked transfer/evidence reference;
- audit event IDs;
- ledger and journal event IDs;
- private object SHA-256 and size, where applicable;
- whether a retry returned the original result or a conflict;
- recovery action and final reconciled state;
- operator and independent reviewer sign-off.

## 7. Explicit non-authorization

This runbook does not approve any real bank transfer, refund, production data change, secret provisioning, object-storage activation, deployment, merge or release. External bank/account verification, legal/accounting approval, independent security review and private-staging rehearsal remain separate gates.
