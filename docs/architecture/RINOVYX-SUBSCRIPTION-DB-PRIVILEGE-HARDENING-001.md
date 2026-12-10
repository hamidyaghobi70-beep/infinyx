# RINOVYX Subscription Billing — Database Privilege Hardening Contract

**Status:** Required security design; not implemented  
**Applies to:** PR #180, migration draft `047_rinovyx_subscription_billing_foundation.cjs`  
**Release gate:** No billing route, payment verification, entitlement activation, migration execution or provider activation until this contract is implemented and tested.

## 1. Finding

The current migration grants `infinyx_app` direct INSERT and status-changing UPDATE privileges across subscriptions, invoices, payment attempts and payment events. Column-level UPDATE grants do not establish that a ZarinPal server verification occurred. A caller using the ordinary application database identity can attempt to insert an already-active subscription, a paid invoice, a verified payment attempt or a verified payment event. Existing transition triggers constrain some updates but do not authenticate the source of the evidence and do not prevent privileged-looking initial INSERT values.

This is a database trust-boundary defect, not merely a missing HTTP authorization check. The browser must never be able to forge financial state, and the ordinary API database role must not be able to manufacture verified provider evidence.

## 2. Required database identities

Use separate, least-privilege identities:

- `infinyx_app`: ordinary authenticated application role. It may read tenant-scoped billing state through RLS and invoke narrowly scoped draft-creation/cancellation functions. It must not directly insert or update billing rows.
- `infinyx_rinovyx_billing_creator`: `NOLOGIN`, non-superuser, non-owner executor for SECURITY DEFINER functions that create only `pending_payment` subscriptions, `draft` invoices and `creating` payment attempts. These functions must validate the current tenant/user context and immutable offer-catalog version. The application role receives EXECUTE only on these constrained functions.
- `infinyx_rinovyx_billing_verifier`: `NOLOGIN`, non-superuser executor for the provider-verification/evidence-consumption function. It must not be granted to `infinyx_app`.
- A separate verifier service login may be granted membership in the verifier role. Its credential must be held only by the isolated server-side verifier process, never by the general API process, browser, repository, logs or build artifacts. Provisioning this credential is a separate operational/security action and is not part of this PR.

The verifier must read the persisted tenant, invoice, payment attempt, provider account, authority, amount and currency itself. It must not accept these values as authoritative browser input. Only the isolated verifier identity may invoke the atomic verification function after successful server-to-server provider verification.

## 3. Required privilege changes

Before any activation:

1. Revoke direct INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES and TRIGGER privileges on all five subscription billing tables from `infinyx_app`.
2. Keep RLS enabled and forced. Do not solve privilege issues by granting BYPASSRLS to the app or verifier.
3. Revoke EXECUTE on all internal SECURITY DEFINER functions from PUBLIC; grant only the exact function to its intended executor.
4. Keep the function owner a dedicated NOLOGIN role, not `infinyx_app`, and pin `search_path` to trusted schemas.
5. The ordinary application may request creation of a draft invoice/payment attempt only through functions that hard-code the initial safe states. It must not pass arbitrary status values.
6. The verifier function must atomically transition the payment attempt and event, reconcile the exact issued invoice amount/currency/provider account/authority, write append-only evidence and audit records, and update invoice/subscription entitlement state in one transaction.
7. Refund, reversal, duplicate, already-verified and uncertain provider outcomes must remain separate reconciliation states; never activate an entitlement merely because the browser callback says success.

## 4. Negative PostgreSQL tests required

Run against a disposable PostgreSQL database after the final migration sequence has been reconciled:

- As `infinyx_app`, direct INSERT of `status='active'` subscription is denied.
- As `infinyx_app`, direct INSERT of a `paid` invoice (including non-null `paid_at`) is denied.
- As `infinyx_app`, direct INSERT of a `verified` payment attempt/event is denied.
- As `infinyx_app`, direct UPDATE of invoice `status/paid_at`, attempt `state/verified_at/provider_reference_id`, event `verification_state/verified_at`, or subscription `status/current_period_*` is denied.
- As `infinyx_app`, EXECUTE on the verifier function is denied.
- The isolated verifier identity can verify only a persisted pending attempt whose invoice, tenant, provider account, authority and amount reconcile exactly.
- A forged amount, wrong tenant, mismatched authority, replayed nonce/event, expired attempt, provider rejection, duplicate callback or already-verified result cannot create or reactivate entitlement.
- Every successful or rejected privileged action produces an append-only audit record with correlation and actor identity.

Tests must inspect effective privileges (including inherited role membership), not merely the migration's GRANT statements.

## 5. Integration and migration controls

Migration number `047` currently collides with PR #174 and OFG-02 migration chains. Do not add or execute a corrective migration at this number. After the complete dependency graph is reconciled, assign the hardening migration a unique final sequence number, then run the full disposable-PostgreSQL migration suite and exact-head CI/E2E.

This document is a design gate only. It does not authorize database changes, provider credentials, live payment collection, entitlement activation, merge, deployment or release.
