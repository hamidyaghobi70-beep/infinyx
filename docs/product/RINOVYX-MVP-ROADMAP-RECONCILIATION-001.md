# RINOVYX — MVP Roadmap Reconciliation 001

- Status: Engineering reconciliation draft; not a production or release approval
- Repository: hamidyaghobi70-beep/infinyx
- Branch: feature/security-foundation-v1-integrated
- Reviewed head before this document: 84d4e76519686e1f7d293997d52198d9b44ace26
- Related PR: #143 (Draft / Open / Unmerged)
- Scope: Read-only integration review and roadmap alignment; no runtime, provider, database, deployment, release, or financial activation

## 1. Executive result

PR #154 is merged into the PR #143 source branch. On the resulting exact head, both GitHub Actions workflows passed for both push and pull-request events:

- Push CI: run 47650961395 — success
- Push RINOVYX Browser E2E: run 47650961377 — success
- Pull-request CI: run 47650966865 — success
- Pull-request RINOVYX Browser E2E: run 47650966980 — success

The pull-request CI run passed nine jobs: PostgreSQL RLS integration, dependency security audit, six Node/OS verification jobs, and Keycloak OIDC + PostgreSQL BFF interoperability. The browser E2E workflow passed its RINOVYX RTL Browser E2E job.

This is exact-head private CI evidence. It does not establish default-runtime activation, production readiness, legal/accounting approval, or permission to deploy.

## 2. Current repository state

- PR #154 is closed and merged. Merge commit: 84d4e76519686e1f7d293997d52198d9b44ace26.
- PR #143 remains Draft/Open/Unmerged. Its current head is 84d4e76519686e1f7d293997d52198d9b44ace26; its base is release/core-engine-b01-baseline at b51ddb532cf8a8ad7a1b0d44caaa796a6302b49b.
- PR #143 contains 160 changed files relative to its base. It is a substantial integration candidate and needs its own complete, independent review; PR #154's approval does not approve PR #143.
- No merge, release, deployment, live database migration, external provider activation, or real financial operation was performed in this review.

## 3. Verified implementation boundary

The source contains a composed authenticated RINOVYX API router for tenant/workspace, dashboard, Store, customer/lead, follow-up, order, marketing, commission, suspension, dispute, and adjustment routes.

The composition is available through createRinovyxAuthenticatedApiApp, which places the business router behind the OIDC BFF, PostgreSQL session authentication, CSRF validation, and the shared PostgreSQL rate-limit store.

However, src/server.ts still starts the default Private Alpha app. It does not construct or mount createRinovyxAuthenticatedApiApp. Therefore:

- The authenticated business routes exist in source and are covered by private tests.
- Their presence in source is not evidence that they are active in the default server.
- No public listener or production business API is approved.
- No production OIDC configuration, production database credentials, external key manager, TLS ingress, backup/restore service, or production monitoring environment is established by these CI runs.

## 4. Roadmap conflicts that must be reconciled

The existing roadmap and design documents do not consistently reflect the current Founder-directed commercial scope and implemented code.

1. Commercial model: older roadmap text says commission is outside MVP and leaves the revenue model open. The current Founder direction is commission/revenue-share first, not subscription-first. The MVP roadmap must include commission calculation and merchant statement visibility while keeping real collection, transfers, and automated payment execution disabled.
2. Product funnel: the accepted product sequence is marketing and customer acquisition → lead/customer capture → seller support and follow-up → order recording → commission calculation and statement. Attribution must remain explicit and must not claim platform-verified attribution without an approved official integration.
3. Role names: the older domain model proposes a "Staff" role. The actual security model uses owner, admin, manager, editor, and viewer. "Editor" may be described in product UI as a staff/operator, but no new database role should be introduced.
4. Order money model: older domain-model text describes decimal quantities, discounts, and rounding decisions as open. The later implementation plan specifies positive integer quantities, immutable item snapshots, integer minor-unit arithmetic, and no discounts, taxes, shipping, fees, or price overrides in the initial order workflow. The later explicit contract must be treated as the implementation baseline.
5. Follow-up authorization: older Phase 0 text says dedicated Follow-up permissions are still proposals. The current implementation includes Follow-up routes and a dedicated permission. Documentation must be updated to match the current policy and tests without widening grants by assumption.
6. Domain-model status: RINOVYX-MVP-DOMAIN-MODEL-AUTHORIZATION.md still calls itself a documentation-only proposal and contains superseded order and role assumptions. It must not be treated as the sole current specification.

## 5. Founder-directed commercial and safety baseline

For the next roadmap revision, preserve these product constraints:

- Target initial users: Instagram sellers, small online shops, and home businesses in Iran.
- Revenue model: commission/revenue-share as the primary model; do not make subscription the initial dependency.
- Product funnel: marketing → acquisition → seller support/conversion → order record → commission calculation and statement.
- Store receives customer payment. The merchant's commission obligation is handled through a manual, auditable process. Do not connect a payment provider, custody funds, automate collection/transfers, or perform a real financial operation.
- AI assistance, if added, is suggestion-only until provider, privacy, retention, cost, and seller-approval controls are explicitly approved. No autonomous customer messaging.
- Keep fixed and operational costs near zero. Prefer free/low-cost tools and organic acquisition; paid advertising must be funded from a separately approved store budget.
- Keep the initial release narrow. Do not add a full marketplace, autonomous agent activation, unofficial Instagram scraping, or unrelated platform infrastructure.

The daily settlement/suspension and dispute policy remains subject to contract, legal, and accounting review. Passing tests does not constitute that review.

## 6. Next roadmap stage — private vertical-slice readiness

Do not begin another broad feature expansion yet. The next engineering stage should close the gap between the composed source code and a safely runnable private MVP.

### Workstream A — specification reconciliation
- Align the product roadmap, domain model, Phase 0 permission contract, route integration review, and production gates with the current role names, order arithmetic, Follow-up permissions, and Founder-directed commission model.
- Identify one authoritative document per decision; mark older conflicting statements as superseded rather than leaving competing rules active.
- Keep legal/accounting and retention decisions visibly open where they are not approved.

### Workstream B — exact-head integrated audit of PR #143
- Independently review the full 160-file PR diff, not just its green CI.
- Verify migration ordering, rollback behavior, tenant composite constraints, forced RLS, least-privilege grants, resource-level authorization, audit atomicity, idempotency, and error handling.
- Review the marketing and commission routes as a separate financial/commercial risk area.
- Confirm that no business route is mounted by the default server and that the loopback-only containment remains effective.
- Record findings with severity, exact file/line, evidence, and required remediation. Do not merge PR #143 as part of this stage.

### Workstream C — controlled private runtime plan
- Define the smallest non-production runtime configuration needed to exercise the authenticated RINOVYX application end to end.
- Keep the OIDC provider, database, encryption keys, and rate-limit HMAC key disposable and isolated; do not reuse production credentials.
- Rehearse migrations only against disposable PostgreSQL and the intended least-privilege role.
- Validate login, session, CSRF, tenant switching, seller workflow, commission statement visibility, suspension/dispute behavior, and manual payment verification without moving money.
- Keep the default server and public exposure unchanged until a separately reviewed runtime bootstrap and Founder authorization exist.

## 7. Exit criteria for the next stage

The next stage is complete only when:

1. The documents agree on one MVP scope and one authorization model.
2. PR #143 has a complete independent review and all critical/high findings are resolved or explicitly held.
3. Exact-head CI and browser E2E pass after any remediation.
4. A disposable private runtime proves the complete seller workflow without real customer data or live financial execution.
5. Database migration/rollback, privacy/retention, key management, backup/restore, monitoring, and incident-response gaps are documented with owners and evidence.
6. PR #143 remains Draft/Open/Unmerged until a separate Founder merge decision.
7. Deployment, public release, provider activation, customer-data onboarding, and real financial operations remain separately gated.

## 8. Decision

Recommended next action: complete the specification reconciliation and independent PR #143 audit before adding further product features. The current exact-head CI is green, but the authenticated application is not active in the default runtime and the repository is not production-ready.
