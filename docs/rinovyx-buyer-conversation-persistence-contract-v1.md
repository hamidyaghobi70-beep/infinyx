# RINOVYX Buyer Conversation Persistence — V1 Implementation Contract

## Status

Implementation contract and status record for the buyer-facing conversation API. Migration 095 now adds durable session/message persistence and narrowly scoped database functions. The public buyer-conversation router and storefront chat client are implemented. Both are disabled by default and mount only when `RINOVYX_BUYER_CONVERSATION_ENABLED=true`; the client is injected into storefront HTML by a separate middleware without modifying the seller-owned storefront router. Live model-provider injection is intentionally unavailable in this router until tenant-aware usage reservation, budget enforcement, token settlement and unknown-outcome reconciliation are implemented and the founder explicitly approves provider activation. No live provider call or external publication is enabled.

## Boundaries

- Mount the conversation endpoints only on the unauthenticated public storefront router, never on seller-authenticated CRM routes.
- A buyer does not need a RINOVYX account.
- A session is bound at creation to exactly one published storefront and one currently public product.
- The server resolves all product and store facts from PostgreSQL. The client must never submit product descriptions, prices, seller details, or conversation history as trusted context.
- The browser submits only the selected public product ID and the latest buyer message. Character selection is limited to `hamid` or `hana`; default is Hana.
- The conversation layer does not create orders, accept payments, promise stock, publish content, or reveal seller contact details.

## Session credential

1. Generate 32 cryptographically random bytes on the server and encode as 64 lowercase hexadecimal characters.
2. Persist only SHA-256(token) as a 32-byte digest. Never log the raw token.
3. Set the raw token in a Secure, HttpOnly, SameSite=Lax cookie with Path=/ and no Domain attribute. The cookie is host-only and must be cleared on explicit session close.
4. Session expiry is absolute and bounded (initial V1 policy: 24 hours). Expired sessions are rejected; a new session is required.
5. Rotate/revoke by marking the old session closed; do not extend expiry indefinitely on activity.
6. Apply per-IP and per-session rate limits. The mounted public API uses PostgreSQL-backed HMAC-keyed IP counters, while the session table enforces a separate database-backed per-session message window; raw IP addresses and raw session tokens are not persisted.

## Persistence model

A migration should add two private tables:

- `rinovyx_buyer_conversation_sessions`: opaque session ID, token digest, tenant ID, product ID, character, created/last-activity/expiry/closed timestamps.
- `rinovyx_buyer_conversation_messages`: message ID, session ID, role (buyer/assistant), bounded text, created timestamp, and a monotonically increasing sequence.

Required constraints and controls:

- Foreign keys bind the session to a real tenant and product pair.
- Unique token digest; index active sessions by expiry; index messages by session and sequence.
- Forced RLS and tenant scope policy on both tables; no direct table privileges for the runtime role.
- SECURITY DEFINER database functions with fixed search_path and row_security=off own all public operations.
- The create function resolves the published store and active/available product before creating the session; it returns only the minimum safe product context required by the conversation core.
- Append function verifies digest, expiry, closed state, message count/size limits, and role before inserting.
- Read function verifies the same digest and returns only messages belonging to that exact session, ordered by sequence.
- No function accepts a client-supplied tenant ID or arbitrary history.
- Expired or closed sessions and their messages are opportunistically purged 30 days after expiry or closure during a later session-creation operation; the database fixes the retention boundary and buyers cannot select records for deletion.

## HTTP contract

- `POST /api/public/storefront/marketing-sessions`
  - Input: exactly `{ productId, character? }`.
  - Creates the session after server-side product/store resolution.
  - Sets the HttpOnly cookie and returns a non-secret session ID, expiry, and safe display metadata.
- `POST /api/public/storefront/marketing-sessions/:sessionId/messages`
  - Input: exactly `{ message }`, maximum 2,000 characters.
  - Requires the session cookie; the session ID in the path is only a selector and is not an authorization credential.
  - Loads recent history from PostgreSQL, appends the buyer turn, invokes the conversation core, then appends the assistant turn.
  - If model execution fails, persist the safe fallback and return an explicit fallback status.
- `GET /api/public/storefront/marketing-sessions/:sessionId/messages`
  - Requires the same cookie and returns bounded history for that one session only.
- `DELETE /api/public/storefront/marketing-sessions/:sessionId`
  - Requires the same cookie, closes the session, and expires the cookie.

All responses set Cache-Control: no-store and Referrer-Policy: no-referrer. Validate UUID path IDs, reject unknown fields, cap request bodies, and use generic not-found responses for missing, expired, or cross-session access to avoid an oracle.

## Required automated tests

1. A buyer can create a session without an account.
2. Product must belong to a published storefront and be publicly available.
3. Raw token never appears in database rows or logs; only its digest is stored.
4. Missing, malformed, expired, closed, and wrong-session cookies cannot read or append messages.
5. A session for product A cannot be switched to product B by changing request fields.
6. Two sessions cannot read or overwrite each other's history, including across different tenants.
7. The client cannot inject history, tenant ID, store slug, product facts, role, or assistant messages.
8. Oversized messages, too many turns, invalid character values, and rate-limit overflow are rejected.
9. Buyer prompt injection and unsafe model output use the existing safe fallback.
10. No seller phone, email, social handle, external link, live price, stock, discount, shipping, or order-completion claim is exposed.
11. Session close and expiry prevent subsequent access.
12. Concurrent messages are serialized per session so history order is deterministic.

## Release gates

- Migration and API unit/integration tests pass against PostgreSQL.
- Public router composition and HTTP tests pass.
- Browser tests prove cookie persistence across reloads and isolation across two independent sessions.
- No seller-panel files are modified.
- Model-provider activation remains disabled until the code and local tests pass and the founder explicitly approves the final API credentials.
- Keep `RINOVYX_BUYER_CONVERSATION_ENABLED` unset or `false` in deployed environments until the founder approves the launch and the provider-usage controls are complete.
- The 60 transcript evaluation and two independent human reviews remain required before the agent is accepted.
