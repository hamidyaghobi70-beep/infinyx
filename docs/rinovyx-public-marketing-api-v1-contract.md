# RINOVYX Public Marketing API — V1 Product and Engineering Contract

Status: implementation contract. The draft and operation-status handlers now exist behind an explicit application opt-in; they are disabled by default, no public hostname is activated, no credentials are issued, and external production access is not authorized. Performance reporting remains unimplemented.

## Current implementation boundary

- Implemented: `POST /v1/marketing/drafts` and `GET /v1/operations/{operation_id}` in the opt-in public API router.
- Not mounted by default: the authenticated app factory requires `publicAgenticApiEnabled: true`; the normal server composition does not enable it.
- Draft generation uses local deterministic rules only. The remote language-model adapter is deliberately not called from service-key requests until a durable service-credential provider-usage guard is implemented and tested.
- Per-key and per-tenant PostgreSQL rate limits are currently 30 and 120 requests per minute respectively. These are engineering safety limits, not commercial entitlements.
- Operation quota admission and durable idempotency are backed by PostgreSQL. Reusing an idempotency key with a different canonical request returns a conflict. The status endpoint reveals only the operation state and timestamp, not payloads or stored output.
- Caller-supplied product data remains unverified. A supplied price is shape-validated but excluded from generation and never treated as financial evidence.
- Not implemented: `GET /v1/marketing/performance`, public key-management UI, customer onboarding automation, billing, production DNS, production enablement, SLOs, load test, or external security review.

## Product promise

A customer integrates RINOVYX into an existing store, agency workflow, or software product. They should be able to submit a product using a documented API, receive a useful Persian-first marketing draft, understand what happened, safely retry transient failures, and see their usage. The API must feel predictable and professionally supported; a technically successful HTTP response is not enough if the result is confusing, ungrounded, duplicated, or impossible to recover.

The initial public product is deliberately narrow: product-grounded marketing drafts and read-only performance summaries. No publishing, customer messaging, ad spend, payment/refund actions, campaign mutation, or guaranteed sales outcomes.

## Customer experience principles

1. **Time to first value:** a new integrator can authenticate, make one sandbox request, and understand the response using a quickstart and copyable examples.
2. **Predictability:** versioned paths, stable schemas, explicit required fields, documented limits, deterministic error codes, and deprecation policy.
3. **Safe retries:** every billable/mutating operation requires an idempotency key. Same key + same canonical request replays the original result; same key + different request returns a conflict. An ambiguous execution is reported as pending reconciliation, never silently re-dispatched.
4. **Useful output:** return structured drafts with goal, channel, character, rationale, evidence references, missing facts, warnings, CTA, and recommended measurement. Clearly distinguish facts from assumptions. Never invent product claims, discounts, scarcity, guarantees, reviews, or performance.
5. **No surprise charges:** disclose operation quotas before dispatch, expose remaining quota and reset information, and return a stable quota-exceeded response with retry guidance. No paid overage until unit economics and commercial terms are approved.
6. **Fast, honest failures:** validate before reserving quota; return actionable field errors; never return fake success, empty success, or a fabricated result after provider failure.
7. **Privacy by default:** customer data remains tenant-isolated and excluded from shared model training by default. Never echo bearer credentials or log raw tokens/product personal data.
8. **Operational transparency:** provide request IDs, operation IDs, status/reconciliation semantics, API status documentation, and a clear support escalation path before external launch.

## V1 API surface

Base path: `/v1`.

### Authentication

- HTTPS only.
- `Authorization: Bearer rvx_live_...` with a scoped, expiring API key.
- Credentials are issued, rotated, listed, and revoked by an authorized tenant owner through a first-party authenticated management surface.
- Raw secret is displayed once only. Persist only a cryptographic digest; redact Authorization headers from logs, traces, errors, and analytics.
- Never accept tenant ID, user ID, permissions, provider URL, provider headers, model choice, or budget policy from caller-controlled request data.
- API-key identity is a dedicated service-credential context, not an end-user session and must never be cast into `AuthenticatedPrincipal`.
- Initial scopes: `marketing.draft` and `marketing.performance.read`; route-to-scope mapping is explicit and deny-by-default.

### `POST /v1/marketing/drafts`

Request fields:
- `product`: name (required), description (optional), category (optional category code), optional structured price, and explicitly supplied attributes. The current implementation validates but ignores `price`; it is not included in draft generation.

**Evidence and trust boundary:** every field in `product` is caller-supplied and therefore unverified input, even when the caller labels it as a product fact. The API must preserve that provenance as `request_supplied`/seller-declared, never upgrade it to a platform-verified fact, and never use the supplied price as an authoritative order, payment, commission, refund, or revenue value. These fields may guide draft wording only after safety checks. The public API does not silently resolve private seller-panel products or accept tenant/user identifiers from the caller.
- `channel`: one of the supported channels.
- `goal`: `awareness`, `consideration`, or `purchase_intent`.
- `persona`: `hana` or `hamid`, default `hana`.
- `language`: `fa` initially; additional languages only after quality evaluation.
- `variants`: fixed bounded range, default three; caller cannot request unbounded work.

Required header: `Idempotency-Key`.

Response should include:
- `request_id`, `operation_id`, `status`, `engine_version`, `policy_version`.
- structured variants and their strategic angle.
- `evidence_used`, `assumptions`, `missing_information`, and `warnings`.
- `recommended_cta` and `measurement_plan`.
- quota usage and remaining allowance, without exposing internal provider secrets or raw token data.

The response must clearly label generated copy as a draft requiring customer review. Do not claim that a draft was published or that it caused sales.

### `GET /v1/marketing/performance`

Read-only, tenant-scoped summary over supported, validated event records only. Include date range, metric definitions, event coverage and instrumentation gaps. Distinguish event counts, unique entities, funnel ratios, recorded order value, refunds, and confirmed financial evidence. An event is not proof of payment or causality. Unsupported metrics must be omitted or explicitly marked unavailable, never estimated as observed fact.

### `GET /v1/operations/{operation_id}`

Read-only operation status for safe client recovery: `accepted`, `running`, `completed`, or `pending_reconciliation`. The current endpoint returns only status and update time. A completed result can be recovered by replaying the original POST with the same idempotency key and identical body. A pending reconciliation response must not be force-redispatched.

## Error contract

All errors use a stable envelope:
```json
{
  "error": {
    "code": "invalid_request",
    "message": "A concise, customer-readable explanation.",
    "request_id": "opaque-correlation-id",
    "retryable": false,
    "details": []
  }
}
```

Required codes include:
- `invalid_request` (400): field-level validation details.
- `unauthorized` (401): missing, invalid, expired, or revoked key; never reveal which check failed.
- `insufficient_scope` (403): valid credential lacks the required scope.
- `not_found` (404): resource absent or not visible to this tenant.
- `idempotency_conflict` (409): key reused with a different canonical request.
- `quota_exceeded` (429): include safe retry/reset metadata and rate-limit headers.
- `operation_pending_reconciliation` (503): outcome is unknown; poll operation status, do not force a redispatch.
- `temporarily_unavailable` (503): retry only according to documented policy.
- `internal_error` (500): generic response with request ID; no SQL, stack, prompt, credential, or provider detail.

## Abuse and reliability controls

- Shared PostgreSQL-backed rate limiting, with independent per-key (30/minute) and per-tenant (120/minute) budgets in the current opt-in implementation; fail closed if the limiter cannot establish a safe decision.
- Daily/monthly operation quotas and provider-token reservations are separate controls. Neither is a commercial invoice or billing ledger.
- Enforce body-size, field-length, variant-count, concurrency, timeout, response-size, and output-token ceilings.
- Validate and authorize before quota reservation; reserve before dispatch; persist idempotency and operation state durably.
- Keep network/model execution outside open database transactions.
- Use bounded retries only for failures known to occur before dispatch. Unknown outcomes require reconciliation.
- Tenant identity is resolved only from the verified credential record; every query, operation, cache, idempotency record, quota, audit event, and result is tenant-scoped.
- Prevent cross-tenant timing/data leakage; do not reveal whether another tenant's object exists.
- Audit credential creation, rotation, revocation, scope changes, quota changes, and privileged support access.
- Add key rotation overlap policy only if explicitly designed; default atomic rotation revokes the old key immediately.

## Customer onboarding and retention

Before selling access, provide:
- developer quickstart, OpenAPI specification, SDK/example snippets, sandbox/test credentials, and sample product data;
- a first-party API key management UI with one-time secret display, labels, scope explanation, expiry, rotation, revocation, last-used time, and copy-safe handling;
- usage dashboard showing operation counts, quota limits, reset dates, failed/pending operations, and clear separation between free allowance and future paid usage;
- support contact, incident/status page, versioning/deprecation policy, data export/deletion process, privacy notice, and retention schedule.

The first successful integration should take minutes, not require a support engineer. Error messages must explain what to change, not expose internal implementation jargon.

## Release gates — all mandatory

1. Dedicated API-key service principal and tenant transaction boundary; no forged user principal.
2. Per-key and per-tenant PostgreSQL rate limits, atomic quota admission, concurrency controls, and safe fail-closed behavior.
3. Full integration tests for valid/invalid/expired/revoked keys, scope denial, tenant isolation, RLS, rotation/revocation races, replay, fingerprint conflict, quota exhaustion, rate limiting, and database failure.
4. Contract tests against the published OpenAPI schema and executable quickstart examples.
5. Load tests for latency, concurrency, pool pressure, and abuse limits; documented SLOs only after measured results.
6. Persian-first blind quality benchmark, factuality checks, adversarial/prompt-injection tests, and regression suite.
7. Observability, redacted logs, support runbooks, reconciliation workflow, incident response, and data retention/deletion controls.
8. Measured unit economics for each operation and approved pricing/terms before any paid plan or overage.
9. External security review and explicit production launch approval.

## Commercial model — not active

Potential models after measurement:
- free sandbox and small capped allowance;
- monthly plans with included operations and predictable limits;
- prepaid credits or metered usage after cost measurement;
- enterprise contracts with support and dedicated isolation.

Do not publish prices or charge customers until actual per-operation costs, support costs, gross margin, taxes/payment handling, and refund/dispute terms are known and approved.

## Explicit non-goals for this release

No automated social publishing, promotional messaging, ad buying, autonomous campaign mutation, payments, refunds, outcome-based commission, customer profiling, cross-tenant learning, unlimited usage, or claims of guaranteed sales.
