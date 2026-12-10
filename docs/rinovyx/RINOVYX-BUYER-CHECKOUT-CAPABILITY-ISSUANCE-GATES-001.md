# RINOVYX Buyer Checkout Capability Issuance — Implementation Gates 001

Status: design specification / not activated  
Scope: seller-initiated buyer checkout capability for V0.1  
Authority: Founder policy decisions and the integration-readiness tracker remain controlling. This document does not authorize migration execution, payment activation, production changes or public release.

## 1. Current implementation boundary

The current buyer capability router exposes only:
- `GET /checkouts/status` using a high-entropy bearer capability.
- `POST /checkouts/receipt` for a scanned receipt, when private media dependencies are explicitly configured.

The seller payment-instruction API can submit an account for independent finance verification. A pending account is not payable. The current code does not expose a seller-side operation that creates a buyer checkout, issues a buyer link, or connects a confirmed seller order to the buyer capability. Do not claim the buyer purchase journey is end-to-end.

## 2. Proposed seller-side operation

Candidate route (not implemented): `POST /store/orders/:orderId/buyer-checkout`.

The operation must execute in one PostgreSQL transaction and:
1. Authenticate a trusted seller principal and resolve tenant membership and a dedicated order/checkout permission.
2. Lock the target order and prove it belongs to the selected tenant, is in the policy-approved state, and has no existing active checkout.
3. Require the authoritative immutable order financial snapshot. Never derive payable amount from UI data or assume unknown tax, discount, shipping or other charges are zero. A legacy subtotal-only snapshot may be used only with its explicitly limited meaning and buyer disclosure.
4. Require exactly one currently verified seller payment instruction and freeze its identity/version into the checkout. Pending, rejected or disabled instructions must fail closed.
5. Resolve the active buyer disclosure version for the buyer locale and freeze both its version and content hash. The buyer must explicitly acknowledge it before payment.
6. Build a canonical, immutable buyer-facing order summary from persisted order/item/financial snapshots. Include product identity, quantity, amounts, currency and the exact payable total; do not expose seller-only notes or internal customer records.
7. Create the checkout and its capability record, then append security/audit evidence. Any failure rolls back the database transaction.
8. Return the raw high-entropy capability exactly once to the authorized seller operation so it can be delivered to the buyer. Never persist the raw token, place it in a URL query string, log it, or include it in analytics. Store only a cryptographic hash and compare hashes in constant time where comparison is performed in application code.
9. Apply idempotency and rate limits. A retry must not create a second checkout or disclose a previously issued raw token.

## 3. Capability lifecycle design gap

The current checkout table stores one token hash and has a unique `(tenant_id, order_id)` constraint. Its snapshot guard makes the token hash immutable, and a revoked capability cannot currently be replaced. A lost or compromised buyer link therefore has no safe rotation path.

Before implementing issuance, choose and test one of these explicit designs:
- A separate append-only `rinovyx_buyer_checkout_capabilities` table supporting multiple token hashes per checkout, expiry and immutable revocation events; or
- A carefully specified one-time replacement mechanism that preserves the checkout snapshot and records every old/new capability transition without rewriting history.

Preferred direction: a separate capability-history table. Keep checkout terms and financial evidence immutable; rotate only the access capability. The schema must guarantee global token-hash uniqueness and prevent more than one active capability per checkout. No raw token may be recoverable from the database.

## 4. Buyer privacy and delivery

- Do not create or expose a seller-visible customer/lead record containing the buyer's phone, email or address merely to issue checkout.
- Do not add direct buyer/seller messaging or reveal buyer contact details.
- Physical delivery requires a privacy-preserving address handoff. Candidate approaches include a delivery intermediary or a separately encrypted, purpose-limited address vault with strict disclosure rules. Neither is selected or authorized yet.
- Direct bank transfer to the seller may reveal payer identity in bank records. Do not promise strict anonymity without a masked payment intermediary and a separate Founder decision.
- The buyer must see the payment beneficiary, verified destination, order summary, exact amount, delivery/return/cancellation/complaint rules and privacy disclosures before acknowledging payment.

## 5. Receipt and finance controls

- Buyer receipt uploads remain unavailable unless private durable storage and a healthy malware scanner are configured and verified.
- Enforce byte-size and actual decoded-format limits; reject unsupported formats, malformed files, decompression bombs and excessive pixel/dimension counts. Normalize images and strip EXIF before any display.
- Keep objects private, quarantined until clean, encrypted at rest, access-controlled, backed up and recoverable. Add per-checkout and per-tenant quotas, retention/deletion rules, orphan reconciliation and restore acceptance tests.
- Finance queue and evidence reads require fresh MFA and privileged-access audit records. Verify/reject actions require independent finance staff, fresh MFA, actor separation from the tenant, reason capture for rejection and append-only evidence.
- A submitted receipt is not proof of payment. Only a successful independent finance verification may mark the payment verified.
- No automatic seller suspension is allowed in V0.1; DEC-FIN-09 governs the 24-hour settlement workflow and manual review/appeal.

## 6. Required tests before integration

- Cross-tenant order and payment-instruction isolation.
- Draft, cancelled, fulfilled, incomplete-snapshot and missing-snapshot orders fail closed.
- No verified payment instruction; multiple verified instructions; stale instruction version.
- Disclosure version/hash changes and missing acknowledgement.
- Idempotent retries, concurrent issuance, token expiry, token revocation and capability rotation.
- Raw token absent from database rows, logs, traces, error messages and query strings.
- Buyer PII never appears in seller order/customer APIs or audit metadata.
- Financial snapshot exactness: unknown components never default to zero; currency/minor-unit handling; discounts do not reduce commission basis.
- Receipt duplicate, infected, scanner-unavailable, malformed, oversized, quota-exceeded, storage-failure and orphan-cleanup paths.
- Independent finance reviewer, tenant-member conflict, stale MFA, missing permission, rejection reason, repeated review and audit-write failure.
- PostgreSQL RLS, role grants, function ownership, transaction rollback and exact migration-chain tests.

## 7. Hard release gates

Do not implement or activate checkout issuance against a schema that has not been reconciled with the OFG-02 financial snapshot migration chain. Do not renumber or execute migrations until the Founder-approved schema scope is reconciled. Do not activate uploads without the private media prerequisites. Do not activate a live payment provider, public buyer storefront, production database, public launch or customer onboarding under this document.

This specification is a checklist for safe implementation, not a declaration that these capabilities are complete.
