# RINOVYX Finance SECURITY DEFINER Entry-Point Matrix

**Date:** 2026-12-10  
**Status:** Design/test specification only — no database connection, SQL execution, grants, migration, merge, or deployment performed.  
**Source candidate:** `feat/rinovyx-product-image-upload` (migration 039 and 050 source reviewed).

## Purpose

This note converts the migration 039/050 source review into a concrete privilege and negative-test matrix. It is not a claim that the proposed tests have run. The current API-level MFA checks remain in place; this specification addresses direct SQL invocation under the ordinary application role.

## Privileged function inventory

### Migration 039 — platform finance and authorization

All nine SECURITY DEFINER functions in migration 039 explicitly set `search_path = pg_catalog, public`. The seven functions granted to `infinyx_app` are:

| Function | Intended permission / effect | Direct SQL negative-test target |
|---|---|---|
| `platform_check_permission(uuid,text)` | Returns staff/permission decision | Spoof `app.user_id`; prove result is not treated as authenticated identity |
| `platform_record_authorization_denial(uuid,text,text)` | Appends denial audit record | Spoof actor and attempt arbitrary permission/reason values |
| `platform_verify_payment(uuid,uuid)` | Verifies seller settlement submission and updates ledger/statement | Spoof eligible verifier; prove no state or ledger mutation |
| `platform_reject_payment(uuid,uuid,text)` | Rejects seller settlement submission | Spoof eligible reviewer; prove no state mutation |
| `platform_list_payment_submissions(uuid)` | Reads settlement evidence queue | Spoof eligible reader; prove access denied |
| `platform_get_payment_submission(uuid,uuid)` | Reads settlement evidence detail | Spoof eligible reader; prove access denied |
| `platform_list_settlements(uuid)` | Reads platform settlement records | Spoof eligible reader; prove access denied |

The remaining two SECURITY DEFINER functions are trigger/session lifecycle functions and are not granted as ordinary application-callable entry points. The executor role `infinyx_platform_finance_executor` is NOLOGIN and BYPASSRLS. Its owner privileges are deliberately narrowed by table/column grants, but BYPASSRLS makes the identity of the function caller and the callable surface especially important.

### Migration 050 — buyer receipt finance review

The following three SECURITY DEFINER functions are owned by `infinyx_platform_finance_executor` and explicitly granted to `infinyx_app`:

| Function | Intended permission / effect | Direct SQL negative-test target |
|---|---|---|
| `platform_list_buyer_payment_receipts(uuid)` | Lists clean receipts awaiting review; reads buyer/order/payment-instruction data | Spoof eligible finance reader; prove no queue disclosure |
| `platform_get_buyer_receipt_content_ref(uuid,uuid)` | Returns private object key, MIME and size for an eligible receipt | Spoof eligible reader; prove no storage reference disclosure |
| `platform_review_buyer_payment_receipt(uuid,uuid,text,text,uuid)` | Changes receipt and checkout states; writes review and security audit events | Spoof eligible verifier/reviewer; prove no state/event/audit mutation |

Each of these functions checks that the supplied actor UUID equals `current_setting('app.user_id', true)`, and checks active staff, active account and the required permission. The review function also enforces a non-null correlation ID, rejects invalid decisions, prevents review by a tenant member, and locks the receipt and checkout rows. Those controls remain relevant. The missing property is independent proof that a direct SQL caller is the named actor and has completed fresh MFA: a custom session GUC is caller-settable and is not such proof.

Migration 050 grants the finance executor SELECT on buyer receipts and review events, UPDATE of `review_state` on receipts, UPDATE of `payment_status, updated_at` on checkouts, and INSERT on review events. The three SECURITY DEFINER functions are the intended privileged access surface; do not widen these underlying table grants to the app role as a workaround.

## Required test fixture

Use a disposable PostgreSQL database built from the exact reconciled migration candidate. Create separate migration-owner, ordinary application, finance-executor, buyer-executor and (when implemented) scanner-verifier roles. The ordinary application test connection must not be superuser, table owner, member of a BYPASSRLS role, or able to SET ROLE to a privileged executor. Do not use the current Neon empty-schema branch as evidence of migration behavior.

Seed:
- one active platform finance reader with read permission;
- one active finance verifier with verify permission;
- one active finance reviewer with reject permission;
- one inactive staff account and one active staff account missing the tested permission;
- one tenant member who is also a finance actor, for actor-conflict coverage;
- one pending seller settlement submission and one pending buyer receipt/checkout pair;
- audit-event counts and financial-ledger counts before each attempted call.

## Negative-test matrix

Run each test in a transaction and assert both the returned SQL error/result and the absence of side effects.

1. As the ordinary app role, set `app.user_id` to the UUID of an eligible finance user and invoke every app-granted migration-039 and migration-050 function directly. Expected: database boundary rejects the call before protected data is returned or mutated. The current GUC comparison alone will not satisfy this expected result; tests should expose that gap until the trust boundary is redesigned.
2. Repeat with missing, malformed, inactive, and non-staff actor UUIDs. Expected: no protected disclosure or mutation.
3. Attempt buyer receipt list/content access and verify/reject while setting a valid-looking actor GUC but with no database-verifiable fresh MFA assertion. Expected: denied.
4. Attempt migration-039 settlement verify/reject with a spoofed eligible actor. Expected: no settlement state change, no ledger insert, no audit success event.
5. Attempt migration-050 buyer receipt verify/reject with a spoofed eligible actor. Expected: no receipt/checkout state change, no review event, no successful privileged-action event.
6. Attempt to call the finance functions after setting a different `app.tenant_id`, clearing tenant context, and changing it again within the same ordinary app session. Expected: no cross-tenant effect or bypass of the platform boundary.
7. Attempt direct SELECT/UPDATE/INSERT against the protected tables as ordinary app role, including receipt review state, checkout payment status, review events, settlement verification fields and ledger rows. Expected: permission denied.
8. Verify that a genuine trusted finance request succeeds only after an independently authenticated principal and fresh MFA assertion have been bound to the database transaction; test expired, absent, replayed and wrong-audience assertions.
9. Verify transaction rollback: if any authorization, audit, or state-transition step fails, no partial finance state or success audit remains.

## Acceptance criteria

- The ordinary app role cannot invoke privileged SECURITY DEFINER finance functions merely by setting `app.user_id`.
- The database verifies a trusted, short-lived, audience-bound, actor-bound, permission-bound and replay-resistant authorization assertion (or the app role is prevented from direct invocation and the trusted boundary is otherwise demonstrably enforced).
- Fresh MFA is verified at the database trust boundary for sensitive finance operations, not inferred from the caller-supplied UUID.
- The executor owner remains NOLOGIN and has no unnecessary schema CREATE or broad table privileges; no ordinary app role inherits executor privileges.
- All positive and negative cases run against real PostgreSQL roles on the exact candidate SHA.
- API MFA tests and provider-level Keycloak ACR/AMR/auth_time acceptance remain separate required layers.

## Operational hold

Until the acceptance criteria are met, retain the current API MFA checks, do not broaden app grants, and do not activate buyer receipt finance operations or execute the affected migrations in a shared or production database. This note authorizes no operational change.


## Additional buyer-capability boundary checks from exact migration source

Migration 047 creates `rinovyx_buyer_checkout_status(bytea)`, grants EXECUTE to `infinyx_app`, and revokes PUBLIC. Migration 049 changes its owner to `infinyx_rinovyx_buyer_executor`, a NOLOGIN BYPASSRLS role. Migration 050 replaces the function body to include the latest receipt review state and rejection explanation; it does not remove the app EXECUTE grant or move ownership away from the buyer executor. This is a separate bearer-capability read path from the three platform-finance functions above. The token hash is required to be 32 bytes and the query checks expiry and revocation, but this function remains SECURITY DEFINER under a BYPASSRLS owner. Tests must verify token entropy/one-way hash handling, expiry, revocation, cross-tenant isolation, returned-field minimization, and that neither raw bearer token nor hash is logged or passed to the scanner/verifier.

Migration 051 in PR #184 revokes PUBLIC and `infinyx_app` EXECUTE on the product-image scan transition and buyer clean-receipt registration functions, then checks effective app EXECUTE privileges (including inherited memberships). It deliberately grants no replacement verifier role. It does **not** revoke app EXECUTE on `rinovyx_buyer_checkout_status(bytea)`; that is a distinct buyer-facing capability lookup, not a clean-state transition. The migration also does not change the buyer executor's NOLOGIN/BYPASSRLS ownership or add a database-verifiable verifier attestation. Therefore PR #184 contains the scan-state assertion path but does not resolve the separate buyer capability owner boundary or the platform finance actor/MFA boundary.

Additional tests:
- As `infinyx_app`, invoke buyer checkout status with valid-length unknown, expired, revoked and valid token hashes; assert only the capability's intended checkout fields are returned and no cross-tenant or unrelated receipt/object metadata is exposed.
- Inspect effective ACLs after migration 051: app must lack EXECUTE on both clean-state transition functions even through inherited role membership, while the intended buyer status capability grant remains explicit and separately reviewed.
- Confirm the buyer executor is NOLOGIN, not assumable by app, has no unnecessary schema CREATE, and that the status function's SECURITY DEFINER owner and RLS bypass are intentional, bounded and covered by tenant/capability tests.
- Verify the buyer token/hash is never forwarded to scanner/verifier services, logs, tracing attributes, or error messages.

These checks are specifications only; no PostgreSQL test has been executed.


## API MFA provenance review — exact source paths

Reviewed `src/web/oidc-bff.ts`, `src/web/session-store.ts`, `src/web/session-auth.ts`, `src/core/verified-web-session.ts`, `src/core/authenticated-principal.ts`, `src/api/platform-finance-router.ts`, and `src/security/mfa-assurance.ts` at the buyer-checkout branch source.

The application-side step-up path is materially stronger than a caller-supplied request flag: OIDC callback processing obtains verified ID-token claims through the OIDC client, parses bounded `auth_time`/`acr`/`amr`, checks the configured ACR/AMR and maximum age, binds the step-up transaction to the existing session ID and exact user/issuer/subject, then atomically persists the assurance in the encrypted session token bundle. The session store retrieves that bundle from PostgreSQL and marks the session with a module-private verification marker; session-auth creates the authenticated principal only from that verified stored session. Finance routes require a configured policy and check freshness before invoking list/content/review SECURITY DEFINER functions. If policy is absent, the check fails closed. The OIDC step-up request uses configured `acr_values`, `prompt=login`, and `max_age=0`.

This supports the conclusion that the normal HTTP route checks fresh MFA at the API layer. It does **not** make the database's `app.user_id` GUC an authenticated database identity, nor does it bind the MFA assertion to a SQL call. The SECURITY DEFINER functions independently check actor/GUC equality, active staff/account and permission, but do not inspect a database-verifiable MFA assertion. A direct SQL client with ordinary-app EXECUTE can therefore avoid the API's MFA gate if it can set the GUC and provide an eligible staff UUID. Treat this as a database trust-boundary defect, not evidence that the normal HTTP route omits MFA.

Required additional tests:
- OIDC callback step-up rejects missing, malformed, stale, future-dated, wrong-ACR and wrong-AMR claims; rejects a step-up transaction whose session ID or user/issuer/subject binding changes.
- Session persistence round-trip retains the verified assurance only inside the encrypted token bundle; caller-supplied request fields cannot create a verified session or principal.
- Finance routes fail closed when policy is absent and reject stale assurance before any protected SQL function call.
- On PostgreSQL, invoke each granted finance SECURITY DEFINER function as the ordinary app role after setting `app.user_id` to an eligible staff UUID, with no step-up proof. The database must reject the call after remediation; repeat with absent, stale, malformed and replayed proof.

Source-level review only. These code paths and existing unit/API tests were inspected, but no test suite or live OIDC provider was executed in this audit turn.


## MFA scope review for privileged financial reads

The current API gate in `src/api/platform-finance-router.ts` applies fresh MFA to permissions `platform.finance.payment.verify`, `platform.finance.payment.reject`, `platform.finance.buyer.payment.read`, `platform.finance.buyer.payment.verify`, and `platform.finance.buyer.payment.reject`. It does not require fresh MFA for `platform.finance.payment.read` or `platform.finance.settlement.read`.

This distinction is material because migration 039's payment-submission list/detail functions return payment references, evidence notes, tenant/statement identifiers, amounts, submitter IDs/timestamps and, in detail, rejection/verification metadata. The settlement list returns tenant IDs, settlement dates, due/disputed amounts and state. These are privileged cross-tenant financial records, although the routes still require an authenticated principal and the corresponding platform permission. No source evidence establishes that this read-without-step-up policy is unintended; classify it as an explicit security-policy decision required from the Founder/security owner, not as a confirmed defect.

Before enabling platform finance for real data, decide whether fresh MFA is required for these two read permissions as well. If yes, add them to the MFA-gated permission set and tests. If no, document the rationale, staff-role scope, session assurance baseline, audit expectations, and risk acceptance. Tests should separately cover list/detail/settlement reads with absent, stale, wrong-ACR and wrong-AMR assurance, preserving current expected behavior until the policy is approved.

Existing `test/security/mfa-assurance.test.ts` checks complete/bounded claims, configured ACR/AMR, stale/future timestamps and invalid policy. Existing `test/api/platform-finance-router.test.ts` checks stale-MFA rejection for payment mutations and buyer receipt PII listing, but does not establish an approved MFA policy for payment-submission/settlement reads. Source inspection only; tests were not executed in this turn.


## Migration 050 receipt-review function source checks

Exact review of `migrations/050_rinovyx_buyer_receipt_finance_review.cjs` (source SHA `d51bf9fea4e3370357af7c791088d4ce8a1cbffb`) confirms:

- Buyer checkout status is SECURITY DEFINER, owned by `infinyx_rinovyx_buyer_executor`, accepts only a 32-byte token hash, and filters revoked/expired capabilities. Its response includes order summary, the pinned seller payment-instruction version and IBAN, receipt review status and latest rejection explanation. Treat this as intentionally bearer-authorized sensitive data; test capability entropy, hash-only storage, revocation, expiry, and no leakage to logs/scanner/verifier.
- Finance receipt queue returns buyer name/phone, order summary, tenant/order IDs, beneficiary/IBAN/bank, MIME/size and review state, limited to clean pending receipts and capped at 500. It inserts privileged-action audit events for returned queue entries. API-side fresh MFA is therefore important for this PII-bearing read path.
- Receipt content-reference lookup returns only object key/MIME/size for clean receipts in allowed review states, and inserts an evidence-access audit event. The HTTP route then streams from the clean private store with no-store, nosniff and sandbox headers.
- Review requires verify/reject-specific permission, a non-null correlation UUID, valid rejection reason, clean/pending state and a platform actor who is not a tenant member (including suspended membership). It locks receipt and checkout rows, writes review events and a privileged audit event. The correlation UUID is audit correlation, not proof of actor identity or MFA.
- All three platform finance functions are SECURITY DEFINER under the finance executor and EXECUTE is granted to `infinyx_app`; each checks the caller-settable `app.user_id` GUC against the supplied actor and active staff/account/permission. This reinforces the database-side trust-boundary issue already recorded; the API's step-up check is not cryptographically bound to direct SQL invocation.

Additional PostgreSQL tests must cover the exact review-state matrix, same-tenant reviewer conflict, cross-tenant receipt isolation, concurrent verify/reject races, audit event atomicity, correlation propagation, and direct app-role calls with spoofed actor GUC and no MFA proof. Source review only; none of these database tests was executed.


## Migration 046/049 receipt lifecycle and idempotency details

Exact source review of `migrations/046_rinovyx_buyer_checkout_payment_evidence.cjs` (SHA `8682454ba364ee3a4ab3f563e0b4a15b1fd4984f`) and `migrations/049_rinovyx_buyer_receipt_upload.cjs` (SHA `d98dd9596a9b1d48f28cc4d53355beacd8c23b62`) adds these cases:

- Checkout disclosure, order summary and payment-instruction version are snapshotted; the buyer checkout guard prevents mutation of those terms and makes revocation immutable once set. Receipt evidence metadata is immutable; receipt and review-event history cannot be deleted/rewritten. RLS is ENABLED and FORCED on buyer checkout/receipt/review tables, with tenant scope based on `app.tenant_id`.
- Migration 049 creates the buyer executor as NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION and BYPASSRLS, then grants narrowly listed table privileges, transfers buyer status and clean-receipt functions to it, and revokes schema CREATE after ownership transfer. The role is not an ordinary app login, but BYPASSRLS makes exact owner/EXECUTE boundary tests essential.
- `rinovyx_buyer_record_clean_receipt` accepts caller-supplied token hash, object key, digest, MIME, size and correlation ID; it checks capability expiry/revocation, token-hash length, UUID object-key syntax, digest syntax, allowlisted MIME and 10 MiB limit, then records the row as `upload_state='clean'` and emits a `scan_clean` review event. The function itself does not call or validate an external scanner. Migration 049 grants EXECUTE to `infinyx_app`; PR #184 migration 051 removes that app EXECUTE path. Treat this as a critical invariant: only an independently authenticated verifier may establish clean status. Do not regrant app EXECUTE as a workaround.
- The clean-receipt function serializes on the checkout row, prevents a second active receipt, and treats an identical digest as duplicate. Its partial digest index includes every `upload_state='clean'` receipt, including a receipt later rejected by finance; therefore resubmitting the exact same bytes after finance rejection returns duplicate rather than creating a new receipt. This may be intentional anti-replay behavior, but the buyer-facing policy must explain that a rejected receipt requires changed evidence; add an explicit test and confirm the product decision before changing it.
- Migration 046 enforces IR IBAN checksum and immutable seller payment-instruction versions, with one verified instruction per tenant. Platform finance queue masks IBAN; buyer capability status intentionally returns the full IBAN for the exact payment-instruction version snapshotted to that checkout. Test that the full destination is exposed only with a valid, unexpired, unrevoked buyer capability.

Additional acceptance tests: (1) ordinary app role cannot execute clean-receipt function after migration 051, including via inherited role membership; (2) no app-controlled parameter can create a clean receipt or `scan_clean` event; (3) only verifier attestation tied to exact object key/digest/MIME/size can cause clean transition; (4) same digest after finance rejection follows the documented duplicate/replacement policy; (5) buyer status only returns the snapshotted verified instruction and full IBAN with valid capability; (6) direct table DML remains denied to app and tenant isolation remains enforced under FORCE RLS.

Source-level review only; no PostgreSQL migrations or tests were executed.


## Buyer receipt HTTP route: capability validation ordering

Exact source review of `src/api/rinovyx-buyer-capability-router.ts` (SHA `d3700954667fbcec7c661c566803db8e2585dbc7`) identifies an additional pre-authentication resource-consumption path:

- `POST /checkouts/receipt` validates only Bearer token syntax and hashes the supplied token before accepting the body. It does not validate token existence, expiry or revocation before `putQuarantined`, MIME sniffing and ClamAV scanning. The capability is first checked by the database function only after the upload has been stored, scanned and promoted to the clean directory.
- Consequently, a syntactically valid but unknown, expired or revoked bearer token can still consume private storage, scanner CPU/time and network bandwidth up to the 10 MiB request ceiling before the DB function rejects it. This is an unauthenticated resource-exhaustion/DoS exposure, not merely a clean-state trust issue.
- Required redesign: perform a cheap, read-only capability preflight before reading/accepting the request body, with constant-shape not-found responses; enforce per-capability and per-source rate/concurrency quotas; reserve the one permitted receipt slot atomically before expensive scanning; bind reservation to checkout, expiry and a unique upload ID; release/expire reservations safely on scan/storage failure. Never log or forward the raw token/hash to scanner infrastructure. Ensure the final verifier transaction consumes the reservation and records the exact object attestation.
- Regression tests: valid syntax with nonexistent, expired and revoked token must be rejected before store/scanner mocks are called; valid capability can reserve only within its checkout; concurrent uploads cannot bypass one-active-receipt limit; scanner timeout releases or expires reservation; rate and byte ceilings apply before durable storage; raw token never appears in logs or scanner arguments.

This route finding is source-level only. No route changes, DB changes or tests were executed. Keep buyer receipt uploads disabled until this ordering defect and the independent DB attestation boundary are both resolved.


### Containment verification — PR #184

The resource-exhaustion ordering defect above applies to the earlier PR #175 implementation. PR #184 branch source SHA `dcb6950b0a46214e9015a19b16212ddb0fed86bb` now makes `POST /checkouts/receipt` return 503 `receipt_capability_redesign_required` before body storage or scanning. Its product-image route also requires a separate `trustedProcessor` and fails closed when absent; it sends only an opaque image ID to that processor. Tests must preserve this fail-closed behavior. This is containment, not a working upload capability or verifier implementation.


### Buyer executor schema privilege — ordered migration check

The migration-order concern is now resolved by exact source inspection. Migration 049 (`d98dd9596a9b1d48f28cc4d53355beacd8c23b62`) creates `infinyx_rinovyx_buyer_executor` as NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, BYPASSRLS; temporarily grants `USAGE, CREATE` on schema `public` so the role can receive function ownership; then explicitly revokes schema `CREATE` at line 135 after transferring ownership of both buyer functions. Migration 050 reasserts the buyer checkout status function owner but does not regrant schema CREATE. Migration 051 (`fb24df1de623573bf14b3774c997695361a8f360`) revokes PUBLIC and `infinyx_app` EXECUTE on both product-image scan transition and buyer clean-receipt registration, then checks effective `has_function_privilege('infinyx_app', ..., 'EXECUTE')` and aborts if inherited membership/ACLs still provide access. It does not grant a replacement verifier role.

Therefore, do not list lingering schema CREATE on the buyer executor as an open finding: the migration explicitly revokes it. Remaining concerns are the executor's BYPASSRLS ownership scope, the buyer status function's use of that owner, the need to prove effective table/function privileges after the full migration chain, and the absence of a dedicated verifier identity. Migration 051's privilege assertion is source-confirmed; it has not been executed against a database in this audit.


## Schema readiness and executor-role drift tests

Source-only review found that startup readiness confirms object/role existence but does not attest executor role flags, role memberships, SECURITY DEFINER ownership, effective EXECUTE ACLs, schema ACLs, or ENABLE/FORCE RLS and policy state. Required negative/positive catalog tests before activation:

1. Assert `infinyx_rinovyx_media_executor` remains NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS, with only its intended function ownership and no unintended schema CREATE/USAGE or membership.
2. Assert `infinyx_rinovyx_buyer_executor` remains NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, BYPASSRLS; explicitly enumerate every function it owns and every table/column privilege. Treat its BYPASSRLS as a narrow, high-risk exception, not a general worker role.
3. Assert app and PUBLIC lack EXECUTE on trusted scan/receipt state-transition functions; test effective privileges through inherited memberships, not only direct ACL rows.
4. Assert all buyer/media tables have expected ENABLE and FORCE ROW LEVEL SECURITY and exact tenant policies; fail if any table is missing, policy is broadened, or executor membership changes.
5. Assert all SECURITY DEFINER functions have expected owner and pinned search_path; compare against an allowlist generated from reviewed migration source.

These tests complement, not replace, the current readiness existence checks. No live database catalog was queried in this review.


## Exact-head CI evidence and limits

- PR #184 exact head `df3494076f6951df60bb5ccc59e9a83ee96f51b3`: CI run `48624270335` completed successfully; all nine jobs passed, including PostgreSQL RLS integration, OIDC/BFF interoperability, dependency audit, and Node 22/24 on Ubuntu/macOS/Windows.
- PR #184 browser E2E run `48624270404`: completed successfully; RTL browser E2E passed.
- These runs validate the containment branch's tested behavior only. They do not prove a production verifier service, independent scanner credentials, one-use object-bound attestation, full migration-chain execution on a disposable database with intended role fixtures, or upload readiness.
- PR #183 exact head `f4a0a5529c8e79d2e8ab8f1e7647b2837817c93f`: no associated `pull_request` or `push` workflow runs were returned. Do not claim CI validation for the latest audit branch head until a run exists and passes.


## Runtime wiring / fail-closed route tests

Source review of the current PR #184 composition establishes the following explicit activation assertions:

1. Even with a configured private media root and healthy ClamAV daemon, `src/server.ts` injects only `store` and `scanner`; it does not supply `trustedProcessor`.
2. Product-image POST must return 503 `product_image_trusted_scanner_unavailable` before consuming the request body whenever `trustedProcessor` is absent.
3. Buyer receipt POST must return 503 `receipt_capability_redesign_required` before body storage or scanner invocation; no configuration flag may restore the old upload flow.
4. Add integration tests proving both routes remain fail-closed under healthy storage/scanner conditions until a separately authenticated verifier is deliberately injected.
5. Add positive tests only after verifier implementation: exact object/digest/MIME/size binding, one-use attestation, DB transition, promotion, and crash/retry reconciliation.

These are source-derived release-gate assertions; no live service or database was exercised.
