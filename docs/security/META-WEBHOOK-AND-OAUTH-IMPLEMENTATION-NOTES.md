# Meta webhook and OAuth security primitives

This note documents the initial, provider-independent primitives on the private integration branch.

## Implemented primitives

- `src/security/meta-webhook-signature.ts`: verifies `X-Hub-Signature-256` using HMAC-SHA256 over the exact raw request bytes, strict header parsing, a bounded payload size, and constant-time comparison. The HTTP handler must capture raw bytes before JSON parsing.
- `src/security/meta-oauth-transaction.ts`: generates a cryptographically random 256-bit OAuth state, stores a SHA-256 digest for persistence, creates a PKCE verifier and S256 challenge, and binds the transaction to provider, tenant, initiating user, and a ten-minute expiry.
- `src/core/rinovyx-meta-messaging-policy.ts`: fail-closed outbound gate for connection status, messaging permission, user-initiated entry path, verified conversation ownership, opt-out, time window, explicit operator approval, disclosure, feature flag, and idempotency.

## Mandatory integration requirements

1. Persist the OAuth state digest and transaction metadata before redirecting. Enforce unique state digest, expiry, and atomic one-time consumption. Encrypt the PKCE verifier at rest. The raw state is returned only once and must never be logged.
2. Validate callback state against the logged-in user and tenant; do not rely on a tenant ID or redirect URL supplied by the browser. Reject replay, expired state, provider mismatch, and callback account mismatch.
3. Capture the webhook raw body with a strict body limit and call the signature verifier before parsing JSON. Do not mount a generic JSON parser ahead of the raw-body route.
4. Bind every webhook account ID to exactly one active provider connection and tenant. A valid signature does not by itself authorize a tenant or conversation.
5. Persist webhook event IDs under a unique constraint before enqueueing. Replayed events must not duplicate messages or replies.
6. Keep outbound delivery disabled by default. A human operator must approve each message in the first release. Re-check the policy gate immediately before provider send.
7. Do not enable cold outbound messaging, scraping, mass messaging, or seller access to buyer private identity. Honor opt-out and provider disconnection immediately.
8. Keep all provider credentials in a deployment secret manager. Never place secrets in source control, browser storage, logs, or chat.

## Not yet implemented

These primitives do not yet constitute a live Meta integration. OAuth routes, token exchange, encrypted token persistence, webhook HTTP endpoints, event storage, queue processing, conversation UI, Meta app configuration, and live provider calls remain to be implemented and tested. No Meta account has been connected and no real message has been sent.

## Test requirements

The CI workflow must validate both new security modules and the existing integration suite. Before any live test, add provider-mocked route tests for callback state replay/expiry, wrong tenant/account mapping, invalid signatures, webhook duplicate delivery, event ordering, and outbound policy denial. Use a Meta test account only after the Founder completes account authorization and Meta grants the required permissions.
