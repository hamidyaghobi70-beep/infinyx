# RINOVYX Seller Panel V1 Closure Checklist

Status: closure workstream opened from seller-panel candidate `294571726b18512b3313d238b0ac7c7ff8845206`.
This checklist is an engineering work plan, not a completion claim or release approval.

## Completion definition

V1 is complete only when every in-scope seller workflow below is backed by:
1. a server-authorized API operation using the central tenant permission policy;
2. tenant isolation and current-membership checks where applicable;
3. a seller UI state for loading, empty, success, validation failure and denied/unavailable responses;
4. deterministic automated coverage at the API or browser boundary; and
5. a successful validation run attached to the exact candidate commit.

A displayed button, mock response, or earlier green check is not sufficient evidence by itself.

## In-scope V1 acceptance matrix

| Area | Required seller outcome | Existing evidence discovered | Closure status |
|---|---|---|---|
| Workspace selection | Authenticated sellers see only their active workspaces; multi-workspace users select explicitly | `src/api/rinovyx-workspace-router.ts`, workspace directory and workspace API tests | Re-validate exact candidate |
| First-run onboarding | Create store with explicit name and currency; timezone uses browser detection with safe fallback | Existing seller audit contract and browser E2E | Re-validate exact candidate |
| Store profile | Read/update supported public profile fields with tenant settings permission and CSRF | `public/rinovyx-seller-navigation.js`, tenant API and browser E2E | Re-validate exact candidate |
| Products and inventory | Create, edit, archive products and update stock; show safe empty/error states | Product API tests and browser E2E harness | Re-validate exact candidate |
| Customers | Create/update/convert/archive customer or lead records under tenant permissions | Customer API tests and browser E2E harness | Re-validate exact candidate |
| Follow-ups | Add, complete and cancel internal reminders under the dedicated permission | Follow-up API tests and browser E2E harness | Re-validate exact candidate |
| Orders and fulfilment | Draft, confirm, progress fulfilment, handle supported buyer cases and cancel only when authorized | Order and fulfilment API tests; financial calculation tests | Re-validate exact candidate |
| Marketing and sales assistance | Consume the existing authenticated Marketing Agent and sales-suggestion APIs; do not fork their business logic | Marketing/growth/sales-assistant API tests and browser E2E harness | Re-validate exact candidate |
| Reports and analytics | Render tenant-scoped report data without inventing zeroes on malformed/unavailable responses | Analytics router tests and browser E2E harness | Re-validate exact candidate |
| Commission | Show permitted statements and owner-authorized financial mutations; preserve separation from platform finance | Commission API and authorization tests; browser E2E harness | Re-validate exact candidate |
| Roles and privacy | UI capability projection mirrors central server policy; server re-checks every mutation; no opaque identity leakage | Tenant authorization, membership, RLS tests and browser E2E harness | Re-validate exact candidate |
| RTL, accessibility and responsive UI | Persian RTL navigation, keyboard focus, reduced motion, mobile menu and 375px layout | Seller asset tests and browser E2E harness | Re-validate exact candidate |

## Explicitly excluded from V1 activation

These are not to be represented as completed features and are not blockers for the bounded seller-panel V1 unless the founder changes scope:

- Public checkout, payment activation, refunds or settlement activation.
- Product image upload or private media storage. No verified private storage target, upload quarantine, scanning, image processing, authorized delivery and cleanup path is selected.
- Seller-facing team invitations or member identity/lifecycle controls. Current verified seller-facing identity labels and invitation API contract are absent; do not expose ambiguous member actions.
- Automatic outbound marketing messages or automatic publication.
- Subscription billing or paid entitlement activation.
- Production migration, deployment or any paid/external provider activation.

No mock UI, insecure public image URL, or unverified identity field may be used to make an excluded capability appear complete.

## Security and failure-mode gates

- Tenant identity is derived from the authenticated principal and transaction-scoped membership, never from a browser-supplied role or tenant selector alone.
- Latest membership generation wins; removed/suspended newer memberships cannot fall back to older active membership rows.
- Financial and irreversible operations remain server-authorized and audited; no LLM output can authorize them.
- Unknown permission, malformed input, missing session, stale tenant context, database failure and audit failure fail closed.
- Retry only operations proven safe and idempotent. Do not retry an ambiguous financial or other side effect automatically.
- Never store or log secrets, buyer private contact details, raw authentication tokens or unnecessary personal data in seller UI state.

## Validation protocol

For every code change:
1. Record the exact base and head commit.
2. Run the repository's relevant typecheck/build, unit/API/integration tests, migration checks, dependency/security audit and RTL browser E2E through CI.
3. Inspect the exact changed diff and affected authorization/persistence dependencies.
4. Confirm the results belong to the exact candidate SHA; prior green checks do not carry forward.
5. Record skipped checks and their reasons. The unrelated accidental Cloudflare build check previously identified by the founder is not used as a seller-panel acceptance signal.
6. Keep the PR unmerged and do not deploy until the founder separately authorizes those actions.
7. Ensure the CI and seller-browser E2E `pull_request.branches` filters include this workstream's base branch (`feat/rinovyx-seller-panel-complete-v1-20261213`); the base branch workflow definitions were updated to cover it.

## Current baseline

- Existing seller-panel PR: #238, head `294571726b18512b3313d238b0ac7c7ff8845206`.
- At the time this closure branch was opened, GitHub Actions reported the `CI` and `RINOVYX Browser E2E` workflows successful for that exact SHA.
- This establishes a useful baseline only. It does not mean every matrix row has been independently revalidated in this closure workstream.
- The previous approximate 80% estimate is not a measured completion metric. A percentage will be reported only after the acceptance matrix has explicit pass/fail evidence.
