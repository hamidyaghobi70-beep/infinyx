# RINOVYX ZarinPal Signed Return-Token Contract 001

Status: security design gate / not implemented  
Parent: `RINOVYX-ZARINPAL-SUBSCRIPTION-VERIFICATION-ADAPTER-001.md`  
Scope: binding an untrusted provider/browser return to one persisted subscription payment attempt.

This document does not authorize provider credentials, checkout, payment collection, migrations, database changes, production activation or deployment.

## 1. Trust boundary

The provider redirect is untrusted input. Callback query parameters must never choose or override:
- tenant identity;
- payment attempt or invoice amount;
- currency or currency exponent;
- provider account reference;
- invoice state or subscription entitlement;
- the authority previously persisted for the payment attempt.

The browser may return only the opaque state token, provider authority and provider status/result hints. The status hint is not payment evidence. Only server-to-server verification against the persisted attempt can produce verified provider evidence.

## 2. Token format

Use a versioned HMAC-SHA-256 signed return token with a dedicated secret, separate from session encryption, CSRF, rate-limit and application secrets.

Canonical signed claims:
- token version and signing-key identifier;
- tenant ID;
- globally unique payment-attempt ID;
- invoice ID;
- issued-at and expiry timestamps;
- a cryptographically random 256-bit nonce.

Do not include amount, currency, bank details, customer PII or provider credentials in the token. The server always reads amount/currency/provider account from the immutable invoice and persisted payment attempt.

Persist only the nonce hash and lifecycle metadata (expiry, consumed timestamp, signing-key identifier) with the payment attempt or in a dedicated append-only return-token table. Never persist the raw token. Enforce global nonce-hash uniqueness and one active return token per attempt. Token lifetime must not exceed the payment-attempt expiry.

## 3. Callback algorithm

1. Enforce strict query/body shape, size limits, request rate limits and no-store response headers. Redact the complete state token, authority and callback query from application, proxy, tracing and analytics logs.
2. Parse the token using a bounded, versioned format. Reject malformed encodings, unknown key IDs, invalid signatures, expired/future-issued tokens and invalid claims. Compare HMAC signatures in constant time.
3. After signature verification, begin a database transaction and set tenant context from the signed tenant claim. Load the payment attempt and invoice using both tenant ID and attempt ID.
4. Compare the signed invoice ID, attempt ID, tenant ID, nonce hash and expiry to the persisted records. Require the return token to be active and unconsumed. Never use a tenant selector from the callback query.
5. Compare callback authority to the authority already persisted for this exact attempt. A mismatch is a hard failure and must not trigger provider verification.
6. Read the exact IRR amount, exponent, provider namespace/account reference and invoice identity from the persisted rows. Call the provider verification adapter with those persisted values only. Ignore browser amount/currency/status fields.
7. In the same tenant transaction, append immutable provider-event evidence, record the verification result, and atomically consume the return-token nonce. Enforce unique provider event and idempotency keys.
8. Only after durable provider evidence is committed may the existing subscription payment processor consume it and activate/update entitlement. The callback must not directly grant entitlements.
9. A repeated callback with the same token/authority must return a safe idempotent status. It must never duplicate payment events, invoice settlement, subscription activation or entitlements.

## 4. Failure behavior

- Invalid, expired, revoked, consumed, wrong-tenant, wrong-invoice, wrong-attempt or tampered tokens fail closed with a generic non-enumerating response.
- Unknown or mismatched authority never triggers provider verification.
- Provider timeout, malformed response, amount mismatch, account mismatch or UNKNOWN_OUTCOME leaves the attempt pending/unknown for reconciliation; it must not activate a subscription.
- Database/audit failure rolls back token consumption and provider evidence together. Retry is safe through idempotency.
- An already-verified provider response is reconciliation-required unless the same persisted evidence is proven to have been consumed atomically; it is not a new activation event.
- Never trust the provider's browser redirect as proof of payment.

## 5. Key management and URL safety

- Use a dedicated minimum-32-byte secret with explicit key ID and rotation procedure. Old verification keys may remain available only for the maximum token lifetime.
- Do not store the key in source, repository secrets accessible to client builds, logs or the database.
- Use only the provider's allowlisted HTTPS redirect host/path. Reject userinfo, custom ports, fragments, unexpected query parameters and non-HTTPS URLs.
- Use `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` and a minimal callback response page.
- The callback route must not render untrusted provider parameters into HTML.

## 6. Required tests

- Valid signature and valid persisted attempt.
- Modified payload, modified signature, unknown key ID, wrong key, malformed/base64url edge cases.
- Expired token, future-issued token, nonce mismatch, consumed token and revoked token.
- Cross-tenant, wrong invoice, wrong attempt and token/row claim mismatch.
- Callback authority mismatch and provider-account mismatch.
- Browser-supplied amount/currency/status are ignored.
- Provider verified, already verified, rejected, timeout, malformed response and UNKNOWN_OUTCOME.
- Concurrent duplicate callbacks, retry after transaction rollback, audit-write failure and token-consumption atomicity.
- No raw token/authority/query leakage into logs, traces, errors or analytics.
- PostgreSQL RLS, grants, unique indexes, function ownership and exact migration-chain tests.

## 7. Database privilege blocker

The current migration 047 grants `infinyx_app` direct financial-state UPDATE privileges and direct INSERT on financial tables. The current table checks/transition triggers do not prevent all forged initial states. In particular, direct INSERT can create an `active` subscription, a `paid` invoice with `paid_at`, a `verified` payment attempt with reference/timestamp, or a `verified` payment event; direct UPDATE grants can also forge those states:
- payment attempts: `state`, `provider_reference_id`, `verified_at`;
- payment events: `verification_state`, `verified_at`;
- invoices: `status`, `issued_at`, `paid_at`;
- subscriptions: `status`, period boundaries, cancellation flag and version.

The payment-attempt trigger validates only the allowed state transition; it does not prove server-side provider verification. These grants allow application code to forge payment verification, mark an invoice paid or activate a subscription without an immutable verified-provider event. A future callback route must not rely on these grants. Before mounting checkout/callback:
- remove direct application-role UPDATE privileges for verified-payment, invoice-paid and subscription-entitlement fields;
- use a narrowly scoped evidence-consumption boundary with a database-verifiable server attestation or isolated verifier credential;
- enforce that the exact persisted authority, provider account, invoice, amount and currency match the signed evidence;
- atomically append the provider event, consume the callback nonce, settle the invoice, transition the attempt and activate the subscription only through the existing payment processor;
- add database constraints/triggers requiring a verified immutable payment event before invoice paid status or paid entitlement activation;
- add PostgreSQL tests proving direct `infinyx_app` UPDATE cannot forge payment verification, invoice settlement or subscription activation.

## 8. Integration gates

The current PR #180 migration 047 conflicts with buyer-checkout migration 047 and OFG-02 migration 047. Do not add a migration number or execute a migration until the complete dependency chain is reconciled. The callback route, signed token storage, authenticated invoice issuance, atomic provider evidence consumption and payment-processor handoff remain unimplemented. Paid plans remain draft/non-purchasable and no live provider is connected.
