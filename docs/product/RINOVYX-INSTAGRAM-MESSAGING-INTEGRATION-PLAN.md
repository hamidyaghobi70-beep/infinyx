# RINOVYX Instagram Messaging Integration — Implementation Contract

Status: implementation plan for the private integration branch. No Meta account is connected by this document. No live messages, publication, paid ads, production migration, or deployment are enabled.

## 1. Product outcome

The RINOVYX Smart Marketing Agent will support a consent-based customer conversation workflow:

1. A person initiates a conversation with the connected Instagram Professional account, or uses an approved Meta entry point that explicitly opens the conversation.
2. Meta delivers the event to the verified RINOVYX webhook.
3. RINOVYX verifies the request signature, validates the event, deduplicates it, and stores the minimum required conversation state under the connected store/tenant.
4. The local rules-based agent classifies the request, checks product/order facts, and drafts a response.
5. The policy gate checks the conversation window, opt-out state, tenant ownership, sender identity, and message type.
6. In the first live release, a store operator approves outbound messages. Automatic sending remains disabled until a separately approved policy and Meta review support it.
7. RINOVYX records delivery results and audit events. The seller does not receive the buyer's private contact details or Instagram identity beyond the minimum information required to manage the store conversation.

## 2. Meta API onboarding choice

Meta currently documents two supported integration paths:

- Messenger API for Instagram: for an Instagram Professional account linked to a Facebook Page. It uses a Page access token and permissions including `instagram_basic`, `instagram_manage_messages`, and `pages_manage_metadata`; the Page must be managed by a person with the appropriate messaging task and the app/business may require review and verified-business status.
- Instagram API with Instagram Login: supports Instagram-only Professional accounts without requiring a linked Facebook Page. Its messaging permission is `instagram_business_manage_messages`, with the Instagram Login host/API flow.

The connection wizard must detect/ask which account arrangement is in use and use one provider adapter consistently. Do not mix tokens, hosts, scopes, or webhook subscriptions between the two paths. The current repository's migration 055 only expands campaign/customer source values to include Facebook; it is not an OAuth or messaging integration.

## 3. Permission and messaging policy gates

- No scraping, password collection, purchased lead lists, or unsolicited cold DMs.
- A recipient must initiate the conversation or take an explicit Meta-recognized action that opens a messaging window.
- Standard messaging window: 24 hours from the person's qualifying interaction for ordinary conversations. Meta's current changelog documents a longer, up-to-7-day period for certain Click-to-Instagram-ad conversations; this must be represented only when the webhook/referral evidence proves that entry path and the applicable policy still permits it.
- Outside the standard window, the system must refuse ordinary promotional messages. Any permitted exception must be represented by an explicit, policy-specific capability and must not be used for marketing copy.
- Human-agent escalation and any specialized tags require their own eligibility and permissions; do not assume they are enabled.
- Opt-out, block, account disconnection, revoked permissions, expired token, or Meta policy error immediately suppresses outbound sending.
- Disclose automation where required by applicable law and make the automated nature clear as a product default.
- Rate-limit per tenant, Instagram account, conversation, and recipient; respect Meta response headers and errors.

## 4. Server components

### OAuth / connection lifecycle
- Authenticated tenant-scoped start endpoint creates cryptographically random, single-use, short-lived state bound to the initiating user, tenant, provider, redirect URI, and PKCE verifier where supported.
- Callback validates state, expiry, one-time use, provider identity, exact redirect URI, and tenant/user binding before exchanging the authorization code.
- Request only the least-privilege permissions needed for messaging and account identification.
- Encrypt access/refresh tokens at rest with AES-256-GCM using a dedicated versioned key, unique nonce, and AAD binding tenant ID, provider, and connected account ID. Never log tokens or place them in browser storage.
- Store only token metadata needed for expiry/rotation and the minimum account identifiers. Support revoke/disconnect and key rotation.
- Never accept a token pasted into chat or expose it in the seller UI.

### Webhook ingress
- Public GET verification endpoint validates Meta's challenge token using a secret stored in deployment configuration.
- Public POST endpoint reads the raw request bytes before JSON parsing, validates `X-Hub-Signature-256` using the app secret and constant-time comparison, and rejects invalid signatures.
- Validate object, account ID, event type, payload size, and required fields. Ignore unsupported event shapes safely.
- Persist a webhook receipt/idempotency key before enqueueing work. Duplicate events must not create duplicate messages or replies.
- Acknowledge quickly; process events asynchronously with bounded retries and a dead-letter state. Never trust a webhook field as authorization by itself.

### Conversation and message processing
- Normalize inbound events into a provider-neutral envelope while preserving provider IDs for audit/deduplication.
- Keep tenant isolation in every query and transaction. A provider account must map to exactly one authorized tenant connection.
- Store only necessary message content and metadata, with retention/deletion controls and encrypted secrets.
- Determine the messaging window from the inbound event timestamp and verified entry-point evidence, not from a guessed current time.
- Generate a response draft using deterministic rules first. Do not call paid AI by default.
- Human approval is required for outbound messages in the first release. No background campaign blasts or automated cold outreach.
- Outbound sending uses an idempotency key and explicit policy decision. Persist intent before network I/O; reconcile ambiguous provider timeouts before retrying to avoid duplicate messages.
- Record provider message IDs, timestamps, status, policy decision, actor/agent, and error category without logging secrets.

## 5. Initial API surface (proposed)

Authenticated tenant-scoped endpoints:
- `POST /marketing/channels/instagram/connect` — create OAuth start URL/state.
- `GET /marketing/channels/instagram/status` — show connection and permission health without exposing tokens.
- `POST /marketing/channels/instagram/disconnect` — revoke/disable the local connection.
- `GET /marketing/conversations` — list tenant-authorized conversations with pagination.
- `GET /marketing/conversations/:id/messages` — retrieve the permitted conversation history.
- `POST /marketing/conversations/:id/draft` — generate a deterministic response draft.
- `POST /marketing/conversations/:id/send` — send only after explicit operator approval and policy checks; feature-flagged off until Meta review and Founder activation.

Public provider endpoints:
- `GET /webhooks/meta/instagram` — challenge verification.
- `POST /webhooks/meta/instagram` — signed webhook ingestion only.

These routes are proposed contracts, not claims that endpoints already exist.

## 6. Database and migration constraints

Before adding a migration:
1. Rebuild the complete migration manifest and dependency graph for the active integration branch.
2. Confirm no duplicate migration identifiers and inspect the existing campaign/customer/order schemas.
3. Design tenant-scoped connection, encrypted token envelope, webhook receipt, conversation, message, consent/opt-out, and outbound delivery tables.
4. Add explicit RLS policies and least-privilege grants. The ordinary app role must not be able to forge Meta verification or bypass provider policy.
5. Validate forward and rollback behavior against a disposable PostgreSQL fixture with the actual migration ledger.
6. Keep outbound delivery disabled by default even after schema creation.

Do not reuse migration 055 for messaging; it already has a distinct, limited purpose. Assign the next migration identifier only after the manifest check.

## 7. Required tests

- OAuth state mismatch, replay, expiry, wrong tenant/user/provider, invalid redirect, and callback error.
- Token encryption round-trip, tamper detection, wrong AAD, invalid key, and redaction from logs/responses.
- Webhook valid/invalid signature, raw-body exactness, malformed payload, wrong account, oversized body, duplicate event, and retry behavior.
- Cross-tenant isolation for connections, conversations, messages, and webhook mapping.
- Conversation-window boundaries, unproven ad referral, opt-out, blocked recipient, disconnected account, missing permission, and provider error.
- No send occurs when feature flag is off, operator approval is absent, policy denies, or idempotency is unresolved.
- Human escalation and seller privacy boundaries.
- Full unit/API tests plus disposable PostgreSQL RLS integration tests.

## 8. Release gates

This branch may implement and test the integration in a disabled/private state. The following remain separate Founder actions:
- Creating or selecting the Meta developer app and confirming the correct Instagram account/Page arrangement.
- Logging in to Meta and granting the requested permissions.
- Business verification, App Review, Advanced Access, webhook subscription and Live Mode as required by Meta.
- Providing app credentials and encryption keys through the deployment secret manager (never in chat).
- Approving any production migration, merge, deployment, paid ads, or live outbound messaging.

No test may send a real Instagram message. Use mocked provider clients and Meta test accounts only until the Founder explicitly approves a live test.

## 9. Official Meta references checked 2026-12-11

- Instagram Messaging overview: https://developers.facebook.com/documentation/business-messaging/instagram-messaging/
- Instagram Messaging changelog: https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog/
- Send API and messaging windows: https://developers.facebook.com/docs/messenger-platform/send-messages/
- Page Conversations permissions: https://developers.facebook.com/docs/graph-api/reference/page/conversations/
- Instagram API with Instagram Login changelog: https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/

The Meta changelog is authoritative for subsequent policy/API changes; re-check it before release.
