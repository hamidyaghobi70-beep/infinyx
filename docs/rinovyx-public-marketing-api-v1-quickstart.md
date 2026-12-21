# RINOVYX Public Marketing API — V1 Quickstart

> **Availability:** implementation reference only. The public API is disabled by default. The reserved hostnames below are not active, and no customer API keys are currently issued. Do not send production customer data until the API is explicitly enabled and a sandbox is announced.

## 1. What is available

The opt-in application composition currently exposes:

- `POST /v1/marketing/drafts` — Persian-first, draft-only content generation.
- `GET /v1/operations/{operation_id}` — tenant-scoped status recovery.

The performance endpoint, key-management UI, billing, SDKs, and public sandbox onboarding are not implemented. Draft requests use local deterministic generation; remote model dispatch is disabled for service credentials.

## 2. Authentication

Use an expiring API key with the `marketing.draft` scope:

```http
Authorization: Bearer rvx_live_<key-id>.<secret>
Content-Type: application/json
Idempotency-Key: <unique-request-key>
```

The real key is shown once by the future first-party key-management flow. Never place it in a URL, query parameter, source-control file, browser bundle, or support ticket. Store it in a server-side secret manager and redact the Authorization header from logs.

## 3. Create a draft

Replace the host and key only after RINOVYX announces an active sandbox and issues credentials.

```bash
curl --request POST \
  --url 'https://sandbox-api.rinovyx.ir/v1/marketing/drafts' \
  --header 'Authorization: Bearer rvx_live_<key-id>.<secret>' \
  --header 'Content-Type: application/json' \
  --header 'Idempotency-Key: store-123-product-456-draft-001' \
  --data '{
    "product": {
      "name": "مانتو کتان",
      "description": "مانتو کتان سبک با آستین بلند",
      "category": "apparel",
      "attributes": [
        { "name": "جنس", "value": "کتان" },
        { "name": "رنگ", "value": "سبز زیتونی" }
      ]
    },
    "channel": "instagram",
    "goal": "consideration",
    "persona": "hanieh",
    "language": "fa",
    "variants": 3
  }'
```

Every product field is caller-supplied and unverified. A supplied `price` field is currently validated but ignored. Do not use the generated draft as proof of product attributes, price, inventory, order, payment, or revenue.

The response contains a request ID, operation ID, engine and policy versions, draft variants, evidence provenance, assumptions, missing information, warnings, a suggested CTA, and a measurement plan. Review the content before using it. The API does not publish posts, send messages, buy ads, or promise sales.

## 4. Retry safely

- Keep the same `Idempotency-Key` when retrying the same logical request.
- Same key + same request returns the persisted result without a second dispatch.
- Same key + different request returns `409 idempotency_conflict`; use a new key only for a genuinely new operation.
- If the response is `503 operation_pending_reconciliation`, do not create a new key or force a retry. Query the operation status and follow its recovery guidance.

```bash
curl --request GET \
  --url 'https://sandbox-api.rinovyx.ir/v1/operations/<operation-id>' \
  --header 'Authorization: Bearer rvx_live_<key-id>.<secret>'
```

A completed operation can be recovered by repeating the original POST with the same key and identical body. A pending reconciliation state requires support-led reconciliation; it must not be blindly redispatched.

## 5. Error handling

Errors use a stable envelope with `code`, human-readable `message`, `request_id`, `retryable`, and `details`. Treat 401 as a credential problem, 403 as a scope problem, 409 as an idempotency conflict, 429 as a rate/quota limit, and 503 as a temporary or reconciliation condition. Never automatically retry a 503 with a new idempotency key.

## 6. Current engineering limits

- Request body: 32 KiB.
- Maximum description: 5,000 characters.
- Maximum attributes: 40.
- Maximum variants: 3.
- Per-key rate limit: 30 requests/minute.
- Per-tenant rate limit: 120 requests/minute.
- Daily/monthly operation quotas are separate from commercial billing.
- Remote model usage, publishing, messaging, payments, refunds, and paid overage are not enabled.

## 7. Before customer launch

RINOVYX must complete external security review, concurrency/load testing, a Persian quality benchmark, API contract tests, operational runbooks, support escalation, privacy/retention controls, a customer key-management UI, and explicit production enablement. The existence of this quickstart does not mean the service is live.
