# RINOVYX V1 manual refund API contract

Status: implementation foundation on a Draft PR; not activated for live money.

## Preconditions

- The order must have a trusted, verified 7% platform deposit and an existing pending full-deposit `refund_initiated` ledger event.
- Seller-direct 93% is outside RINOVYX custody and is not part of this workflow.
- The refund operator must have the dedicated `platform_finance_refund_operator` role and `platform.finance.refund.complete` permission.
- Both privileged endpoints require fresh platform-finance MFA.
- The buyer's refund destination must be confirmed from a verified customer channel before the transfer is performed.
- The operator must independently inspect recipient-side bank records before submitting completion evidence.

## 1. Record the buyer-confirmed refund destination

`POST /api/platform/finance/refunds/{orderId}/beneficiary`

JSON body:

- `tenantId`: tenant identifier.
- `refundReference`: exact pending refund reference.
- `beneficiaryAccountRef`: masked or bank-provided reference only, formatted `masked:...` or `bankref:...`. Raw card, account or IBAN numbers are rejected.
- `confirmationMethod`: `authenticated_portal`, `verified_support_call` or `verified_email`.
- `buyerConfirmationRef`: non-sensitive reference to the verified customer interaction.
- `confirmationReason`: concise operator note explaining how the customer and destination were verified.
- `idempotencyKey`: high-entropy value, at least 32 characters.

The method value is an operator assertion about the channel used; it does not mean a buyer portal, phone-verification integration or email verification service is automatically implemented. The source reference and operator note must point to a real, independently verified interaction.

The database binds one immutable beneficiary confirmation to the tenant, order and refund reference. A later attempt to change the destination requires a separately governed exception process; this endpoint does not overwrite a prior confirmation.

## 2. Record manual transfer completion

`POST /api/platform/finance/refunds/{orderId}/complete`

Send the bank evidence file as the raw request body with one supported content type: PDF, JPEG, PNG or WebP; maximum 5 MiB. Required headers:

- `x-rinovyx-tenant-id`
- `x-rinovyx-refund-reference`
- `x-rinovyx-bank-transaction-id`
- `x-rinovyx-bank-settled-at`: UTC ISO-8601 timestamp.
- `x-rinovyx-beneficiary-account-ref`: the exact same masked/bank-provided reference confirmed in step 1.
- `x-rinovyx-transfer-reference`
- `x-rinovyx-review-reason`: operator note recording the independent bank-side comparison.
- `x-rinovyx-refund-amount-minor-units`
- `x-rinovyx-currency-code`
- `idempotency-key`: high-entropy value, at least 32 characters.

The API validates and uploads the file to the configured private object store, verifies the stored object's size and media type, and computes SHA-256. The database function then checks the pending refund, full deposit amount, currency, beneficiary confirmation and evidence metadata before atomically inserting the immutable evidence review, `refund_completed` ledger event, existing accounting journal effects and security audit event.

The evidence object key is content-addressed under the deterministic evidence-review ID. Concurrent retries are serialized in the database using the order-row lock followed by a tenant-scoped idempotency lock and then the evidence-ID lock. Repeating the same request with the same idempotency key and same payload returns the existing completion; reusing the key for different data is rejected with HTTP 409.

## Operator workspace read APIs

- `GET /api/platform/finance/refunds?limit=100` returns at most 100 pending full-deposit refund cases, oldest first. The route requires the dedicated refund-operator permission.
- `GET /api/platform/finance/refunds/{orderId}/{refundReference}` returns the case, masked beneficiary confirmation and reviewed bank metadata. It does not return the private object key, raw bank details or evidence bytes.
- Both reads are protected by the same platform authorization boundary and fresh MFA step-up as the refund workflow.
- The platform-finance page displays the queue and detail. It can record beneficiary confirmation and submit evidence only after a human operator has independently verified the relevant facts.

## Important limitations

- An uploaded receipt or PDF is not proof of a bank transfer. The operator must independently verify the recipient-side bank record, beneficiary, amount, currency, transaction ID and transfer reference.
- The database stores the masked/bank-provided beneficiary reference, not a raw bank account number.
- The workflow does not connect to a bank, initiate a transfer, run a refund worker or automate payouts.
- Only a full 7% deposit refund is supported. Partial refunds, partial returns and pro-rata adjustments remain blocked.
- If the database commit outcome is unknown, do not delete the private evidence object. Reconcile using the same idempotency key and evidence digest.
- The restricted platform-finance workspace provides a bounded pending-refund queue, refund detail, buyer-beneficiary confirmation form and manual bank-evidence completion form. The private object key and raw bank account identifiers are never returned to the browser.
- No production secret, provider bucket, live transfer, production migration or deployment is enabled by this contract.


## 3. Successful evidence viewing and orphan cleanup

- GET /api/platform/finance/refunds/{orderId}/{refundReference}/evidence first performs the permission/MFA-gated metadata lookup, then reads the private object and verifies exact byte count and SHA-256. Only after that read succeeds does the API append manual_refund_evidence_viewed to the append-only audit log. A failed, missing, truncated or digest-mismatched storage read must not create a successful-view audit event.
- If a compensating delete is required after an upload/verification failure, rejected completion or uncertain commit, and Storage does not confirm deletion, the exact canonical object key is persisted in migration 149's PostgreSQL cleanup queue. The API does not treat an HTTP response flag as durable cleanup state.
- The isolated rinovyx_financial_worker claims jobs while holding the same evidence-ID advisory lock used by uploads/completions, rechecks that no immutable refund-evidence row references the exact key, and records each result. Retries are bounded to eight attempts with backoff and lease expiry; exhausted jobs remain visible for operator follow-up. Storage credentials and file bytes are never stored in the queue.
- A valid evidence row is never eligible for deletion. If a key becomes referenced, the cleanup job is marked protected and no delete is attempted.
